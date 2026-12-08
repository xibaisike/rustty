//! Deep capture foundations: foreground detection and eligibility, plus the
//! settle/stitch machinery reused by the agent-driven capture tools.

use crate::session::SessionManager;

/// Whether a session may be deep-captured right now, and which foreground
/// app was detected (so the UI can explain a disabled deep button).
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
pub struct DeepEligibility {
    pub eligible: bool,
    pub app: Option<String>,
}

/// Process names treated as the session's shell when the foreground leader
/// is the session's root process.
const SHELL_NAMES: [&str; 14] = [
    "sh",
    "bash",
    "zsh",
    "fish",
    "dash",
    "ksh",
    "mksh",
    "csh",
    "tcsh",
    "nu",
    "elvish",
    "pwsh",
    "powershell",
    "cmd",
];

/// Deep capture requires a writable server (it types into the user's PTY)
/// and a foreground process that is not the session's shell: any full-screen
/// app may be captured, but capture keys must never land in a shell.
pub fn eligibility(sessions: &SessionManager, name: &str, writable: bool) -> DeepEligibility {
    let app = foreground_app(sessions, name);
    let eligible = writable && app.is_some() && !foreground_is_shell(sessions, name);
    DeepEligibility { eligible, app }
}

/// Whether the foreground process-group leader is the session's own shell.
fn foreground_is_shell(sessions: &SessionManager, name: &str) -> bool {
    let Some(leader) = foreground_leader(sessions, name) else {
        return true;
    };
    let is_root = sessions
        .with(name, |s| match s.pty_root_pid {
            Some(root) if root as i32 == leader => {
                match (s.pty_root_start, crate::processes::current_start_time(root)) {
                    (Some(root_start), Some(now)) => root_start == now,
                    _ => true,
                }
            }
            Some(_) => false,
            None => true,
        })
        .unwrap_or(true);
    // A command session's shell may have exec'd into the app itself (same
    // pid and start time), so the process name has the final say.
    is_root && comm_basename(leader).is_some_and(|comm| SHELL_NAMES.contains(&comm.as_str()))
}

/// Basename of the session's foreground process (unix only).
fn foreground_app(sessions: &SessionManager, name: &str) -> Option<String> {
    #[cfg(unix)]
    {
        let leader = foreground_leader(sessions, name)?;
        comm_basename(leader)
    }
    #[cfg(not(unix))]
    {
        let _ = (sessions, name);
        None
    }
}

/// Pid of the session's foreground process-group leader (unix only).
fn foreground_leader(sessions: &SessionManager, name: &str) -> Option<i32> {
    #[cfg(unix)]
    {
        sessions
            .with(name, |s| {
                s.pty.as_ref().and_then(|pty| pty.process_group_leader())
            })
            .flatten()
            .filter(|pid| *pid > 0)
    }
    #[cfg(not(unix))]
    {
        let _ = (sessions, name);
        None
    }
}

/// Identity of the foreground app at capture start: pid plus process start
/// time (pid-reuse safe) and comm as a fallback when start times are
/// unavailable.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AppIdentity {
    pub pid: i32,
    pub start: Option<u64>,
    pub comm: Option<String>,
}

/// Snapshot the current foreground app's identity, if any.
pub fn app_identity(sessions: &SessionManager, name: &str) -> Option<AppIdentity> {
    let pid = foreground_leader(sessions, name)?;
    Some(AppIdentity {
        pid,
        start: crate::processes::current_start_time(pid as u32),
        comm: comm_basename(pid),
    })
}

/// Whether the session's foreground is still exactly the recorded app.
/// Every capture PTY write is gated on this, so keys can never land in a
/// shell (or a different app) after the original pager exits.
pub fn foreground_is(sessions: &SessionManager, name: &str, original: &AppIdentity) -> bool {
    let Some(current) = app_identity(sessions, name) else {
        return false;
    };
    if current.pid != original.pid {
        return false;
    }
    match (original.start, current.start) {
        (Some(started), Some(now)) => started == now,
        _ => current.comm == original.comm,
    }
}

/// `/proc/<pid>/comm` basename (Linux).
#[cfg(target_os = "linux")]
fn comm_basename(pid: i32) -> Option<String> {
    let comm = std::fs::read_to_string(format!("/proc/{pid}/comm")).ok()?;
    let comm = comm.trim();
    if comm.is_empty() {
        None
    } else {
        Some(comm.to_string())
    }
}

#[cfg(all(unix, not(target_os = "linux")))]
fn comm_basename(_pid: i32) -> Option<String> {
    None
}

#[cfg(not(unix))]
fn comm_basename(_pid: i32) -> Option<String> {
    None
}

// ---- Capture machinery (settle / hash / stitch) ----

use std::sync::Arc;
use std::time::{Duration, Instant};

use crate::term::{HistoryRow, ScreenSnapshot};

use super::capture_visible;

/// Poll cadence while waiting for a page to settle after a scroll key.
const SETTLE_POLL: Duration = Duration::from_millis(75);
/// A page is accepted as settled after this long even if it keeps changing.
pub(crate) const PAGE_TIMEOUT: Duration = Duration::from_secs(1);

/// Hash the visible grid (cells + attributes) for settle/stall comparisons.
pub(crate) fn frame_hash(snapshot: &ScreenSnapshot) -> u64 {
    use std::hash::{Hash, Hasher};
    let mut hasher = std::collections::hash_map::DefaultHasher::new();
    for row in &snapshot.screen {
        row.wrapped.hash(&mut hasher);
        for cell in &row.cells {
            cell.text.hash(&mut hasher);
            (
                cell.bold,
                cell.dim,
                cell.italic,
                cell.underline,
                cell.inverse,
                cell.width,
            )
                .hash(&mut hasher);
            let color = |c: &crate::term::TerminalColor| match c {
                crate::term::TerminalColor::Named(v) => (0u8, *v, 0u8, 0u8),
                crate::term::TerminalColor::Indexed(v) => (1u8, *v, 0u8, 0u8),
                crate::term::TerminalColor::Rgb(r, g, b) => (2u8, *r, *g, *b),
            };
            color(&cell.fg).hash(&mut hasher);
            color(&cell.bg).hash(&mut hasher);
        }
    }
    hasher.finish()
}

/// Poll the grid until two consecutive polls hash equally (quiescence), or
/// the per-page cap elapses — then accept the latest frame as settled.
pub(crate) async fn settle(
    sessions: &Arc<SessionManager>,
    name: &str,
    cap: Duration,
) -> Option<ScreenSnapshot> {
    let start = Instant::now();
    let mut last_hash = None;
    loop {
        let frame = capture_visible(sessions, name)?;
        let hash = frame_hash(&frame);
        if last_hash == Some(hash) {
            return Some(frame);
        }
        last_hash = Some(hash);
        if start.elapsed() >= cap {
            return Some(frame);
        }
        tokio::time::sleep(SETTLE_POLL).await;
    }
}

/// Merge a newly captured page into the accumulated content using the
/// maximal suffix/prefix row overlap; when no overlap exists (curses-style
/// full repaint) the page is appended as-is.
pub fn stitch_pages(accumulated: &[HistoryRow], page: &[HistoryRow]) -> Vec<HistoryRow> {
    let max_overlap = accumulated.len().min(page.len());
    let mut overlap = max_overlap;
    while overlap > 0 {
        if accumulated[accumulated.len() - overlap..] == page[..overlap] {
            break;
        }
        overlap -= 1;
    }
    let mut rows = accumulated.to_vec();
    rows.extend_from_slice(&page[overlap..]);
    rows
}

#[cfg(test)]
mod pure_tests {
    use super::*;
    use crate::term::{HistoryCell, HistoryRow, TerminalColor};

    fn text_row(text: &str) -> HistoryRow {
        HistoryRow {
            wrapped: false,
            cells: text
                .chars()
                .map(|ch| HistoryCell {
                    text: ch.to_string(),
                    width: 1,
                    wide_continuation: false,
                    fg: TerminalColor::Named(0),
                    bg: TerminalColor::Named(0),
                    bold: false,
                    dim: false,
                    italic: false,
                    underline: false,
                    inverse: false,
                    stale: false,
                })
                .collect(),
        }
    }

    fn texts(rows: &[HistoryRow]) -> Vec<String> {
        rows.iter()
            .map(|row| row.cells.iter().map(|cell| cell.text.as_str()).collect())
            .collect()
    }

    #[test]
    fn stitch_merges_on_maximal_overlap() {
        let page_a = vec![text_row("l1"), text_row("l2"), text_row("l3")];
        let page_b = vec![text_row("l2"), text_row("l3"), text_row("l4")];
        let stitched = stitch_pages(&page_a, &page_b);
        assert_eq!(texts(&stitched), vec!["l1", "l2", "l3", "l4"]);
        // No duplication when the whole page is contained in the tail.
        let contained = stitch_pages(&page_a, &[text_row("l2"), text_row("l3")]);
        assert_eq!(texts(&contained), vec!["l1", "l2", "l3"]);
    }

    #[test]
    fn stitch_appends_full_repaints_and_handles_empty_edges() {
        let page_a = vec![text_row("a")];
        let page_b = vec![text_row("b")];
        // Curses-style repaint: no shared rows, append as-is.
        assert_eq!(texts(&stitch_pages(&page_a, &page_b)), vec!["a", "b"]);
        assert_eq!(texts(&stitch_pages(&[], &page_b)), vec!["b"]);
        assert_eq!(texts(&stitch_pages(&page_a, &[])), vec!["a"]);
    }
}

#[cfg(all(test, target_os = "linux"))]
mod tests {
    use super::*;
    use crate::pty;
    use std::sync::Arc;
    use std::time::Duration;

    fn spawn_session(sessions: &Arc<SessionManager>, name: &str, argv: Vec<String>) {
        assert!(sessions.create(name, 80, 24));
        let handle = pty::spawn(
            name.to_string(),
            argv,
            None,
            "xterm-256color".to_string(),
            80,
            24,
            sessions.clone(),
            15,
        )
        .expect("spawn");
        sessions.with(name, |s| s.pty = Some(Arc::new(handle)));
    }

    async fn wait_for_app(sessions: &Arc<SessionManager>, name: &str, expected: &str) {
        tokio::time::timeout(Duration::from_secs(5), async {
            loop {
                if foreground_app(sessions, name).as_deref() == Some(expected) {
                    break;
                }
                tokio::time::sleep(Duration::from_millis(20)).await;
            }
        })
        .await
        .expect("expected foreground app within 5s");
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn eligibility_gates_on_non_shell_foreground() {
        let sessions = SessionManager::new(100, None, None);

        // Interactive shell foreground: not eligible even when writable.
        spawn_session(&sessions, "shell", vec!["/bin/sh".into()]);
        wait_for_app(&sessions, "shell", "sh").await;
        let gate = eligibility(&sessions, "shell", true);
        assert!(!gate.eligible);
        assert_eq!(gate.app.as_deref(), Some("sh"));

        // Any non-shell app is eligible — no allowlist.
        spawn_session(
            &sessions,
            "app",
            vec!["/bin/sh".into(), "-mc".into(), "sleep 30".into()],
        );
        wait_for_app(&sessions, "app", "sleep").await;
        assert!(eligibility(&sessions, "app", true).eligible);
        assert!(!eligibility(&sessions, "app", false).eligible);

        // A command shell that exec'd into the app keeps the root pid, but
        // the foreground is the app, not a shell.
        spawn_session(
            &sessions,
            "exec",
            vec!["/bin/sh".into(), "-c".into(), "exec sleep 30".into()],
        );
        wait_for_app(&sessions, "exec", "sleep").await;
        assert!(eligibility(&sessions, "exec", true).eligible);

        // Unknown session: not eligible, no app.
        let gate = eligibility(&sessions, "missing", true);
        assert!(!gate.eligible);
        assert_eq!(gate.app, None);
    }
}
