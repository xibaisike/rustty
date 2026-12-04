//! Capture registry and state machine: one capture per session, token-scoped
//! lookup, fail-closed restore registration, and server-side bounds.

use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Instant, SystemTime, UNIX_EPOCH};

use crate::session::SessionManager;
use crate::term::ScreenSnapshot;

use super::super::deep::{self, AppIdentity};
use super::{keys, screen_text, MAX_PAGES, OVERALL_TIMEOUT};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CapturePhase {
    AwaitingRestore,
    Capturing,
    Finalizing,
    Done,
    Failed,
}

impl CapturePhase {
    pub fn active(self) -> bool {
        matches!(self, Self::AwaitingRestore | Self::Capturing)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "snake_case")]
pub enum RestoreOutcome {
    Executed,
    SkippedAppGone,
    NotRegistered,
    WriteFailed,
}

#[derive(Debug, Clone, serde::Serialize)]
pub struct CaptureOutcome {
    pub snapshot: Option<String>,
    pub reason: Option<String>,
    pub restore: RestoreOutcome,
    pub pages: usize,
}

pub struct CaptureInner {
    pub phase: CapturePhase,
    pub frames: Vec<ScreenSnapshot>,
    pub restore_keys: Option<Vec<String>>,
    pub started: Instant,
    pub last_call: Instant,
    pub run_id: Option<String>,
    pub original: AppIdentity,
    pub requested_name: Option<String>,
    pub outcome: Option<CaptureOutcome>,
}

pub struct CaptureEntry {
    pub id: String,
    pub session: String,
    pub token: String,
    pub inner: Mutex<CaptureInner>,
    /// Serializes PTY-driving calls so two tool calls can never interleave
    /// writes and settles on the same session.
    pub send_lock: tokio::sync::Mutex<()>,
}

impl std::fmt::Debug for CaptureEntry {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("CaptureEntry")
            .field("id", &self.id)
            .field("session", &self.session)
            .field("phase", &self.inner.lock().map(|inner| inner.phase))
            .finish()
    }
}

#[derive(Debug, PartialEq, Eq)]
pub enum BeginError {
    NotEligible,
    InProgress,
    SessionGone,
}

#[derive(Debug, PartialEq, Eq)]
pub enum ToolError {
    NotRegistered,
    UnknownKey,
    BadSearch,
    AppGone,
    Bounds,
    Finished,
    SessionGone,
}

#[derive(Debug, PartialEq, Eq)]
pub struct SendReport {
    pub screen: String,
    pub pages: usize,
    pub pages_left: usize,
    pub time_left_ms: u64,
}

/// In-memory capture registry (sibling of `AgentManager`): the latest capture
/// per session plus token-scoped lookup for the MCP endpoint. A server restart
/// starts empty; snapshots themselves are restart-safe on disk.
pub struct CaptureManager {
    sessions: Arc<SessionManager>,
    by_session: Mutex<HashMap<String, Arc<CaptureEntry>>>,
    by_token: Mutex<HashMap<String, Arc<CaptureEntry>>>,
    next_seq: AtomicU64,
}

impl CaptureManager {
    pub fn new(sessions: Arc<SessionManager>) -> Self {
        Self {
            sessions,
            by_session: Mutex::new(HashMap::new()),
            by_token: Mutex::new(HashMap::new()),
            next_seq: AtomicU64::new(0),
        }
    }

    pub(crate) fn sessions(&self) -> &Arc<SessionManager> {
        &self.sessions
    }

    /// Start a capture: eligibility gate, per-session lock, original app
    /// identity, and the first settled frame (page 1).
    pub async fn begin(
        &self,
        session: &str,
        requested_name: Option<String>,
        writable: bool,
    ) -> Result<Arc<CaptureEntry>, BeginError> {
        if !deep::eligibility(&self.sessions, session, writable).eligible {
            return Err(BeginError::NotEligible);
        }
        let original =
            deep::app_identity(&self.sessions, session).ok_or(BeginError::SessionGone)?;

        let acquired = self
            .sessions
            .with(session, |s| {
                s.capture_in_progress
                    .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
                    .is_ok()
            })
            .ok_or(BeginError::SessionGone)?;
        if !acquired {
            return Err(BeginError::InProgress);
        }

        let first = match deep::settle(&self.sessions, session, deep::PAGE_TIMEOUT).await {
            Some(frame) => frame,
            None => {
                self.release_lock(session);
                return Err(BeginError::SessionGone);
            }
        };

        let now = Instant::now();
        let entry = Arc::new(CaptureEntry {
            id: self.next_id(),
            session: session.to_string(),
            token: random_token(),
            inner: Mutex::new(CaptureInner {
                phase: CapturePhase::AwaitingRestore,
                frames: vec![first],
                restore_keys: None,
                started: now,
                last_call: now,
                run_id: None,
                original,
                requested_name,
                outcome: None,
            }),
            send_lock: tokio::sync::Mutex::new(()),
        });

        let previous = self
            .by_session
            .lock()
            .expect("capture registry poisoned")
            .insert(session.to_string(), entry.clone());
        let mut tokens = self.by_token.lock().expect("capture token map poisoned");
        if let Some(previous) = previous {
            tokens.remove(&previous.token);
        }
        tokens.insert(entry.token.clone(), entry.clone());
        Ok(entry)
    }

    /// Token-scoped lookup: the only way the MCP endpoint addresses a capture.
    /// Terminal captures are unregistered, so a finished token stops working.
    pub fn by_token(&self, token: &str) -> Option<Arc<CaptureEntry>> {
        self.by_token
            .lock()
            .expect("capture token map poisoned")
            .get(token)
            .cloned()
    }

    /// Latest capture for a session (any phase), for the snapshot list status.
    pub fn latest(&self, session: &str) -> Option<Arc<CaptureEntry>> {
        self.by_session
            .lock()
            .expect("capture registry poisoned")
            .get(session)
            .cloned()
    }

    pub(crate) fn unregister_token(&self, token: &str) {
        self.by_token
            .lock()
            .expect("capture token map poisoned")
            .remove(token);
    }

    pub(crate) fn release_lock(&self, session: &str) {
        self.sessions.with(session, |s| {
            s.capture_in_progress.store(false, Ordering::SeqCst);
        });
    }

    /// Register (or replace) the restore keys. Fail-closed: no key send or
    /// search is accepted before this succeeds.
    pub fn register_restore(
        &self,
        entry: &CaptureEntry,
        names: &[String],
    ) -> Result<(), ToolError> {
        if keys::sequence_bytes(names).is_none() {
            return Err(ToolError::UnknownKey);
        }
        let mut inner = entry.inner.lock().expect("capture state poisoned");
        if !inner.phase.active() {
            return Err(ToolError::Finished);
        }
        inner.restore_keys = Some(names.to_vec());
        inner.phase = CapturePhase::Capturing;
        inner.last_call = Instant::now();
        Ok(())
    }

    pub fn attach_run(&self, entry: &CaptureEntry, run_id: &str) {
        let mut inner = entry.inner.lock().expect("capture state poisoned");
        inner.run_id = Some(run_id.to_string());
        inner.last_call = Instant::now();
    }

    /// Record agent activity (any tool call) for the idle deadline.
    pub fn touch(&self, entry: &CaptureEntry) {
        let mut inner = entry.inner.lock().expect("capture state poisoned");
        inner.last_call = Instant::now();
    }

    pub async fn send_keys(
        &self,
        entry: &CaptureEntry,
        names: &[String],
    ) -> Result<SendReport, ToolError> {
        let bytes = keys::sequence_bytes(names).ok_or(ToolError::UnknownKey)?;
        self.send_bytes(entry, bytes).await
    }

    pub async fn search(&self, entry: &CaptureEntry, text: &str) -> Result<SendReport, ToolError> {
        let bytes = keys::search_bytes(text).ok_or(ToolError::BadSearch)?;
        self.send_bytes(entry, bytes).await
    }

    /// One coarse step: gate, write, settle, accumulate — the agent spends a
    /// roundtrip per page, never per poll.
    async fn send_bytes(
        &self,
        entry: &CaptureEntry,
        bytes: Vec<u8>,
    ) -> Result<SendReport, ToolError> {
        let _serial = entry.send_lock.lock().await;
        let original = {
            let inner = entry.inner.lock().expect("capture state poisoned");
            if !inner.phase.active() {
                return Err(ToolError::Finished);
            }
            if inner.restore_keys.is_none() {
                return Err(ToolError::NotRegistered);
            }
            if inner.frames.len() >= MAX_PAGES || inner.started.elapsed() >= OVERALL_TIMEOUT {
                return Err(ToolError::Bounds);
            }
            inner.original.clone()
        };

        if !deep::foreground_is(&self.sessions, &entry.session, &original) {
            return Err(ToolError::AppGone);
        }
        let pty = self
            .sessions
            .with(&entry.session, |s| s.pty.clone())
            .flatten()
            .ok_or(ToolError::SessionGone)?;
        pty.write(&bytes).map_err(|_| ToolError::SessionGone)?;
        let frame = deep::settle(&self.sessions, &entry.session, deep::PAGE_TIMEOUT)
            .await
            .ok_or(ToolError::SessionGone)?;

        let mut inner = entry.inner.lock().expect("capture state poisoned");
        if !inner.phase.active() {
            return Err(ToolError::Finished);
        }
        inner.frames.push(frame);
        inner.last_call = Instant::now();
        let pages = inner.frames.len();
        Ok(SendReport {
            screen: screen_text(inner.frames.last().expect("frame just pushed")),
            pages,
            pages_left: MAX_PAGES - pages,
            time_left_ms: OVERALL_TIMEOUT
                .saturating_sub(inner.started.elapsed())
                .as_millis() as u64,
        })
    }

    fn next_id(&self) -> String {
        let seq = self.next_seq.fetch_add(1, Ordering::Relaxed);
        let millis = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_millis();
        format!("cap-{millis:x}-{seq:x}")
    }
}

#[cfg(unix)]
fn random_token() -> String {
    use std::io::Read;
    let mut buf = [0u8; 24];
    std::fs::File::open("/dev/urandom")
        .and_then(|mut file| file.read_exact(&mut buf))
        .expect("capture token entropy");
    buf.iter().map(|byte| format!("{byte:02x}")).collect()
}

#[cfg(not(unix))]
fn random_token() -> String {
    // Captures cannot begin on non-unix (no foreground detection), so this
    // is never reached in practice.
    unreachable!("capture tokens are unix-only")
}

#[cfg(all(test, target_os = "linux"))]
mod tests {
    use super::*;
    use crate::pty;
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
                let identity = deep::app_identity(sessions, name);
                if identity.as_ref().and_then(|id| id.comm.as_deref()) == Some(expected) {
                    break;
                }
                tokio::time::sleep(Duration::from_millis(20)).await;
            }
        })
        .await
        .expect("expected foreground app within 5s");
    }

    fn manager() -> (Arc<SessionManager>, CaptureManager) {
        let sessions = SessionManager::new(100, None, None);
        let manager = CaptureManager::new(sessions.clone());
        (sessions, manager)
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn begin_locks_the_session_and_rejects_a_second_capture() {
        let (sessions, manager) = manager();
        spawn_session(
            &sessions,
            "cap",
            vec!["/bin/sh".into(), "-mc".into(), "sleep 30".into()],
        );
        wait_for_app(&sessions, "cap", "sleep").await;

        let entry = manager.begin("cap", None, true).await.expect("begin");
        assert_eq!(
            entry.inner.lock().unwrap().phase,
            CapturePhase::AwaitingRestore
        );
        assert_eq!(entry.inner.lock().unwrap().frames.len(), 1);
        assert!(manager.by_token(&entry.token).is_some());
        assert!(manager.by_token("wrong-token").is_none());

        assert_eq!(
            manager.begin("cap", None, true).await.err(),
            Some(BeginError::InProgress)
        );

        manager.release_lock("cap");
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn shell_foreground_and_readonly_are_not_eligible() {
        let (sessions, manager) = manager();
        // Plain interactive shell: the foreground leader IS the session root.
        spawn_session(&sessions, "shell", vec!["/bin/sh".into()]);
        wait_for_app(&sessions, "shell", "sh").await;
        assert_eq!(
            manager.begin("shell", None, true).await.err(),
            Some(BeginError::NotEligible)
        );

        spawn_session(
            &sessions,
            "app",
            vec!["/bin/sh".into(), "-mc".into(), "sleep 30".into()],
        );
        wait_for_app(&sessions, "app", "sleep").await;
        assert_eq!(
            manager.begin("app", None, false).await.err(),
            Some(BeginError::NotEligible)
        );
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn sends_are_fail_closed_and_registration_is_replaceable() {
        let (sessions, manager) = manager();
        spawn_session(
            &sessions,
            "cap",
            vec!["/bin/sh".into(), "-mc".into(), "sleep 30".into()],
        );
        wait_for_app(&sessions, "cap", "sleep").await;
        let entry = manager.begin("cap", None, true).await.expect("begin");

        // No restore registered yet: both key sends and search are refused.
        assert_eq!(
            manager.send_keys(&entry, &["space".into()]).await,
            Err(ToolError::NotRegistered)
        );
        assert_eq!(
            manager.search(&entry, "term").await,
            Err(ToolError::NotRegistered)
        );

        // Unknown names reject the whole registration.
        assert_eq!(
            manager.register_restore(&entry, &["g".into(), "!rm".into()]),
            Err(ToolError::UnknownKey)
        );
        assert!(entry.inner.lock().unwrap().restore_keys.is_none());

        manager
            .register_restore(&entry, &["g".into()])
            .expect("register");
        assert_eq!(entry.inner.lock().unwrap().phase, CapturePhase::Capturing);
        manager
            .register_restore(&entry, &["page_up".into(), "page_up".into()])
            .expect("replace");
        assert_eq!(
            entry.inner.lock().unwrap().restore_keys,
            Some(vec!["page_up".to_string(), "page_up".to_string()])
        );

        manager.release_lock("cap");
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn raw_bytes_and_control_text_are_rejected_before_any_write() {
        let (sessions, manager) = manager();
        spawn_session(
            &sessions,
            "cap",
            vec!["/bin/sh".into(), "-mc".into(), "sleep 30".into()],
        );
        wait_for_app(&sessions, "cap", "sleep").await;
        let entry = manager.begin("cap", None, true).await.expect("begin");
        manager
            .register_restore(&entry, &["g".into()])
            .expect("register");

        assert_eq!(
            manager.send_keys(&entry, &["\x1b[6~".into()]).await,
            Err(ToolError::UnknownKey)
        );
        assert_eq!(
            manager.search(&entry, "a\rb").await,
            Err(ToolError::BadSearch)
        );
        // Nothing accumulated beyond the initial frame.
        assert_eq!(entry.inner.lock().unwrap().frames.len(), 1);

        manager.release_lock("cap");
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn foreground_is_checks_pid_and_start_time() {
        let (sessions, _manager) = manager();
        spawn_session(
            &sessions,
            "cap",
            vec!["/bin/sh".into(), "-mc".into(), "sleep 30".into()],
        );
        // Poll synchronously for the foreground (no async runtime needed).
        let original = loop {
            if let Some(identity) = deep::app_identity(&sessions, "cap") {
                if identity.comm.as_deref() == Some("sleep") {
                    break identity;
                }
            }
            std::thread::sleep(Duration::from_millis(20));
        };
        assert!(deep::foreground_is(&sessions, "cap", &original));

        let reused = AppIdentity {
            pid: original.pid,
            start: original.start.map(|start| start + 1),
            comm: original.comm.clone(),
        };
        assert!(!deep::foreground_is(&sessions, "cap", &reused));

        let other = AppIdentity {
            pid: original.pid + 1,
            start: original.start,
            comm: original.comm.clone(),
        };
        assert!(!deep::foreground_is(&sessions, "cap", &other));
    }
}
