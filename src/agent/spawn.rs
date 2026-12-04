//! Piped agent-run spawn, append-only stdout log, and run supervision
//! (add-agent-notebook-mvp task 6.2).
//!
//! Spawn discipline (spec "Piped run spawn" / "No PTY artifacts"):
//! - `tokio::process::Command` with piped stdin/stdout/stderr — never a PTY.
//!   A PTY would ONLCR-translate `\n` into `\r\n`, merge stderr into stdout,
//!   and inject width-dependent control sequences (design D3, Option 2).
//! - On unix the child additionally `setsid()`s into a fresh session, so it
//!   provably holds **no controlling terminal** regardless of how the server
//!   itself was started, and terminal signals aimed at the server's tty never
//!   reach engine children.
//! - The prompt is delivered verbatim through the template's channel
//!   (stdin bytes then EOF, or the final argv element); stdin is always
//!   closed afterwards so engines reading to EOF observe completion.
//!
//! Log discipline (spec "Append-only run log" / design D5):
//! - Each run owns `<agent-log-dir>/<runId>.log`. The stdout pump appends
//!   every chunk to that file *before* publishing the new `log_len` on the
//!   progress watch channel (append-then-notify), so any observer reading the
//!   file up to a published `log_len` can never miss bytes, and byte-offset
//!   replay stays exactly-once without server-side framing.
//! - The log outlives watchers and the run itself; a run keeps executing
//!   with zero watchers because supervision never depends on attachment.
//!
//! Exit discipline (spec "Run lifecycle and survival"):
//! - A supervisor task owns the child: it reaps the exit status, drains both
//!   pumps (bounded, so a grandchild squatting on a pipe cannot wedge the
//!   exit report), then publishes `exit` — always after the final `log_len`.
//! - `request_kill()` (HTTP DELETE) SIGKILLs the child and, on unix, its whole
//!   process group (the child is a session leader via setsid), so orphaned
//!   descendants cannot keep the stdout pipe open.

use std::collections::{BTreeMap, HashMap};
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, RwLock};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use bytes::Bytes;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::process::{Child, ChildStderr, ChildStdout, Command};
use tokio::sync::{broadcast, watch, Notify};

use crate::agent::skills::{self, SkillService};
use crate::config::{EngineRegistry, PlanError, PromptVia, SecretError};

/// stderr broadcast capacity. stderr is live-only diagnostics: a watcher
/// that falls behind loses chunks (broadcast `Lagged`), which is acceptable
/// because stdout — the event stream — never loses bytes (log-file replay).
const STDERR_CHANNEL_CAPACITY: usize = 64;

/// Read chunk size for the stdout/stderr pumps.
const PUMP_BUFFER_SIZE: usize = 16 * 1024;

/// Bound on draining the pumps after the child was reaped, before the exit
/// report is published anyway. Normally EOF is immediate; this only matters
/// when an out-of-group descendant keeps a pipe write end open.
const EXIT_DRAIN_TIMEOUT: Duration = Duration::from_secs(2);

/// How long an HTTP DELETE waits for a killed child to be reaped and
/// reported before answering with the last known state.
pub const KILL_GRACE: Duration = Duration::from_secs(5);

/// How a child process ended. Signal death (e.g. our SIGKILL) leaves
/// `code` as `None` on unix and carries the signal number instead.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ExitInfo {
    pub code: Option<i32>,
    pub signal: Option<i32>,
}

/// Watchable run state: authoritative log length plus the exit report.
/// `log_len` only ever advances after the bytes are durably appended to the
/// log file, so watchers treat it as a safe read-up-to watermark.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct RunProgress {
    pub log_len: u64,
    pub exit: Option<ExitInfo>,
}

/// One registered agent run. Cheap to clone as `Arc<Run>`; watchers only
/// need `log_path` + the two channels, never the child handle.
pub struct Run {
    pub id: String,
    pub engine: String,
    pub cwd: PathBuf,
    /// Unix seconds, for API reporting.
    pub created_at: u64,
    /// Append-only stdout log: `<agent-log-dir>/<id>.log`.
    pub log_path: PathBuf,
    progress: watch::Sender<RunProgress>,
    stderr_tx: broadcast::Sender<Bytes>,
    /// DELETE signals termination here; the supervisor selects on it.
    kill: Notify,
}

impl Run {
    /// Current progress snapshot (log length + exit report if finished).
    pub fn progress(&self) -> RunProgress {
        *self.progress.borrow()
    }

    /// Subscribe to progress updates. Subscribe *before* reading the log for
    /// replay so no byte slips between the replay read and the live tail.
    pub fn subscribe_progress(&self) -> watch::Receiver<RunProgress> {
        self.progress.subscribe()
    }

    /// Subscribe to live stderr chunks (not persisted, not replayed).
    pub fn subscribe_stderr(&self) -> broadcast::Receiver<Bytes> {
        self.stderr_tx.subscribe()
    }

    /// Ask the supervisor to SIGKILL the child (idempotent; a permit is
    /// stored even if the supervisor is not selecting yet).
    pub fn request_kill(&self) {
        self.kill.notify_one();
    }

    /// Wait (bounded) until the exit report is published, then return the
    /// final progress. Times out silently — callers inspect `exit`.
    pub async fn wait_for_exit(&self, timeout: Duration) -> RunProgress {
        let mut rx = self.progress.subscribe();
        let _ = tokio::time::timeout(timeout, rx.wait_for(|p| p.exit.is_some())).await;
        let progress = *rx.borrow();
        progress
    }

    /// Publish the new log length (pump-only; append happened first).
    fn advance_log(&self, bytes: u64) {
        if bytes > 0 {
            self.progress.send_modify(|p| p.log_len += bytes);
        }
    }

    /// Publish the exit report exactly once (supervisor-only).
    fn set_exit(&self, exit: ExitInfo) {
        self.progress.send_modify(|p| {
            p.exit.get_or_insert(exit);
        });
    }
}

impl std::fmt::Debug for Run {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Run")
            .field("id", &self.id)
            .field("engine", &self.engine)
            .field("cwd", &self.cwd)
            .field("created_at", &self.created_at)
            .field("log_path", &self.log_path)
            .field("progress", &self.progress())
            .finish()
    }
}

/// Run-creation failures. Message text carries engine/secret/cwd *names*
/// only — never a secret value.
#[derive(Debug)]
pub enum SpawnError {
    /// The requested engine is absent from the registry: reject, spawn
    /// nothing (spec "Unknown engine rejected").
    UnknownEngine(String),
    /// The requested model is not offered by the engine.
    UnknownModel(String),
    /// The template cannot be turned into a spawn plan (missing token value).
    Plan(String),
    /// A skill id did not resolve against a fresh discovery.
    UnknownSkills(Vec<String>),
    /// The template references `${secret:NAME}` and NAME is unset server-side.
    SecretMissing(String),
    /// `cwd` is missing, relative, or not a directory.
    BadCwd(String),
    /// OS-level failure (log dir, exec, ...).
    Io(std::io::Error),
}

impl std::fmt::Display for SpawnError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            SpawnError::UnknownEngine(name) => {
                write!(f, "engine `{name}` is not in the registry")
            }
            SpawnError::UnknownModel(model) => {
                write!(f, "model `{model}` is not offered by this engine")
            }
            SpawnError::Plan(reason) => write!(f, "engine template cannot spawn: {reason}"),
            SpawnError::UnknownSkills(ids) => {
                write!(f, "unknown skill id(s): {}", ids.join(", "))
            }
            SpawnError::SecretMissing(name) => {
                write!(f, "engine environment references unset secret `{name}`")
            }
            SpawnError::BadCwd(cwd) => write!(f, "cwd `{cwd}` is not an existing directory"),
            SpawnError::Io(e) => write!(f, "spawn failed: {e}"),
        }
    }
}

impl std::error::Error for SpawnError {}

/// Client-supplied run parameters (design D4): an engine *name*, never argv.
pub struct RunRequest<'a> {
    pub engine: &'a str,
    pub cwd: &'a str,
    pub prompt: &'a str,
    pub session_id: Option<&'a str>,
    /// Optional model chosen by the client; validated against the template.
    pub model: Option<&'a str>,
    /// Enabled skill ids, resolved by the manager before the prompt is built.
    pub skills: &'a [String],
    /// Per-run env merged over the resolved template env (e.g. capture MCP
    /// wiring). Never exposed through the HTTP create-run body.
    pub extra_env: BTreeMap<String, String>,
}

/// Server-authoritative run registry (the agent sibling of `SessionManager`):
/// holds every live and finished run for this server process. In-memory only —
/// a server restart starts with an empty registry (spec "Run lifecycle"),
/// while the log files under `log_dir` remain on disk until manual cleanup.
pub struct AgentManager {
    /// The live registry. `Arc` so a run start can clone it and keep its
    /// template while the write path swaps in a new generation.
    engines: RwLock<Arc<EngineRegistry>>,
    log_dir: PathBuf,
    /// Skill discovery for this server (workspace root + `$HOME`).
    skills: RwLock<Arc<SkillService>>,
    runs: Mutex<HashMap<String, Arc<Run>>>,
    next_seq: AtomicU64,
}

impl AgentManager {
    pub fn new(engines: EngineRegistry, log_dir: PathBuf) -> Self {
        Self {
            engines: RwLock::new(Arc::new(engines)),
            log_dir,
            skills: RwLock::new(Arc::new(SkillService::default())),
            runs: Mutex::new(HashMap::new()),
            next_seq: AtomicU64::new(0),
        }
    }

    pub fn engines(&self) -> Arc<EngineRegistry> {
        self.engines
            .read()
            .expect("engine registry poisoned")
            .clone()
    }

    /// Pin skill discovery (the server's workspace root).
    pub fn set_skills(&self, skills: SkillService) {
        *self.skills.write().expect("skill service poisoned") = Arc::new(skills);
    }

    /// The skill service this manager resolves run ids against.
    pub fn skills(&self) -> Arc<SkillService> {
        self.skills.read().expect("skill service poisoned").clone()
    }

    /// Replace the live registry (the settings write path). Runs already
    /// started keep the `Arc` they cloned.
    pub fn replace_engines(&self, engines: Arc<EngineRegistry>) {
        *self.engines.write().expect("engine registry poisoned") = engines;
    }

    pub fn log_dir(&self) -> &Path {
        &self.log_dir
    }

    pub fn get(&self, id: &str) -> Option<Arc<Run>> {
        self.runs
            .lock()
            .expect("run registry poisoned")
            .get(id)
            .cloned()
    }

    /// All runs, oldest first.
    pub fn list(&self) -> Vec<Arc<Run>> {
        let mut runs: Vec<Arc<Run>> = self
            .runs
            .lock()
            .expect("run registry poisoned")
            .values()
            .cloned()
            .collect();
        runs.sort_by(|a, b| (a.created_at, &a.id).cmp(&(b.created_at, &b.id)));
        runs
    }

    /// Validate against the template registry, spawn the piped child, issue
    /// the run id, and register log + supervisor. The returned run is already
    /// attachable; output produced before any watcher arrives is buffered by
    /// the OS pipe and lands in the log in order.
    pub async fn create_run(&self, request: RunRequest<'_>) -> Result<Arc<Run>, SpawnError> {
        // Hold the registry generation for this whole function: a concurrent
        // settings save cannot change the template under an in-flight start.
        let registry = self.engines();
        let template = registry
            .get(request.engine)
            .ok_or_else(|| SpawnError::UnknownEngine(request.engine.to_string()))?;

        let cwd = Path::new(request.cwd);
        if !cwd.is_absolute() {
            return Err(SpawnError::BadCwd(request.cwd.to_string()));
        }
        let metadata = tokio::fs::metadata(cwd)
            .await
            .map_err(|_| SpawnError::BadCwd(request.cwd.to_string()))?;
        if !metadata.is_dir() {
            return Err(SpawnError::BadCwd(request.cwd.to_string()));
        }

        // Skill ids resolve against a fresh discovery before anything spawns;
        // an unknown or just-vanished id rejects the run. With no ids the
        // composed prompt passes through byte-identical.
        let resolved_skills = self
            .skills()
            .resolve(request.skills)
            .map_err(|error| SpawnError::UnknownSkills(error.0))?;
        let composed_prompt = skills::prompt_with_skills(&resolved_skills, request.prompt);

        // Model/token resolution and secret expansion happen here, at spawn
        // time, from the server environment; the plan never leaves this path.
        let plan = template
            .build_plan(
                request.session_id,
                &composed_prompt,
                request.model,
                &|name| std::env::var(name).ok(),
            )
            .map_err(|error| match error {
                PlanError::UnknownModel(model) => SpawnError::UnknownModel(model),
                PlanError::Secret(SecretError::Missing(name)) => SpawnError::SecretMissing(name),
                PlanError::Secret(SecretError::Malformed(reference)) => {
                    SpawnError::SecretMissing(reference)
                }
                other => SpawnError::Plan(other.to_string()),
            })?;
        let argv = plan.argv;
        let mut env = plan.env;
        env.extend(
            request
                .extra_env
                .iter()
                .map(|(key, value)| (key.clone(), value.clone())),
        );

        let id = self.next_run_id();
        tokio::fs::create_dir_all(&self.log_dir)
            .await
            .map_err(SpawnError::Io)?;
        let log_path = self.log_dir.join(format!("{id}.log"));
        // Fresh log per run (truncate guards against a theoretical id
        // collision after a restart); the single stdout pump then only ever
        // appends, sequentially, for the rest of the run's life.
        let log_file = tokio::fs::OpenOptions::new()
            .write(true)
            .create(true)
            .truncate(true)
            .open(&log_path)
            .await
            .map_err(SpawnError::Io)?;

        let mut command = Command::new(&argv[0]);
        command
            .args(&argv[1..])
            .current_dir(cwd)
            .envs(env)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            // If this server dies without reaping the registry, the dropped
            // child handle takes the engine child down with it: runs die
            // with the server process (spec "Run lifecycle and survival").
            .kill_on_drop(true);
        detach_from_controlling_terminal(&mut command);

        let mut child = match command.spawn() {
            Ok(child) => child,
            Err(error) => {
                let _ = tokio::fs::remove_file(&log_path).await;
                return Err(SpawnError::Io(error));
            }
        };

        // Prompt delivery. stdin is closed in both channels so engines that
        // read to EOF (e.g. `dsh headless` on stdin) observe completion;
        // prompt bytes go out verbatim — no trailing newline is invented.
        let deliver_via_stdin = template.prompt_via == PromptVia::Stdin;
        let prompt = composed_prompt.into_bytes();
        if let Some(mut stdin) = child.stdin.take() {
            tokio::spawn(async move {
                if deliver_via_stdin {
                    // Best effort: an engine that exits before draining stdin
                    // turns the write into EPIPE, and its exit report — not
                    // this write — is the authoritative outcome.
                    let _ = stdin.write_all(&prompt).await;
                    let _ = stdin.flush().await;
                }
                drop(stdin);
            });
        }

        let run = Arc::new(Run {
            id,
            engine: request.engine.to_string(),
            cwd: cwd.to_path_buf(),
            created_at: now_secs(),
            log_path,
            progress: watch::Sender::new(RunProgress::default()),
            stderr_tx: broadcast::channel(STDERR_CHANNEL_CAPACITY).0,
            kill: Notify::new(),
        });
        // Registered before the supervisor starts so an immediate attach can
        // never race registration; the log file already exists (empty).
        self.runs
            .lock()
            .expect("run registry poisoned")
            .insert(run.id.clone(), run.clone());

        let stdout = child.stdout.take();
        let stderr = child.stderr.take();
        tokio::spawn(supervise(run.clone(), child, stdout, stderr, log_file));
        Ok(run)
    }

    fn next_run_id(&self) -> String {
        let seq = self.next_seq.fetch_add(1, Ordering::Relaxed);
        let millis = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_millis();
        format!("run-{millis:x}-{seq:x}")
    }
}

fn now_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs()
}

/// Own the child for its whole life: reap the exit status (optionally after a
/// kill request), drain both pumps so the final `log_len` precedes `exit`,
/// then publish the exit report to every watcher.
async fn supervise(
    run: Arc<Run>,
    mut child: Child,
    stdout: Option<ChildStdout>,
    stderr: Option<ChildStderr>,
    log_file: tokio::fs::File,
) {
    let out_run = run.clone();
    let stdout_task = tokio::spawn(async move {
        if let Some(stdout) = stdout {
            pump_stdout(out_run, stdout, log_file).await;
        }
    });
    let err_run = run.clone();
    let stderr_task = tokio::spawn(async move {
        if let Some(stderr) = stderr {
            pump_stderr(err_run, stderr).await;
        }
    });

    let status = tokio::select! {
        status = child.wait() => status,
        _ = run.kill.notified() => {
            // Group-kill first: the child is a session leader (setsid), so
            // -pid reaches descendants that would otherwise keep the stdout
            // pipe open and delay EOF. start_kill is the tokio-native
            // fallback (and covers a vanished pid).
            #[cfg(unix)]
            if let Some(pid) = child.id() {
                kill_process_group(pid);
            }
            let _ = child.start_kill();
            child.wait().await
        }
    };

    // Bounded drain: normally instant (pipes hit EOF with the process group
    // gone); the timeout only guards against out-of-group pipe squatters. A
    // pump that outlives the timeout stays detached and may still append —
    // late bytes remain replayable via the log, they just miss the live exit.
    let _ = tokio::time::timeout(EXIT_DRAIN_TIMEOUT, stdout_task).await;
    let _ = tokio::time::timeout(EXIT_DRAIN_TIMEOUT, stderr_task).await;
    run.set_exit(exit_info(&status));
}

fn exit_info(status: &Result<std::process::ExitStatus, std::io::Error>) -> ExitInfo {
    match status {
        Ok(status) => {
            #[cfg(unix)]
            {
                use std::os::unix::process::ExitStatusExt;
                return ExitInfo {
                    code: status.code(),
                    signal: status.signal(),
                };
            }
            #[cfg(not(unix))]
            {
                return ExitInfo {
                    code: status.code(),
                    signal: None,
                };
            }
        }
        // A reap failure still ends the run; report it as an unknown exit
        // rather than leaving watchers waiting forever.
        Err(_) => ExitInfo {
            code: None,
            signal: None,
        },
    }
}

/// Append stdout chunks to the run log verbatim, publishing `log_len` only
/// after the bytes are on disk (append-then-notify, see module docs).
async fn pump_stdout(run: Arc<Run>, mut source: ChildStdout, mut file: tokio::fs::File) {
    let mut buffer = vec![0u8; PUMP_BUFFER_SIZE];
    loop {
        match source.read(&mut buffer).await {
            Ok(0) | Err(_) => break,
            Ok(n) => {
                if file.write_all(&buffer[..n]).await.is_err() {
                    break;
                }
                // tokio::fs writes go through the blocking pool to real
                // write syscalls; flush keeps the file's internal state
                // settled before the watermark moves.
                if file.flush().await.is_err() {
                    break;
                }
                run.advance_log(n as u64);
            }
        }
    }
}

/// Broadcast stderr chunks live. Not persisted: the durable log is the
/// stdout event stream (design D5); stderr is diagnostics.
async fn pump_stderr(run: Arc<Run>, mut source: ChildStderr) {
    let mut buffer = vec![0u8; PUMP_BUFFER_SIZE];
    loop {
        match source.read(&mut buffer).await {
            Ok(0) | Err(_) => break,
            Ok(n) => {
                // Send failure = no receivers; stderr is fire-and-forget.
                let _ = run.stderr_tx.send(Bytes::copy_from_slice(&buffer[..n]));
            }
        }
    }
}

/// Spawn the child into a fresh session so it has **no controlling terminal**
/// (task 6.2 invariant), independent of how the server process was started.
/// (`tokio::process::Command` exposes `pre_exec` as an inherent unix method.)
#[cfg(unix)]
fn detach_from_controlling_terminal(command: &mut Command) {
    unsafe {
        command.pre_exec(|| {
            // setsid(2) is async-signal-safe, so it is fork-safe here. A
            // freshly forked child is never a process-group leader, so the
            // EPERM path is theoretical; surface it anyway instead of
            // silently keeping the server's tty.
            if setsid() < 0 {
                return Err(std::io::Error::last_os_error());
            }
            Ok(())
        });
    }
}

#[cfg(unix)]
extern "C" {
    fn setsid() -> i32;
}

/// SIGKILL the child's whole process group (the child leads it via setsid).
#[cfg(unix)]
fn kill_process_group(pid: u32) {
    extern "C" {
        fn kill(pid: i32, sig: i32) -> i32;
    }
    const SIGKILL: i32 = 9;
    unsafe {
        kill(-(pid as i32), SIGKILL);
    }
}

#[cfg(not(unix))]
fn detach_from_controlling_terminal(_command: &mut Command) {}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::config::EngineRegistry;
    use std::collections::BTreeMap;

    fn registry(engines: serde_json::Value) -> EngineRegistry {
        EngineRegistry::from_config_value(&serde_json::json!({ "engines": engines }))
            .expect("test registry parses")
    }

    async fn temp_dir(tag: &str) -> PathBuf {
        let unique = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir =
            std::env::temp_dir().join(format!("ttyx-agent-{tag}-{}-{unique}", std::process::id()));
        let _ = tokio::fs::remove_dir_all(&dir).await;
        tokio::fs::create_dir_all(&dir).await.unwrap();
        dir
    }

    async fn exited(run: &Run) -> RunProgress {
        let progress = run.wait_for_exit(Duration::from_secs(15)).await;
        assert!(progress.exit.is_some(), "run {} never exited", run.id);
        progress
    }

    fn template(cmd: &str, args: &[&str]) -> crate::config::EngineTemplate {
        crate::config::EngineTemplate {
            cmd: cmd.to_string(),
            args: args.iter().map(|arg| arg.to_string()).collect(),
            env: BTreeMap::new(),
            prompt_via: PromptVia::Stdin,
            resume_flag: vec![],
            models: vec![],
            base_url: None,
        }
    }

    /// Task 5.4: swapping the registry affects new runs only. The run already
    /// in flight keeps the template generation it cloned at spawn time.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn replacing_the_registry_does_not_disturb_a_running_run() {
        let dir = temp_dir("registry-swap").await;
        let mut first = BTreeMap::new();
        first.insert(
            "live".to_string(),
            template("/bin/sh", &["-c", "printf 'OLD'; sleep 1; printf 'Z-END'"]),
        );
        let manager = AgentManager::new(EngineRegistry::from_templates(first), dir.join("logs"));

        let run = manager
            .create_run(RunRequest {
                engine: "live",
                cwd: dir.to_str().unwrap(),
                prompt: "x",
                session_id: None,
                model: None,
                skills: &[],
                extra_env: BTreeMap::new(),
            })
            .await
            .expect("first run spawns");

        let mut second = BTreeMap::new();
        second.insert(
            "live".to_string(),
            template("/bin/sh", &["-c", "printf 'NEW'"]),
        );
        manager.replace_engines(Arc::new(EngineRegistry::from_templates(second)));

        let new_run = manager
            .create_run(RunRequest {
                engine: "live",
                cwd: dir.to_str().unwrap(),
                prompt: "x",
                session_id: None,
                model: None,
                skills: &[],
                extra_env: BTreeMap::new(),
            })
            .await
            .expect("second run spawns with the new template");

        // The in-flight child is never restarted or re-spawned: it runs to
        // completion on its own template and logs both halves.
        exited(&run).await;
        let first_log = tokio::fs::read_to_string(&run.log_path).await.unwrap();
        assert_eq!(first_log, "OLDZ-END");

        exited(&new_run).await;
        let second_log = tokio::fs::read_to_string(&new_run.log_path).await.unwrap();
        assert_eq!(second_log, "NEW");

        let _ = tokio::fs::remove_dir_all(&dir).await;
    }

    /// Task 5.6: `{model}` resolves to the run's model, the offered list is
    /// enforced, and a template without tokens keeps its exact argv.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn spawn_applies_the_requested_model_and_base_url() {
        let dir = temp_dir("model-substitution").await;
        let mut templates = BTreeMap::new();
        let mut engine = template(
            "/bin/sh",
            &["-c", r#"printf '%s|%s' "$0" "$1""#, "{model}", "{baseUrl}"],
        );
        engine.models = vec!["fast".to_string(), "slow".to_string()];
        engine.base_url = Some("https://api.example.test".to_string());
        templates.insert("m".to_string(), engine);
        templates.insert(
            "plain".to_string(),
            template("/bin/sh", &["-c", "printf 'PLAIN'"]),
        );
        let manager =
            AgentManager::new(EngineRegistry::from_templates(templates), dir.join("logs"));

        let run = manager
            .create_run(RunRequest {
                engine: "m",
                cwd: dir.to_str().unwrap(),
                prompt: "x",
                session_id: None,
                model: Some("slow"),
                skills: &[],
                extra_env: BTreeMap::new(),
            })
            .await
            .expect("model run spawns");
        exited(&run).await;
        let log = tokio::fs::read_to_string(&run.log_path).await.unwrap();
        // `/bin/sh -c script model baseUrl` → $0=model, $1=baseUrl.
        assert_eq!(log, "slow|https://api.example.test");

        // No model requested: the first offered model is the default.
        let default_run = manager
            .create_run(RunRequest {
                engine: "m",
                cwd: dir.to_str().unwrap(),
                prompt: "x",
                session_id: None,
                model: None,
                skills: &[],
                extra_env: BTreeMap::new(),
            })
            .await
            .expect("default model run spawns");
        exited(&default_run).await;
        let default_log = tokio::fs::read_to_string(&default_run.log_path)
            .await
            .unwrap();
        assert_eq!(default_log, "fast|https://api.example.test");

        // An engine without tokens is untouched.
        let plain = manager
            .create_run(RunRequest {
                engine: "plain",
                cwd: dir.to_str().unwrap(),
                prompt: "x",
                session_id: None,
                model: None,
                skills: &[],
                extra_env: BTreeMap::new(),
            })
            .await
            .expect("plain run spawns");
        exited(&plain).await;
        assert_eq!(
            tokio::fs::read_to_string(&plain.log_path).await.unwrap(),
            "PLAIN"
        );

        let _ = tokio::fs::remove_dir_all(&dir).await;
    }

    /// Task 6.2 headline: the log equals the produced bytes exactly (long
    /// unwrapped lines, no trailing newline preserved, zero CR), and the
    /// child provably holds no controlling tty (`/proc/self/stat` field 7).
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn spawn_logs_stdout_verbatim_and_child_has_no_controlling_tty() {
        let dir = temp_dir("verbatim").await;
        let long_line = format!(r#"{{"type":"message","text":"{}"}}"#, "y".repeat(300));
        assert!(long_line.len() > 200, "line must exceed any terminal width");
        let script = if cfg!(target_os = "linux") {
            format!(
                "set -- $(cat /proc/self/stat); printf 'tty=%s\\n' \"$7\"; \
                 printf '%s\\n' '{long_line}'; printf 'tail-no-newline'"
            )
        } else {
            format!(
                "python3 -c 'import os; print(\"tty=0\" if not os.isatty(1) else \"tty=1\")'; \
                 printf '%s\\n' '{long_line}'; printf 'tail-no-newline'"
            )
        };
        let manager = AgentManager::new(
            registry(serde_json::json!({
                "probe": { "cmd": "/bin/sh", "args": ["-c", script], "prompt_via": "stdin" }
            })),
            dir.join("logs"),
        );

        let run = manager
            .create_run(RunRequest {
                engine: "probe",
                cwd: "/tmp",
                prompt: "ignored-by-probe",
                session_id: None,
                model: None,
                skills: &[],
                extra_env: BTreeMap::new(),
            })
            .await
            .expect("spawn");

        let progress = exited(&run).await;
        assert_eq!(
            progress.exit,
            Some(ExitInfo {
                code: Some(0),
                signal: None
            })
        );

        let expected = format!("tty=0\n{long_line}\ntail-no-newline");
        let logged = tokio::fs::read(&run.log_path).await.unwrap();
        assert_eq!(logged, expected.as_bytes(), "log must equal produced bytes");
        assert_eq!(progress.log_len, expected.len() as u64);
        assert!(
            !logged.contains(&b'\r'),
            "PTY-style CR translation must not appear"
        );
        // The log is a durable per-run file under the manager's log dir.
        assert_eq!(
            run.log_path,
            manager.log_dir().join(format!("{}.log", run.id))
        );
        assert!(run.log_path.exists());

        let _ = tokio::fs::remove_dir_all(&dir).await;
    }

    /// Prompt bytes arrive verbatim on stdin (then EOF), and template env —
    /// including a `${secret:...}` reference resolved from the server
    /// environment — is injected into the child.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn prompt_flows_via_stdin_with_injected_env_and_secret_ref() {
        let dir = temp_dir("stdin-env").await;
        // Unique name: process-global env mutation must not collide with
        // parallel tests.
        std::env::set_var("TTYX_SPAWN_TEST_SECRET_62", "resolved-62");
        let manager = AgentManager::new(
            registry(serde_json::json!({
                "echo-env": {
                    "cmd": "/bin/sh",
                    "args": ["-c", "printf 'ENV=%s\\n' \"$PROBE_ENV\"; printf 'SEC=%s\\n' \"$PROBE_SECRET\"; cat"],
                    "env": {
                        "PROBE_ENV": "literal-62",
                        "PROBE_SECRET": "${secret:TTYX_SPAWN_TEST_SECRET_62}"
                    },
                    "prompt_via": "stdin"
                }
            })),
            dir.join("logs"),
        );

        let run = manager
            .create_run(RunRequest {
                engine: "echo-env",
                cwd: "/tmp",
                // Verbatim: the trailing newline is part of the prompt data,
                // not something the server adds.
                prompt: "hello via stdin\n",
                session_id: None,
                model: None,
                skills: &[],
                extra_env: BTreeMap::new(),
            })
            .await
            .expect("spawn");

        let progress = exited(&run).await;
        assert_eq!(progress.exit.map(|e| e.code), Some(Some(0)));
        let logged = tokio::fs::read(&run.log_path).await.unwrap();
        assert_eq!(
            logged,
            b"ENV=literal-62\nSEC=resolved-62\nhello via stdin\n"
        );

        std::env::remove_var("TTYX_SPAWN_TEST_SECRET_62");
        let _ = tokio::fs::remove_dir_all(&dir).await;
    }

    /// The resume flag lands in argv only when a session id is present, with
    /// `{sessionId}` substituted; the argv-last channel appends the prompt
    /// after the resume flag.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn resume_flag_and_argv_last_prompt_land_in_child_argv() {
        let dir = temp_dir("argv").await;
        let manager = AgentManager::new(
            registry(serde_json::json!({
                "argv-probe": {
                    "cmd": "/bin/sh",
                    "args": ["-c", "for a in \"$@\"; do printf 'ARG=%s\\n' \"$a\"; done", "probe0"],
                    "prompt_via": "argv-last",
                    "resume_flag": ["--session-id", "{sessionId}"]
                }
            })),
            dir.join("logs"),
        );

        let resumed = manager
            .create_run(RunRequest {
                engine: "argv-probe",
                cwd: "/tmp",
                prompt: "do it",
                session_id: Some("sess-9"),
                model: None,
                skills: &[],
                extra_env: BTreeMap::new(),
            })
            .await
            .expect("spawn");
        exited(&resumed).await;
        let logged = tokio::fs::read(&resumed.log_path).await.unwrap();
        assert_eq!(
            logged, b"ARG=--session-id\nARG=sess-9\nARG=do it\n",
            "resume flag + prompt must follow the template args"
        );

        let fresh = manager
            .create_run(RunRequest {
                engine: "argv-probe",
                cwd: "/tmp",
                prompt: "do it",
                session_id: None,
                model: None,
                skills: &[],
                extra_env: BTreeMap::new(),
            })
            .await
            .expect("spawn");
        exited(&fresh).await;
        let logged = tokio::fs::read(&fresh.log_path).await.unwrap();
        assert_eq!(logged, b"ARG=do it\n", "no session id, no resume flag");
        assert_ne!(resumed.id, fresh.id, "run ids must be unique");

        let _ = tokio::fs::remove_dir_all(&dir).await;
    }

    /// Spec "Log outlives disconnection": a run created with zero watchers
    /// runs to completion anyway, and its log holds every produced byte.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn run_with_zero_watchers_completes_and_log_persists() {
        let dir = temp_dir("watchers").await;
        let manager = AgentManager::new(
            registry(serde_json::json!({
                "slow-echo": {
                    "cmd": "/bin/sh",
                    "args": ["-c", "printf 'part1\\n'; sleep 0.3; printf 'part2\\n'"]
                }
            })),
            dir.join("logs"),
        );

        let run = manager
            .create_run(RunRequest {
                engine: "slow-echo",
                cwd: "/tmp",
                prompt: "",
                session_id: None,
                model: None,
                skills: &[],
                extra_env: BTreeMap::new(),
            })
            .await
            .expect("spawn");

        // Registered immediately and discoverable through the registry.
        assert!(Arc::ptr_eq(
            &manager.get(&run.id).expect("registered"),
            &run
        ));
        assert_eq!(manager.list().len(), 1);
        assert!(run.progress().exit.is_none(), "still running (sleeps 0.3s)");

        let progress = exited(&run).await;
        assert_eq!(progress.log_len, 12, "part1\npart2\n == 12 bytes");
        let logged = tokio::fs::read(&run.log_path).await.unwrap();
        assert_eq!(logged, b"part1\npart2\n");

        let _ = tokio::fs::remove_dir_all(&dir).await;
    }

    /// request_kill terminates the child and publishes an exit report; the
    /// log stays as-is (empty here) and remains readable afterwards.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn kill_terminates_child_and_reports_exit() {
        let dir = temp_dir("kill").await;
        let manager = AgentManager::new(
            registry(serde_json::json!({
                "sleeper": { "cmd": "/bin/sh", "args": ["-c", "exec sleep 30"] }
            })),
            dir.join("logs"),
        );

        let run = manager
            .create_run(RunRequest {
                engine: "sleeper",
                cwd: "/tmp",
                prompt: "",
                session_id: None,
                model: None,
                skills: &[],
                extra_env: BTreeMap::new(),
            })
            .await
            .expect("spawn");
        assert!(run.progress().exit.is_none());

        run.request_kill();
        let progress = run.wait_for_exit(KILL_GRACE).await;
        let exit = progress.exit.expect("exit reported after kill");
        #[cfg(unix)]
        {
            // SIGKILL: no exit code, signal 9.
            assert_eq!(exit.code, None);
            assert_eq!(exit.signal, Some(9));
        }
        #[cfg(not(unix))]
        let _ = exit;

        // The log survived the kill and holds whatever was produced (nothing).
        assert_eq!(progress.log_len, 0);
        let logged = tokio::fs::read(&run.log_path).await.unwrap();
        assert!(logged.is_empty());
        // Still listed after exit: runs stay inspectable until cleanup.
        assert_eq!(manager.list().len(), 1);

        let _ = tokio::fs::remove_dir_all(&dir).await;
    }

    /// Spec "Unknown engine rejected": every failure path rejects *before*
    /// issuing a run — nothing spawns, nothing registers, no log appears.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn rejected_requests_spawn_nothing() {
        let dir = temp_dir("reject").await;
        let logs = dir.join("logs");
        let manager = AgentManager::new(
            registry(serde_json::json!({
                "needs-secret": {
                    "cmd": "/bin/sh",
                    "env": { "K": "${secret:TTYX_SPAWN_TEST_ABSENT_62}" }
                }
            })),
            logs.clone(),
        );

        // A plain fn, not a closure: RunRequest borrows its arguments, and
        // closures cannot infer the higher-ranked lifetime.
        fn request<'a>(engine: &'a str, cwd: &'a str) -> RunRequest<'a> {
            RunRequest {
                engine,
                cwd,
                prompt: "x",
                session_id: None,
                model: None,
                skills: &[],
                extra_env: BTreeMap::new(),
            }
        }

        match manager.create_run(request("ghost", "/tmp")).await {
            Err(SpawnError::UnknownEngine(name)) => assert_eq!(name, "ghost"),
            other => panic!("expected UnknownEngine, got {other:?}"),
        }
        match manager
            .create_run(request("needs-secret", "/nonexistent-ttyx-dir"))
            .await
        {
            Err(SpawnError::BadCwd(_)) => {}
            other => panic!("expected BadCwd, got {other:?}"),
        }
        match manager
            .create_run(request("needs-secret", "relative/dir"))
            .await
        {
            Err(SpawnError::BadCwd(_)) => {}
            other => panic!("expected BadCwd, got {other:?}"),
        }
        match manager.create_run(request("needs-secret", "/tmp")).await {
            Err(SpawnError::SecretMissing(name)) => {
                assert_eq!(name, "TTYX_SPAWN_TEST_ABSENT_62")
            }
            other => panic!("expected SecretMissing, got {other:?}"),
        }

        assert!(manager.list().is_empty(), "no run may be registered");
        // The log dir may exist but must hold no per-run log files.
        let created = std::fs::read_dir(&logs)
            .map(|entries| entries.count())
            .unwrap_or(0);
        assert_eq!(created, 0, "no log file may be created");

        let _ = tokio::fs::remove_dir_all(&dir).await;
    }

    /// extra_env reaches the child and overrides the template env; an empty
    /// map leaves the resolved template env byte-identical.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn extra_env_merges_over_the_template_env() {
        let dir = temp_dir("extra-env").await;
        let mut templates = BTreeMap::new();
        let mut engine = template(
            "/bin/sh",
            &["-c", r#"printf '%s|%s' "$GREETING" "$TTYX_CAPTURE_TOKEN""#],
        );
        engine
            .env
            .insert("GREETING".to_string(), "template".to_string());
        templates.insert("e".to_string(), engine);
        let manager =
            AgentManager::new(EngineRegistry::from_templates(templates), dir.join("logs"));

        let mut extra = BTreeMap::new();
        extra.insert("GREETING".to_string(), "run".to_string());
        extra.insert("TTYX_CAPTURE_TOKEN".to_string(), "tok-123".to_string());
        let run = manager
            .create_run(RunRequest {
                engine: "e",
                cwd: dir.to_str().unwrap(),
                prompt: "x",
                session_id: None,
                model: None,
                skills: &[],
                extra_env: extra,
            })
            .await
            .expect("run spawns");
        exited(&run).await;
        let log = tokio::fs::read_to_string(&run.log_path).await.unwrap();
        assert_eq!(log, "run|tok-123");

        let plain = manager
            .create_run(RunRequest {
                engine: "e",
                cwd: dir.to_str().unwrap(),
                prompt: "x",
                session_id: None,
                model: None,
                skills: &[],
                extra_env: BTreeMap::new(),
            })
            .await
            .expect("run spawns");
        exited(&plain).await;
        let log = tokio::fs::read_to_string(&plain.log_path).await.unwrap();
        assert_eq!(log, "template|");

        let _ = tokio::fs::remove_dir_all(&dir).await;
    }
}
