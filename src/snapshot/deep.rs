//! Pager deep capture: eligibility detection for the foreground pager, and
//! (in the engine below) the scroll-through capture itself.

use crate::session::SessionManager;

/// Foreground programs deep capture knows how to scroll and restore.
pub const PAGER_ALLOWLIST: [&str; 3] = ["more", "man", "htop"];

/// Whether a session may be deep-captured right now, and which foreground
/// app was detected (so the UI can explain a disabled deep button).
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
pub struct DeepEligibility {
    pub eligible: bool,
    pub app: Option<String>,
}

/// Deep capture requires a writable server (it types into the user's PTY)
/// and a foreground app on the pager allowlist.
pub fn eligibility(sessions: &SessionManager, name: &str, writable: bool) -> DeepEligibility {
    let app = foreground_app(sessions, name);
    DeepEligibility {
        eligible: writable
            && app
                .as_deref()
                .is_some_and(|app| PAGER_ALLOWLIST.contains(&app)),
        app,
    }
}

/// Basename of the session's foreground process (unix only).
fn foreground_app(sessions: &SessionManager, name: &str) -> Option<String> {
    #[cfg(unix)]
    {
        let leader = sessions
            .with(name, |s| {
                s.pty.as_ref().and_then(|pty| pty.process_group_leader())
            })
            .flatten()?;
        comm_basename(leader)
    }
    #[cfg(not(unix))]
    {
        let _ = (sessions, name);
        None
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

// ---- Deep capture engine ----

use std::sync::atomic::Ordering;
use std::sync::Arc;
use std::time::{Duration, Instant};

use crate::pty::PtyHandle;
use crate::term::{HistoryRow, ScreenSnapshot};

use super::capture_visible;

/// Poll cadence while waiting for a page to settle after a scroll key.
const SETTLE_POLL: Duration = Duration::from_millis(75);
/// A page is accepted as settled after this long even if it keeps changing.
const PAGE_TIMEOUT: Duration = Duration::from_secs(1);
/// Hard bounds on a capture; hitting either fails the request, and the
/// pager is still restored before the engine reports the failure.
const MAX_PAGES: usize = 512;
const OVERALL_TIMEOUT: Duration = Duration::from_secs(30);

/// The content of a finished deep capture, ready to render as HTML.
pub struct DeepCapture {
    pub title: Option<String>,
    pub rows: Vec<HistoryRow>,
    pub pages: usize,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CaptureError {
    /// Foreground app is not on the pager allowlist (or the server is
    /// read-only).
    NotEligible,
    /// Another deep capture is already running on this session.
    InProgress,
    /// The session or its PTY disappeared mid-capture.
    SessionGone,
    /// A page-count or overall-time bound was hit; nothing was exported.
    BoundsExceeded,
}

/// Which key pages a pager down, and which keys bring it back.
fn page_down_key(app: &str) -> &'static [u8] {
    match app {
        "htop" => b"\x1b[6~", // PgDn
        _ => b" ",            // more/man: SPACE
    }
}

/// Keys that return the pager to (the closest equivalent of) its position
/// before the capture: `man` (less-like) jumps to the top with `g`, `htop`
/// scrolls back one PgUp per page paged down, and `more` exits at content
/// end on its own so there is nothing to send.
fn restore_keys(app: &str, pages: usize) -> Vec<u8> {
    match app {
        "man" => b"g".to_vec(),
        "htop" => b"\x1b[5~".repeat(pages),
        _ => Vec::new(),
    }
}

/// Restore the pager view on every exit path — success, failure, panic —
/// so the user's live session is not left displaced.
struct DeepCaptureGuard {
    pty: Arc<PtyHandle>,
    app: String,
    pages: usize,
}

impl Drop for DeepCaptureGuard {
    fn drop(&mut self) {
        let keys = restore_keys(&self.app, self.pages);
        if !keys.is_empty() {
            let _ = self.pty.write(&keys);
        }
    }
}

/// Release the per-session capture flag on every exit path.
struct FlagGuard {
    sessions: Arc<SessionManager>,
    name: String,
}

impl Drop for FlagGuard {
    fn drop(&mut self) {
        self.sessions.with(&self.name, |s| {
            s.capture_in_progress.store(false, Ordering::SeqCst);
        });
    }
}

/// Hash the visible grid (cells + attributes) for settle/stall comparisons.
fn frame_hash(snapshot: &ScreenSnapshot) -> u64 {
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
async fn settle(sessions: &Arc<SessionManager>, name: &str, cap: Duration) -> Option<ScreenSnapshot> {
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

/// Drive an allowlisted pager through its content, stitch the pages, and
/// leave the pager where it was (guard restore on every path).
pub async fn capture_deep(
    sessions: &Arc<SessionManager>,
    name: &str,
    writable: bool,
) -> Result<DeepCapture, CaptureError> {
    let eligibility = eligibility(sessions, name, writable);
    if !eligibility.eligible {
        return Err(CaptureError::NotEligible);
    }
    let app = eligibility.app.expect("eligible implies a detected app");

    // Per-session capture lock: two captures typing scroll keys into one
    // PTY would interleave, so the second one is turned away.
    let acquired = sessions
        .with(name, |s| {
            s.capture_in_progress
                .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
                .is_ok()
        })
        .ok_or(CaptureError::SessionGone)?;
    if !acquired {
        return Err(CaptureError::InProgress);
    }
    let _flag = FlagGuard {
        sessions: sessions.clone(),
        name: name.to_string(),
    };

    let pty = sessions
        .with(name, |s| s.pty.clone())
        .flatten()
        .ok_or(CaptureError::SessionGone)?;
    let mut guard = DeepCaptureGuard {
        pty,
        app: app.clone(),
        pages: 0,
    };

    let deadline = Instant::now() + OVERALL_TIMEOUT;
    let mut frames: Vec<ScreenSnapshot> = Vec::new();
    let first = settle(sessions, name, PAGE_TIMEOUT)
        .await
        .ok_or(CaptureError::SessionGone)?;
    let mut previous_hash = frame_hash(&first);
    frames.push(first);

    loop {
        if frames.len() >= MAX_PAGES || Instant::now() >= deadline {
            return Err(CaptureError::BoundsExceeded);
        }
        guard
            .pty
            .write(page_down_key(&app))
            .map_err(|_| CaptureError::SessionGone)?;
        let frame = settle(sessions, name, PAGE_TIMEOUT)
            .await
            .ok_or(CaptureError::SessionGone)?;
        let hash = frame_hash(&frame);
        frames.push(frame);
        guard.pages += 1;

        // End of content: `more` exits at EOF (the foreground app leaves
        // the allowlist; a SPACE would otherwise land in the shell), and
        // non-exiting pagers (`man`, `htop`) stop changing their grid.
        if foreground_app(sessions, name).as_deref() != Some(app.as_str()) {
            // `more` streams content into the normal screen (no alternate
            // buffer), so its final lines are still visible above the
            // returned shell prompt: keep this last frame so the captured
            // stream stays complete, even though it includes a row or two
            // of shell chrome at the bottom.
            break;
        }
        if hash == previous_hash {
            // Stall on an unchanged grid: drop the duplicate page.
            frames.pop();
            guard.pages -= 1;
            break;
        }
        previous_hash = hash;
    }

    let title = frames.last().and_then(|frame| frame.title.clone());
    let pages = frames.len();
    let rows = frames
        .iter()
        .fold(Vec::new(), |acc, frame| stitch_pages(&acc, &frame.screen));
    Ok(DeepCapture { title, rows, pages })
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

    #[test]
    fn restore_keys_scroll_each_pager_back() {
        // man (less-like) jumps to the top.
        assert_eq!(restore_keys("man", 7), b"g");
        // htop: one PgUp per page paged down.
        assert_eq!(restore_keys("htop", 3), b"\x1b[5~\x1b[5~\x1b[5~");
        assert_eq!(restore_keys("htop", 0), b"");
        // more exits at content end by itself.
        assert_eq!(restore_keys("more", 99), b"");
    }

    #[test]
    fn scroll_keys_map_to_each_pager() {
        assert_eq!(page_down_key("more"), b" ");
        assert_eq!(page_down_key("man"), b" ");
        assert_eq!(page_down_key("htop"), b"\x1b[6~");
    }
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use crate::pty;
    use std::sync::Arc;
    use std::time::Duration;

    fn command_exists(program: &str) -> bool {
        std::process::Command::new("/bin/sh")
            .arg("-c")
            .arg(format!("command -v {program}"))
            .output()
            .map(|output| output.status.success())
            .unwrap_or(false)
    }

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

    async fn wait_for_app(sessions: &Arc<SessionManager>, name: &str) -> Option<String> {
        tokio::time::timeout(Duration::from_secs(5), async {
            loop {
                if let result @ Some(_) = foreground_app(sessions, name) {
                    break result;
                }
                tokio::time::sleep(Duration::from_millis(20)).await;
            }
        })
        .await
        .expect("foreground app detected within 5s")
    }

    /// Wait until the foreground settles on the expected app (the shell
    /// shows up first while it is still starting the pager).
    async fn wait_for_named_app(
        sessions: &Arc<SessionManager>,
        name: &str,
        expected: &str,
    ) -> Option<String> {
        tokio::time::timeout(Duration::from_secs(5), async {
            loop {
                let app = foreground_app(sessions, name);
                if app.as_deref() == Some(expected) {
                    break app;
                }
                tokio::time::sleep(Duration::from_millis(20)).await;
            }
        })
        .await
        .expect("expected foreground app within 5s")
    }

    /// The foreground app is detected from the PTY's process-group leader:
    /// an allowlisted pager makes the session eligible on a writable server,
    /// a plain shell does not.
    #[cfg(target_os = "linux")]
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn eligibility_follows_the_foreground_app() {
        if !command_exists("more") {
            eprintln!("skipping: `more` not installed");
            return;
        }
        let long_file = std::env::temp_dir().join(format!(
            "ttyx-deep-eligibility-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        std::fs::write(
            &long_file,
            (1..=500).map(|i| format!("line {i}\n")).collect::<String>(),
        )
        .unwrap();

        let sessions = SessionManager::new(100, None, None);
        spawn_session(
            &sessions,
            "pager",
            vec!["more".to_string(), long_file.to_string_lossy().into_owned()],
        );
        spawn_session(&sessions, "shell", vec!["/bin/sh".to_string()]);

        let pager = wait_for_app(&sessions, "pager").await;
        assert_eq!(pager.as_deref(), Some("more"));
        assert_eq!(
            eligibility(&sessions, "pager", true),
            DeepEligibility {
                eligible: true,
                app: Some("more".to_string()),
            }
        );
        // A read-only server can never deep capture: it would have to type
        // scroll keys into the user's PTY.
        assert!(!eligibility(&sessions, "pager", false).eligible);

        let shell = wait_for_app(&sessions, "shell").await;
        assert_eq!(shell.as_deref(), Some("sh"));
        assert_eq!(
            eligibility(&sessions, "shell", true),
            DeepEligibility {
                eligible: false,
                app: Some("sh".to_string()),
            }
        );

        let _ = std::fs::remove_file(&long_file);
    }

    /// A real pager is scrolled through long content: the capture sees more
    /// than one screenful, renders as type `deep`, and does not leave the
    /// pager parked at content end (`more` exits back to the shell, the
    /// closest achievable restore).
    #[cfg(target_os = "linux")]
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn capture_deep_pages_through_more_and_restores() {
        if !command_exists("more") {
            eprintln!("skipping: `more` not installed");
            return;
        }
        let long_file = std::env::temp_dir().join(format!(
            "ttyx-deep-capture-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        let last_line = 300;
        std::fs::write(
            &long_file,
            (1..=last_line)
                .map(|i| format!("content line {i}\n"))
                .collect::<String>(),
        )
        .unwrap();

        let sessions = SessionManager::new(100, None, None);
        spawn_session(
            &sessions,
            "pager",
            vec![
                "/bin/sh".to_string(),
                // Job control (`-m`) gives the pager its own process group,
                // like an interactive shell would.
                "-mc".to_string(),
                format!("more {}; echo CAPTURE_DONE_MARKER", long_file.display()),
            ],
        );
        assert_eq!(
            wait_for_named_app(&sessions, "pager", "more").await.as_deref(),
            Some("more")
        );

        let capture = capture_deep(&sessions, "pager", true)
            .await
            .expect("deep capture succeeds");

        // Multi-screen content: far more rows than a single 24-row screen,
        // covering both the first and last lines of the file.
        assert!(capture.pages >= 3, "pages: {}", capture.pages);
        assert!(capture.rows.len() > 24, "rows: {}", capture.rows.len());
        let all_text: String = capture
            .rows
            .iter()
            .flat_map(|row| row.cells.iter().map(|cell| cell.text.as_str()))
            .collect();
        assert!(all_text.contains("content line 1"), "{all_text:?}");
        assert!(
            all_text.contains(&format!("content line {last_line}")),
            "final content line missing"
        );

        // The document renders as a deep snapshot.
        let html = crate::snapshot::html::render_document(
            &capture.rows,
            "pager",
            capture.title.as_deref(),
            super::super::SnapshotKind::Deep,
        );
        assert!(html.contains(r#"<meta name="ttyx-snapshot:type" content="deep">"#));

        // The session was left usable: `more` exited and the shell moved on.
        let settled = settle(&sessions, "pager", Duration::from_secs(5))
            .await
            .expect("session alive");
        let screen_text: String = settled
            .screen
            .iter()
            .flat_map(|row| row.cells.iter().map(|cell| cell.text.as_str()))
            .collect();
        assert!(
            screen_text.contains("CAPTURE_DONE_MARKER"),
            "pager was left behind: {screen_text:?}"
        );
        assert_ne!(foreground_app(&sessions, "pager").as_deref(), Some("more"));

        // The capture flag is released for the next request.
        let in_progress = sessions
            .with("pager", |s| s.capture_in_progress.load(Ordering::SeqCst))
            .unwrap();
        assert!(!in_progress);

        let _ = std::fs::remove_file(&long_file);
    }
}
