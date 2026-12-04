//! Capture termination: gated restore, snapshot persistence, lock and token
//! release — on every exit path (finish, abort, failure, supervisor drop).

use std::sync::Arc;

use super::super::deep::{self, stitch_pages};
use super::super::store::SnapshotStore;
use super::super::SnapshotKind;
use super::keys;
use super::state::{CaptureEntry, CaptureManager, CaptureOutcome, CapturePhase, RestoreOutcome};

/// How a capture ends. `Finish` exports the accumulated frames; `Abort` and
/// `Fail` discard them and record why.
pub enum EndKind {
    Finish,
    Abort { reason: String },
    Fail { reason: String },
}

/// Terminate a capture. Idempotent: a terminal capture returns its recorded
/// outcome unchanged. Restore runs first (gated on the original app still
/// being foreground), then the snapshot is persisted on finish, then the
/// token and per-session lock are released.
pub async fn finalize(
    manager: &CaptureManager,
    entry: &CaptureEntry,
    store: &SnapshotStore,
    end: EndKind,
) -> CaptureOutcome {
    // Serialize against in-flight key sends so restore bytes never
    // interleave with a page write.
    let _serial = entry.send_lock.lock().await;

    let (restore_keys, original, frames, requested_name) = {
        let mut inner = entry.inner.lock().expect("capture state poisoned");
        if let Some(outcome) = &inner.outcome {
            return outcome.clone();
        }
        inner.phase = CapturePhase::Finalizing;
        (
            inner.restore_keys.take(),
            inner.original.clone(),
            std::mem::take(&mut inner.frames),
            inner.requested_name.clone(),
        )
    };
    let pages = frames.len();

    let restore = match restore_keys {
        None => RestoreOutcome::NotRegistered,
        Some(names) => {
            if !deep::foreground_is(manager.sessions(), &entry.session, &original) {
                RestoreOutcome::SkippedAppGone
            } else {
                let bytes = keys::sequence_bytes(&names).expect("validated at registration");
                let pty = manager
                    .sessions()
                    .with(&entry.session, |s| s.pty.clone())
                    .flatten();
                match pty {
                    Some(pty) if pty.write(&bytes).is_ok() => RestoreOutcome::Executed,
                    _ => RestoreOutcome::WriteFailed,
                }
            }
        }
    };

    let (phase, snapshot, reason) = match end {
        EndKind::Finish => {
            let title = frames.last().and_then(|frame| frame.title.clone());
            let rows = frames
                .iter()
                .fold(Vec::new(), |acc, frame| stitch_pages(&acc, &frame.screen));
            let html = super::super::html::render_document(
                &rows,
                &entry.session,
                title.as_deref(),
                SnapshotKind::Deep,
            );
            match store.create(
                &entry.session,
                requested_name.as_deref(),
                &html,
                SnapshotKind::Deep,
            ) {
                Ok(meta) => (CapturePhase::Done, Some(meta.name), None),
                Err(err) => (
                    CapturePhase::Failed,
                    None,
                    Some(format!("snapshot store: {err:?}")),
                ),
            }
        }
        EndKind::Abort { reason } => (CapturePhase::Failed, None, Some(reason)),
        EndKind::Fail { reason } => (CapturePhase::Failed, None, Some(reason)),
    };

    let outcome = CaptureOutcome {
        snapshot,
        reason,
        restore,
        pages,
    };
    {
        let mut inner = entry.inner.lock().expect("capture state poisoned");
        inner.phase = phase;
        inner.outcome = Some(outcome.clone());
    }
    manager.unregister_token(&entry.token);
    manager.release_lock(&entry.session);
    outcome
}

/// Panic/early-return backstop for the capture supervisor: if the guard is
/// dropped without `complete`, the capture is failed (and restored) on the
/// current tokio runtime instead of holding the session lock forever.
pub struct FinalizeGuard {
    manager: Arc<CaptureManager>,
    entry: Arc<CaptureEntry>,
    store: Arc<SnapshotStore>,
    armed: bool,
}

impl FinalizeGuard {
    pub fn new(
        manager: Arc<CaptureManager>,
        entry: Arc<CaptureEntry>,
        store: Arc<SnapshotStore>,
    ) -> Self {
        Self {
            manager,
            entry,
            store,
            armed: true,
        }
    }

    pub async fn complete(mut self, end: EndKind) -> CaptureOutcome {
        self.armed = false;
        finalize(&self.manager, &self.entry, &self.store, end).await
    }
}

impl Drop for FinalizeGuard {
    fn drop(&mut self) {
        if !self.armed {
            return;
        }
        if let Ok(handle) = tokio::runtime::Handle::try_current() {
            let manager = self.manager.clone();
            let entry = self.entry.clone();
            let store = self.store.clone();
            handle.spawn(async move {
                finalize(
                    &manager,
                    &entry,
                    &store,
                    EndKind::Fail {
                        reason: "capture supervisor dropped".to_string(),
                    },
                )
                .await;
            });
        }
    }
}

#[cfg(all(test, target_os = "linux"))]
mod tests {
    use super::*;
    use crate::pty;
    use crate::session::SessionManager;
    use crate::snapshot::capture::state::{BeginError, ToolError};
    use std::sync::atomic::Ordering;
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

    fn long_file(last_line: u32) -> std::path::PathBuf {
        let path = std::env::temp_dir().join(format!(
            "ttyx-capture-finalize-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        std::fs::write(
            &path,
            (1..=last_line)
                .map(|i| format!("content line {i}\n"))
                .collect::<String>(),
        )
        .unwrap();
        path
    }

    fn temp_store() -> (Arc<SnapshotStore>, std::path::PathBuf) {
        let root = std::env::temp_dir().join(format!(
            "ttyx-capture-store-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        (Arc::new(SnapshotStore::new(root.clone())), root)
    }

    fn flag_released(sessions: &Arc<SessionManager>, name: &str) -> bool {
        !sessions
            .with(name, |s| s.capture_in_progress.load(Ordering::SeqCst))
            .unwrap()
    }

    /// Page through a real `more` until it exits at content end, then
    /// finish: the stitched snapshot covers far more than one screenful,
    /// restore is reported skipped (the app already left), and the session
    /// is released without capture keys ever reaching the shell.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn finish_stitches_pages_and_reports_restore_honestly() {
        if !command_exists("more") {
            eprintln!("skipping: `more` not installed");
            return;
        }
        let last_line = 300;
        let file = long_file(last_line);
        let sessions = SessionManager::new(100, None, None);
        let manager = Arc::new(CaptureManager::new(sessions.clone()));
        let (store, store_root) = temp_store();
        spawn_session(
            &sessions,
            "pager",
            vec![
                "/bin/sh".into(),
                "-mc".into(),
                format!("more {}; echo CAPTURE_DONE_MARKER", file.display()),
            ],
        );
        wait_for_app(&sessions, "pager", "more").await;

        let entry = manager.begin("pager", None, true).await.expect("begin");
        manager
            .register_restore(&entry, &["q".into()])
            .expect("register");

        // Drive pages until `more` exits at EOF; the foreground gate turns
        // the next send away instead of typing into the shell.
        let mut sends = 0;
        loop {
            match manager.send_keys(&entry, &["space".into()]).await {
                Ok(report) => {
                    sends += 1;
                    assert!(report.pages_left > 0);
                    assert!(sends < 60, "runaway pager loop");
                }
                Err(ToolError::AppGone) => break,
                Err(other) => panic!("unexpected send error: {other:?}"),
            }
        }
        assert!(sends >= 3, "pages: {sends}");

        let outcome = finalize(&manager, &entry, &store, EndKind::Finish).await;
        assert_eq!(outcome.restore, RestoreOutcome::SkippedAppGone);
        assert!(outcome.pages >= 4);
        let name = outcome.snapshot.expect("snapshot persisted");
        assert!(entry.inner.lock().unwrap().phase == CapturePhase::Done);

        let html = store.read("pager", &name).expect("readable");
        assert!(html.contains(r#"<meta name="ttyx-snapshot:type" content="deep">"#));
        assert!(html.contains("content line 1"));
        assert!(html.contains(&format!("content line {last_line}")));

        // Token dead, lock released, shell moved on without injected keys.
        assert!(manager.by_token(&entry.token).is_none());
        assert!(flag_released(&sessions, "pager"));
        let settled = deep::settle(&sessions, "pager", Duration::from_secs(5))
            .await
            .expect("session alive");
        let text = crate::snapshot::capture::screen_text(&settled);
        assert!(text.contains("CAPTURE_DONE_MARKER"), "{text:?}");

        let _ = std::fs::remove_file(&file);
        let _ = std::fs::remove_dir_all(&store_root);
    }

    /// Abort executes the registered restore (quitting `more`), leaves no
    /// snapshot, and records the agent's reason.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn abort_restores_and_leaves_no_snapshot() {
        if !command_exists("more") {
            eprintln!("skipping: `more` not installed");
            return;
        }
        let file = long_file(100);
        let sessions = SessionManager::new(100, None, None);
        let manager = Arc::new(CaptureManager::new(sessions.clone()));
        let (store, store_root) = temp_store();
        spawn_session(
            &sessions,
            "pager",
            vec![
                "/bin/sh".into(),
                "-mc".into(),
                format!("more {}; exec sh", file.display()),
            ],
        );
        wait_for_app(&sessions, "pager", "more").await;

        let entry = manager.begin("pager", None, true).await.expect("begin");
        manager
            .register_restore(&entry, &["q".into()])
            .expect("register");
        manager
            .send_keys(&entry, &["space".into()])
            .await
            .expect("one page");

        let outcome = finalize(
            &manager,
            &entry,
            &store,
            EndKind::Abort {
                reason: "content not capturable".into(),
            },
        )
        .await;
        assert_eq!(outcome.restore, RestoreOutcome::Executed);
        assert_eq!(outcome.snapshot, None);
        assert_eq!(outcome.reason.as_deref(), Some("content not capturable"));
        assert!(store.list("pager").unwrap().is_empty());
        assert!(manager.by_token(&entry.token).is_none());
        assert!(flag_released(&sessions, "pager"));

        // `q` quit the pager: the shell is foreground again.
        wait_for_app(&sessions, "pager", "sh").await;

        let _ = std::fs::remove_file(&file);
        let _ = std::fs::remove_dir_all(&store_root);
    }

    /// Restore is skipped (never written) once the original app has exited,
    /// and finalize is idempotent on every path.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn restore_is_gated_and_finalize_is_idempotent() {
        let sessions = SessionManager::new(100, None, None);
        let manager = Arc::new(CaptureManager::new(sessions.clone()));
        let (store, store_root) = temp_store();
        spawn_session(
            &sessions,
            "brief",
            vec![
                "/bin/sh".into(),
                "-mc".into(),
                "sleep 0.5; echo AFTER_MARKER; exec sh".into(),
            ],
        );
        wait_for_app(&sessions, "brief", "sleep").await;
        let entry = manager.begin("brief", None, true).await.expect("begin");
        manager
            .register_restore(&entry, &["enter".into()])
            .expect("register");

        // Wait for the app to exit back to the shell.
        wait_for_app(&sessions, "brief", "sh").await;

        let outcome = finalize(
            &manager,
            &entry,
            &store,
            EndKind::Fail {
                reason: "deadline".into(),
            },
        )
        .await;
        assert_eq!(outcome.restore, RestoreOutcome::SkippedAppGone);
        assert_eq!(outcome.reason.as_deref(), Some("deadline"));
        assert!(flag_released(&sessions, "brief"));

        // Second finalize returns the recorded outcome, no new snapshot.
        let again = finalize(&manager, &entry, &store, EndKind::Finish).await;
        assert_eq!(again.reason.as_deref(), Some("deadline"));
        assert_eq!(again.snapshot, None);
        assert!(store.list("brief").unwrap().is_empty());

        // The lock is free for a new capture once an app is foreground.
        assert_eq!(
            manager.begin("brief", None, true).await.err(),
            Some(BeginError::NotEligible)
        );

        let _ = std::fs::remove_dir_all(&store_root);
    }

    /// A dropped supervisor guard fails the capture and releases the
    /// session instead of holding the lock forever.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn dropped_guard_fails_the_capture() {
        let sessions = SessionManager::new(100, None, None);
        let manager = Arc::new(CaptureManager::new(sessions.clone()));
        let (store, store_root) = temp_store();
        spawn_session(
            &sessions,
            "app",
            vec!["/bin/sh".into(), "-mc".into(), "sleep 30".into()],
        );
        wait_for_app(&sessions, "app", "sleep").await;
        let entry = manager.begin("app", None, true).await.expect("begin");
        manager
            .register_restore(&entry, &["g".into()])
            .expect("register");

        {
            let _guard = FinalizeGuard::new(manager.clone(), entry.clone(), store.clone());
            // Dropped without complete: the backstop must fire.
        }
        tokio::time::timeout(Duration::from_secs(5), async {
            loop {
                if flag_released(&sessions, "app") {
                    break;
                }
                tokio::time::sleep(Duration::from_millis(20)).await;
            }
        })
        .await
        .expect("guard backstop released the lock");
        let inner = entry.inner.lock().unwrap();
        assert_eq!(inner.phase, CapturePhase::Failed);
        assert_eq!(
            inner.outcome.as_ref().unwrap().reason.as_deref(),
            Some("capture supervisor dropped")
        );
        drop(inner);
        assert!(manager.by_token(&entry.token).is_none());

        let _ = std::fs::remove_dir_all(&store_root);
    }
}
