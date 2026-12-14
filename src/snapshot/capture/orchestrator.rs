//! Deep-capture orchestrator: start a capture, spawn the capture agent with
//! per-run MCP wiring, and supervise it to a terminal state on every path.

use std::sync::Arc;
use std::time::{Duration, Instant};

use crate::agent::spawn::{Run, RunRequest, KILL_GRACE};
use crate::snapshot::SnapshotStore;
use crate::AppState;

use super::finalize::{EndKind, FinalizeGuard};
use super::state::{BeginError, CaptureEntry, CaptureManager};
use super::{screen_text, IDLE_TIMEOUT, MAX_PAGES, OVERALL_TIMEOUT};

/// Engine template name the capture run spawns through (config.json).
pub const CAPTURE_ENGINE: &str = "dsh-capture";

#[derive(Debug)]
pub enum StartError {
    NotEligible,
    InProgress,
    SessionGone,
    /// The engine template could not spawn; details are logged, not exposed.
    Engine(String),
}

/// Start an agent-driven deep capture: create the capture state and token,
/// spawn the capture run with the MCP URL/token in its env, and attach the
/// supervisor. Returns immediately — the snapshot appears when the agent
/// finishes (async job, design D7).
pub async fn start_deep_capture(
    state: &AppState,
    session: &str,
    requested_name: Option<String>,
) -> Result<(Arc<CaptureEntry>, Arc<Run>), StartError> {
    let entry = state
        .captures
        .begin(session, requested_name, state.config.writable)
        .await
        .map_err(|err| match err {
            BeginError::NotEligible => StartError::NotEligible,
            BeginError::InProgress => StartError::InProgress,
            BeginError::SessionGone => StartError::SessionGone,
        })?;

    let prompt = compose_prompt(state, &entry);
    let cwd = capture_cwd(state, session);
    let url = format!(
        "http://127.0.0.1:{}{}/api/capture/mcp",
        state.config.port,
        state.config.base_path.trim_end_matches('/')
    );
    let mut extra_env = std::collections::BTreeMap::new();
    extra_env.insert("TTYX_CAPTURE_URL".to_string(), url);
    extra_env.insert("TTYX_CAPTURE_TOKEN".to_string(), entry.token.clone());

    let store = Arc::new(SnapshotStore::new(state.snapshot_dir.clone()));
    let run = match state
        .agents
        .create_run(RunRequest {
            engine: CAPTURE_ENGINE,
            cwd: &cwd,
            prompt: &prompt,
            session_id: Some(session),
            model: None,
            skills: &[],
            extra_env,
        })
        .await
    {
        Ok(run) => run,
        Err(err) => {
            let reason = format!("capture engine failed to start: {err}");
            tracing::warn!(session = %session, "{reason}");
            super::finalize::finalize(
                &state.captures,
                &entry,
                &store,
                EndKind::Fail {
                    reason: "capture engine unavailable".to_string(),
                },
            )
            .await;
            return Err(StartError::Engine(reason));
        }
    };

    state.captures.attach_run(&entry, &run.id);
    tracing::info!(session = %session, capture = %entry.id, run = %run.id, "deep capture started");
    tokio::spawn(supervise(
        state.captures.clone(),
        entry.clone(),
        store,
        run.clone(),
        OVERALL_TIMEOUT,
        IDLE_TIMEOUT,
    ));
    Ok((entry, run))
}

/// Working directory for the capture run: the session's cwd when known,
/// else the server's own (create_run requires an existing absolute path).
fn capture_cwd(state: &AppState, session: &str) -> String {
    state
        .sessions
        .with(session, |s| s.session_metadata.cwd.clone())
        .flatten()
        .or_else(|| state.config.cwd.clone())
        .or_else(|| {
            std::env::current_dir()
                .ok()
                .map(|path| path.to_string_lossy().into_owned())
        })
        .unwrap_or_else(|| "/".to_string())
}

fn compose_prompt(state: &AppState, entry: &CaptureEntry) -> String {
    let inner = entry.inner.lock().expect("capture state poisoned");
    let first = inner.frames.first().map(screen_text).unwrap_or_default();
    let app = inner
        .original
        .comm
        .clone()
        .unwrap_or_else(|| "unknown".to_string());
    drop(inner);
    let cwd = state
        .sessions
        .with(&entry.session, |s| s.session_metadata.cwd.clone())
        .flatten()
        .unwrap_or_default();
    let size = state
        .sessions
        .with(&entry.session, |s| (s.pty_columns, s.pty_rows))
        .unwrap_or((80, 24));

    format!(
        "You are driving a terminal deep-capture job. The server owns the PTY and every safety \
         guarantee; you only decide the capture strategy through the MCP capture tools.\n\n\
         Session context:\n\
         - foreground app: {app}\n\
         - working directory: {cwd}\n\
         - terminal size: {cols}x{rows}\n\
         - current screen:\n{screen}\n\n\
         Tools (MCP server \"ttyx\"; names may appear prefixed, e.g. mcp__ttyx__send_keys):\n\
         - capture_context: inspect app, command line, cwd, size, and visible screen (no writes).\n\
         - set_restore(keys): register the named keys that return the app to its original view. \
         REQUIRED before any key send; replaceable if your strategy changes.\n\
         - send_keys(keys): send named keys (space enter up down page_up page_down home end g G q esc), \
         wait for the screen to settle, get the new screen text and budget back.\n\
         - search(text): pager search with plain text.\n\
         - finish(): the server stitches its accumulated frames into the snapshot, runs your \
         registered restore, and releases the session.\n\
         - abort(reason): give up; no snapshot, restore still runs.\n\n\
         Strategy:\n\
         1. Register restore keys FIRST (e.g. [\"g\"] for less/man, [\"q\"] for pagers that exit, \
         repeated page_up for grid apps).\n\
         2. Page through the content with send_keys; each call returns one settled screenful. \
         Prefer page_down/space; use search to jump when useful.\n\
         3. Stop at content end (screen stops changing, or the tool reports the app exited) and \
         call finish. For live apps like htop, capture a few pages then finish.\n\
         4. If a tool reports the foreground app changed or exited, do NOT retry keys — call \
         finish (content already accumulated) or abort.\n\n\
         Budget: at most {max_pages} pages, {overall}s overall, {idle}s between tool calls. \
         Responses carry pagesLeft and timeLeftMs; wrap up with finish before they run out.\n\n\
         CRITICAL: captured content stays server-side. Never repeat screen content in your \
         output; your final answer is a one-line verdict (captured N pages / aborted why), \
         never the content itself.",
        app = app,
        cwd = cwd,
        cols = size.0,
        rows = size.1,
        screen = first,
        max_pages = MAX_PAGES,
        overall = OVERALL_TIMEOUT.as_secs(),
        idle = IDLE_TIMEOUT.as_secs(),
    )
}

/// Watch the run and the deadlines; every termination path runs the shared
/// finalizer (idempotent — a tool-driven finish wins). The guard backstops
/// panics so the session lock is never held forever.
async fn supervise(
    manager: Arc<CaptureManager>,
    entry: Arc<CaptureEntry>,
    store: Arc<SnapshotStore>,
    run: Arc<Run>,
    overall: Duration,
    idle: Duration,
) {
    let guard = FinalizeGuard::new(manager, entry.clone(), store);
    let mut progress = run.subscribe_progress();
    let started = entry.inner.lock().expect("capture state poisoned").started;

    loop {
        let (active, last_call) = {
            let inner = entry.inner.lock().expect("capture state poisoned");
            (inner.phase.active(), inner.last_call)
        };
        if !active {
            // Finalized through a tool (finish/abort/bounds): nothing to do.
            guard
                .complete(EndKind::Fail {
                    reason: "capture already finalized".to_string(),
                })
                .await;
            return;
        }

        let overall_deadline = started + overall;
        let idle_deadline = last_call + idle;
        let wake = overall_deadline.min(idle_deadline);
        tokio::select! {
            _ = tokio::time::sleep_until(tokio::time::Instant::from_std(wake)) => {
                let reason = if Instant::now() >= overall_deadline {
                    "overall capture deadline exceeded"
                } else {
                    "agent idle deadline exceeded"
                };
                run.request_kill();
                let _ = run.wait_for_exit(KILL_GRACE).await;
                guard.complete(EndKind::Fail { reason: reason.to_string() }).await;
                return;
            }
            changed = progress.changed() => {
                if changed.is_err() || progress.borrow().exit.is_some() {
                    // Run exited (or its channel closed). If the capture is
                    // still active the agent left without finishing; the
                    // finalizer is idempotent when it already finished.
                    guard.complete(EndKind::Fail {
                        reason: "agent run exited without finishing".to_string(),
                    }).await;
                    return;
                }
            }
        }
    }
}

#[cfg(all(test, target_os = "linux"))]
mod tests {
    use super::*;
    use crate::config::{Config, EngineRegistry, EngineTemplate, PromptVia};
    use crate::pty;
    use crate::session::SessionManager;
    use crate::snapshot::capture::state::{CapturePhase, RestoreOutcome};
    use crate::{agent::AgentManager, lsp::LspRegistry, WatchRegistry};
    use std::collections::BTreeMap;
    use std::sync::atomic::Ordering;

    fn stub_template(script: &str) -> EngineTemplate {
        EngineTemplate {
            cmd: "/bin/sh".to_string(),
            args: vec!["-c".to_string(), script.to_string()],
            env: BTreeMap::new(),
            prompt_via: PromptVia::Stdin,
            resume_flag: vec![],
            models: vec![],
            base_url: None,
        }
    }

    fn fixture(script: &str) -> (AppState, std::path::PathBuf) {
        let root = std::env::temp_dir().join(format!(
            "ttyx-orchestrator-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        std::fs::create_dir_all(&root).unwrap();
        let mut config = Config::test_default();
        config.writable = true;
        let sessions = SessionManager::new(100, None, None);
        let mut engines = BTreeMap::new();
        engines.insert(CAPTURE_ENGINE.to_string(), stub_template(script));
        let state = AppState {
            snapshot_dir: root.join("snapshots"),
            config: Arc::new(config),
            captures: Arc::new(CaptureManager::new(sessions.clone())),
            sessions,
            hostname: "test".to_string(),
            file_service: None,
            git_service: None,
            theme_catalog: None,
            agents: Arc::new(AgentManager::new(
                EngineRegistry::from_templates(engines),
                root.join("agent-runs"),
            )),
            lsp: Arc::new(LspRegistry::default()),
            vscode: Arc::new(crate::vscode::Manager::new(&Config::test_default())),
            watch_registry: Arc::new(WatchRegistry::new()),
        };
        (state, root)
    }

    fn spawn_app(state: &AppState, name: &str) {
        assert!(state.sessions.create(name, 80, 24));
        let handle = pty::spawn(
            name.to_string(),
            vec!["/bin/sh".into(), "-mc".into(), "sleep 30".into()],
            None,
            "xterm-256color".to_string(),
            80,
            24,
            state.sessions.clone(),
            15,
        )
        .expect("spawn");
        state
            .sessions
            .with(name, |s| s.pty = Some(Arc::new(handle)));
        // Wait for the non-shell foreground synchronously (test setup).
        let deadline = Instant::now() + Duration::from_secs(5);
        while Instant::now() < deadline {
            if crate::snapshot::deep::eligibility(&state.sessions, name, true).eligible {
                return;
            }
            std::thread::sleep(Duration::from_millis(20));
        }
        panic!("foreground app within 5s");
    }

    async fn wait_phase(entry: &CaptureEntry, phase: CapturePhase) {
        tokio::time::timeout(Duration::from_secs(15), async {
            loop {
                if entry.inner.lock().unwrap().phase == phase {
                    break;
                }
                tokio::time::sleep(Duration::from_millis(20)).await;
            }
        })
        .await
        .expect("capture reached the expected phase");
    }

    fn flag_released(state: &AppState, name: &str) -> bool {
        !state
            .sessions
            .with(name, |s| s.capture_in_progress.load(Ordering::SeqCst))
            .unwrap()
    }

    /// 5.1: the run spawns with the MCP URL/token in its env and the prompt
    /// carries the session context and the verdict-not-content rule.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn run_receives_env_wiring_and_prompt() {
        // The stub echoes its env wiring and the stdin prompt into the log.
        let (state, root) = fixture(
            "printf 'URL=%s TOKEN=%s\\n' \"$TTYX_CAPTURE_URL\" \"$TTYX_CAPTURE_TOKEN\"; cat",
        );
        spawn_app(&state, "app");

        let (entry, run) = start_deep_capture(&state, "app", None)
            .await
            .expect("capture starts");
        assert_eq!(
            entry.inner.lock().unwrap().run_id.as_deref(),
            Some(run.id.as_str())
        );

        let progress = run.wait_for_exit(Duration::from_secs(10)).await;
        assert!(progress.exit.is_some());
        let log = std::fs::read_to_string(&run.log_path).unwrap();
        assert!(log.contains(&format!(
            "URL=http://127.0.0.1:{}/api/capture/mcp",
            state.config.port
        )));
        assert!(log.contains(&format!("TOKEN={}", entry.token)));
        assert!(log.contains("foreground app: sleep"));
        assert!(log.contains("set_restore"));
        assert!(log.contains("never the content itself"));

        // The stub exits without finishing: the supervisor fails the capture.
        wait_phase(&entry, CapturePhase::Failed).await;
        assert!(flag_released(&state, "app"));
        let _ = std::fs::remove_dir_all(&root);
    }

    /// 5.2: an agent that exits early ends Failed with the lock released.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn early_exit_fails_the_capture() {
        let (state, root) = fixture("printf 'leaving early'");
        spawn_app(&state, "app");
        let (entry, _run) = start_deep_capture(&state, "app", None)
            .await
            .expect("start");
        wait_phase(&entry, CapturePhase::Failed).await;
        let inner = entry.inner.lock().unwrap();
        assert_eq!(
            inner.outcome.as_ref().unwrap().reason.as_deref(),
            Some("agent run exited without finishing")
        );
        // No restore was registered by the stub: reported honestly.
        assert_eq!(
            inner.outcome.as_ref().unwrap().restore,
            RestoreOutcome::NotRegistered
        );
        drop(inner);
        assert!(flag_released(&state, "app"));
        assert!(state.captures.by_token(&entry.token).is_none());
        let _ = std::fs::remove_dir_all(&root);
    }

    /// 5.2: a hanging agent is killed at the deadline; restore (registered
    /// here by the test) executes and the lock is released.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn hanging_agent_is_killed_and_restored() {
        let (state, root) = fixture("sleep 300");
        spawn_app(&state, "app");
        let entry = state
            .captures
            .begin("app", None, true)
            .await
            .expect("begin");
        state
            .captures
            .register_restore(&entry, &["g".into()])
            .expect("register");
        let store = Arc::new(SnapshotStore::new(state.snapshot_dir.clone()));
        let run = state
            .agents
            .create_run(RunRequest {
                engine: CAPTURE_ENGINE,
                cwd: root.to_str().unwrap(),
                prompt: "hang",
                session_id: Some("app"),
                model: None,
                skills: &[],
                extra_env: BTreeMap::new(),
            })
            .await
            .expect("spawn");
        state.captures.attach_run(&entry, &run.id);
        tokio::spawn(supervise(
            state.captures.clone(),
            entry.clone(),
            store,
            run.clone(),
            Duration::from_millis(400),
            Duration::from_millis(200),
        ));

        wait_phase(&entry, CapturePhase::Failed).await;
        let inner = entry.inner.lock().unwrap();
        let outcome = inner.outcome.as_ref().unwrap();
        assert!(outcome.reason.as_deref().unwrap().contains("deadline"));
        assert_eq!(outcome.restore, RestoreOutcome::Executed);
        drop(inner);
        assert!(flag_released(&state, "app"));
        assert!(run.progress().exit.is_some(), "run was killed");
        let _ = std::fs::remove_dir_all(&root);
    }

    /// 5.2: a tool-driven finish wins over the supervisor; the run's later
    /// exit does not overwrite the Done outcome.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn tool_finish_wins_over_supervisor() {
        let (state, root) = fixture("sleep 0.3");
        spawn_app(&state, "app");
        let (entry, run) = start_deep_capture(&state, "app", None)
            .await
            .expect("start");
        state
            .captures
            .register_restore(&entry, &["g".into()])
            .expect("register");
        let store = SnapshotStore::new(state.snapshot_dir.clone());
        let outcome =
            super::super::finalize::finalize(&state.captures, &entry, &store, EndKind::Finish)
                .await;
        assert!(outcome.snapshot.is_some());
        assert_eq!(entry.inner.lock().unwrap().phase, CapturePhase::Done);

        // The stub exits afterwards; the supervisor must keep the outcome.
        let _ = run.wait_for_exit(Duration::from_secs(10)).await;
        tokio::time::sleep(Duration::from_millis(200)).await;
        let inner = entry.inner.lock().unwrap();
        assert_eq!(inner.phase, CapturePhase::Done);
        assert_eq!(inner.outcome.as_ref().unwrap().snapshot, outcome.snapshot);
        drop(inner);
        let _ = std::fs::remove_dir_all(&root);
    }

    /// Unknown engine: the capture fails closed (lock released, no run).
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn missing_engine_fails_closed() {
        let (mut state, root) = fixture("true");
        state.agents = Arc::new(AgentManager::new(
            EngineRegistry::default(),
            root.join("agent-runs"),
        ));
        spawn_app(&state, "app");
        let err = start_deep_capture(&state, "app", None)
            .await
            .expect_err("no engine");
        assert!(matches!(err, StartError::Engine(_)));
        assert!(flag_released(&state, "app"));
        let latest = state.captures.latest("app").expect("capture recorded");
        assert_eq!(latest.inner.lock().unwrap().phase, CapturePhase::Failed);
        let _ = std::fs::remove_dir_all(&root);
    }
}
