mod gallery;
mod host_opt_in;
mod logs;
mod loopback;
pub(crate) mod pipe;
mod process;
pub(crate) mod resources;
pub(crate) mod routes;
mod scan;
#[cfg(test)]
mod tests;
mod user_settings;

use crate::Config;
use logs::{LogLine, Logs};
use process::{Groups, Process};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{
    ffi::OsString,
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
    time::Duration,
};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::{TcpListener, TcpStream},
    sync::{mpsc, oneshot, watch},
    time::{timeout, Instant},
};

const ERROR_LIMIT: usize = 512;
const MAX_RESTARTS: u32 = 5;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum ServerState {
    NotConfigured,
    Starting,
    Running,
    /// Stopped on request; the supervisor stays alive and waits for a start.
    Stopped,
    Failed,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Status {
    pub configured: bool,
    pub state: ServerState,
    pub pid: Option<u32>,
    pub base_url: Option<String>,
    pub relay_address: Option<String>,
    /// The loopback address of the node extension-host pipe, present only
    /// with the browser extension host's opt-in and a running server.
    pub pipe_address: Option<String>,
    pub restarts: u32,
    pub last_error: Option<String>,
    pub extensions_dir: PathBuf,
    /// The directory the runtime's own built-in extensions live in, when a
    /// launcher is configured; the resource route serves that root too.
    pub builtin_extensions_dir: Option<PathBuf>,
    pub vsix_dir: Option<PathBuf>,
    pub install_results: Vec<InstallResult>,
    /// The opt-in for ttyx's own browser extension host, as configured.
    pub browser_extension_host: bool,
    /// The extension registry the launcher's gallery routes read.
    pub gallery_url: String,
}

#[derive(Debug, Clone, Serialize)]
pub(crate) struct InstallResult {
    pub file: String,
    pub ok: bool,
    pub error: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub(crate) struct Extension {
    pub id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub version: Option<String>,
}

/// The facade archive the launcher built, as it reports it on stdout.
#[derive(Debug, Deserialize)]
struct FacadePackage {
    id: String,
    version: String,
    path: PathBuf,
}

/// Name recorded for the facade when the launcher never reported an archive.
const FACADE_FILE: &str = "ttyx-language-facade.vsix";

fn facade_package(output: &[u8]) -> Result<FacadePackage, String> {
    String::from_utf8_lossy(output)
        .lines()
        .rev()
        .find_map(|line| serde_json::from_str::<FacadePackage>(line.trim()).ok())
        .ok_or_else(|| "the launcher reported no facade package".to_string())
}

fn bounded(text: impl AsRef<str>) -> String {
    text.as_ref()
        .chars()
        .filter(|c| !c.is_control())
        .take(ERROR_LIMIT)
        .collect()
}

#[derive(Clone, Copy)]
struct Limits {
    readiness: Duration,
    cli: Duration,
}
impl Default for Limits {
    fn default() -> Self {
        Self {
            readiness: Duration::from_secs(30),
            cli: Duration::from_secs(60),
        }
    }
}

/// The runtime dependency that carries the server bundles and the built-in
/// extensions.
const WORKER_PACKAGE: &str = "node_modules/@rustty/vscode-server-worker";

/// The platform-specific published worker package directory name.
fn platform_worker_package() -> String {
    let os = match std::env::consts::OS {
        "macos" => "darwin",
        "windows" => "win32",
        other => other,
    };
    let arch = match std::env::consts::ARCH {
        "x86_64" => "x64",
        "aarch64" => "arm64",
        other => other,
    };
    format!("vscode-server-worker-{os}-{arch}")
}

/// The worker package under a VS Code package root: staged artifacts normalize
/// the runtime to the canonical name, while a workspace may hold a
/// platform-specific published worker package instead.
pub(crate) fn worker_package(root: &Path) -> PathBuf {
    let canonical = root.join(WORKER_PACKAGE);
    if canonical.is_dir() {
        return canonical;
    }
    let platform = root
        .join("node_modules")
        .join("@rustty")
        .join(platform_worker_package());
    if platform.is_dir() {
        platform
    } else {
        canonical
    }
}

/// The root marker the operator-installed extensions are addressed by, in a
/// resource path and in the scan's extension locations.
pub(crate) const GLOBAL_ROOT: &str = "$GLOBAL";

/// The root marker the runtime's own built-in extensions are addressed by, in
/// a resource path and in the scan's extension locations.
pub(crate) const BUILTIN_ROOT: &str = "$BUILTIN";

/// Directory of the built-in extensions the runtime ships. The launcher names
/// no package root, so the root is the directory the launcher sits in.
pub(crate) fn builtin_extensions_dir(config: &Config) -> Option<PathBuf> {
    let launcher = config.vscode_launcher().ok().flatten()?;
    Some(worker_package(process::working_directory(&launcher)).join("extensions"))
}

enum Request {
    Restart(oneshot::Sender<Result<Status, String>>),
    Sync(oneshot::Sender<Result<Vec<InstallResult>, String>>),
    Inventory(oneshot::Sender<Result<Vec<Extension>, String>>),
    Start(oneshot::Sender<Result<Status, String>>),
    Stop(oneshot::Sender<Result<Status, String>>),
    /// The opt-in changed: a running server is restarted so the pipe listener
    /// is passed, or withheld, by the new value.
    ApplyHostOptIn(oneshot::Sender<Result<Status, String>>),
    Install {
        id: String,
        version: Option<String>,
        reply: oneshot::Sender<Result<Value, gallery::Failure>>,
    },
    Uninstall {
        id: String,
        reply: oneshot::Sender<Result<Value, gallery::Failure>>,
    },
}

pub(crate) struct Manager {
    requests: Option<mpsc::Sender<Request>>,
    status: watch::Receiver<Status>,
    status_tx: watch::Sender<Status>,
    /// The opt-in as it stands now: the stored choice, else the flag.
    host_opt_in: Arc<AtomicBool>,
    shutdown: watch::Sender<bool>,
    done: watch::Receiver<bool>,
    groups: Arc<Mutex<Groups>>,
    logs: Logs,
}

impl Manager {
    pub fn new(config: &Config) -> Self {
        Self::with_limits(config, Limits::default())
    }

    fn with_limits(config: &Config, limits: Limits) -> Self {
        let configured = config.vscode_server.is_some();
        let host_opt_in = Arc::new(AtomicBool::new(
            host_opt_in::read(config).unwrap_or(config.browser_extension_host),
        ));
        let (status_tx, status) = watch::channel(Status {
            configured,
            state: if configured {
                ServerState::Starting
            } else {
                ServerState::NotConfigured
            },
            pid: None,
            base_url: None,
            relay_address: None,
            pipe_address: None,
            restarts: 0,
            last_error: None,
            extensions_dir: absolute(config.vscode_extensions_dir()),
            builtin_extensions_dir: builtin_extensions_dir(config),
            vsix_dir: Some(absolute(config.vscode_vsix_dir())),
            install_results: Vec::new(),
            browser_extension_host: host_opt_in.load(Ordering::Relaxed),
            gallery_url: config.vscode_gallery_url.clone(),
        });
        let (shutdown, mut shutdown_rx) = watch::channel(false);
        let (done_tx, done) = watch::channel(!configured);
        let groups = Arc::new(Mutex::new(Groups::default()));
        let logs = Logs::default();
        let requests = if configured {
            tracing::info!("vscode supervisor starting");
            let (tx, rx) = mpsc::channel(16);
            let mut supervisor = Supervisor {
                config: config.clone(),
                launcher: None,
                node: config.vscode_node(),
                data: absolute(config.vscode_user_data_dir()),
                status: status_tx.clone(),
                requests: rx,
                groups: groups.clone(),
                logs: logs.clone(),
                stopped: false,
                server: None,
                cli: None,
                limits,
                port: 0,
                relay_port: 0,
                pipe_port: 0,
                host_opt_in: host_opt_in.clone(),
            };
            tokio::spawn(async move {
                tokio::select! {
                    _ = async { while !*shutdown_rx.borrow_and_update() { if shutdown_rx.changed().await.is_err() { break; } } } => {},
                    _ = supervisor.run() => {},
                }
                supervisor.cleanup().await;
                supervisor.update(|status| {
                    status.pid = None;
                    status.base_url = None;
                    status.state = ServerState::Failed;
                    if status.last_error.is_none() {
                        status.last_error = Some("VS Code supervisor stopped".into());
                    }
                });
                tracing::info!("vscode supervisor stopped");
                done_tx.send_replace(true);
            });
            Some(tx)
        } else {
            tracing::debug!("vscode supervisor not configured");
            None
        };
        Self {
            requests,
            status,
            status_tx,
            host_opt_in,
            shutdown,
            done,
            groups,
            logs,
        }
    }

    pub fn status(&self) -> Status {
        self.status.borrow().clone()
    }

    /// A manager frozen on one status, with no supervisor and no children: the
    /// seam route tests use to drive a backend state.
    #[cfg(test)]
    pub(crate) fn stub(status: Status) -> Self {
        let host_opt_in = Arc::new(AtomicBool::new(status.browser_extension_host));
        let (status_tx, status) = watch::channel(status);
        let (shutdown, _) = watch::channel(false);
        let (_, done) = watch::channel(true);
        Self {
            requests: None,
            status,
            status_tx,
            host_opt_in,
            shutdown,
            done,
            groups: Arc::new(Mutex::new(Groups::default())),
            logs: Logs::default(),
        }
    }

    pub fn stop_now(&self) {
        self.groups.lock().unwrap().close();
        self.shutdown.send_replace(true);
    }

    pub async fn stop(&self) {
        self.stop_now();
        let mut done = self.done.clone();
        while !*done.borrow_and_update() {
            if done.changed().await.is_err() {
                break;
            }
        }
    }

    async fn request<T>(
        &self,
        make: impl FnOnce(oneshot::Sender<Result<T, String>>) -> Request,
    ) -> Result<T, String> {
        let tx = self.requests.as_ref().ok_or("vscode_not_configured")?;
        let (reply, rx) = oneshot::channel();
        tx.send(make(reply))
            .await
            .map_err(|_| "VS Code supervisor stopped")?;
        rx.await.map_err(|_| "VS Code supervisor stopped")?
    }

    pub async fn restart(&self) -> Result<Status, String> {
        self.request(Request::Restart).await
    }
    pub async fn sync(&self) -> Result<Vec<InstallResult>, String> {
        self.request(Request::Sync).await
    }
    pub async fn inventory(&self) -> Result<Vec<Extension>, String> {
        self.request(Request::Inventory).await
    }
    /// Start the server when it is stopped; a running server is left alone.
    pub async fn start(&self) -> Result<Status, String> {
        self.request(Request::Start).await
    }
    /// Stop the server and park the supervisor: no crash recovery runs until a
    /// start or restart request arrives.
    pub async fn stop_server(&self) -> Result<Status, String> {
        self.request(Request::Stop).await
    }
    /// Turn ttyx's browser extension host on or off. The status reports the new
    /// value at once, and a running server is restarted so the pipe listener
    /// follows it; a server that is not configured answers the new status.
    pub async fn set_browser_extension_host(&self, enabled: bool) -> Result<Status, String> {
        self.host_opt_in.store(enabled, Ordering::Relaxed);
        self.status_tx
            .send_modify(|status| status.browser_extension_host = enabled);
        if self.requests.is_none() {
            return Ok(self.status());
        }
        self.request(Request::ApplyHostOptIn).await
    }
    /// Install an extension, and the dependencies it declares, by identifier.
    pub async fn install(
        &self,
        id: String,
        version: Option<String>,
    ) -> Result<Value, gallery::Failure> {
        self.gallery_request(|reply| Request::Install { id, version, reply })
            .await
    }
    /// Remove an installed extension by identifier, keeping its stored data.
    pub async fn uninstall(&self, id: String) -> Result<Value, gallery::Failure> {
        self.gallery_request(|reply| Request::Uninstall { id, reply })
            .await
    }
    /// A mutation travels the supervisor's channel, so it cannot race a
    /// re-sync or a restart, and its refusal keeps the launcher's own shape.
    async fn gallery_request<T>(
        &self,
        make: impl FnOnce(oneshot::Sender<Result<T, gallery::Failure>>) -> Request,
    ) -> Result<T, gallery::Failure> {
        let tx = self
            .requests
            .as_ref()
            .ok_or_else(gallery::Failure::not_configured)?;
        let (reply, rx) = oneshot::channel();
        tx.send(make(reply))
            .await
            .map_err(|_| gallery::Failure::operation("VS Code supervisor stopped"))?;
        rx.await
            .map_err(|_| gallery::Failure::operation("VS Code supervisor stopped"))?
    }
    /// Retained output and lifecycle lines newer than `after`.
    pub fn logs(&self, after: u64) -> Vec<LogLine> {
        self.logs.since(after)
    }
}

impl Drop for Manager {
    fn drop(&mut self) {
        self.stop_now();
    }
}

pub(crate) struct LifecycleGuard(pub Arc<Manager>);
impl Drop for LifecycleGuard {
    fn drop(&mut self) {
        self.0.stop_now();
    }
}

fn absolute(path: PathBuf) -> PathBuf {
    if path.is_absolute() {
        path
    } else {
        std::env::current_dir()
            .unwrap_or_else(|_| PathBuf::from("."))
            .join(path)
    }
}

struct Supervisor {
    config: Config,
    launcher: Option<PathBuf>,
    node: PathBuf,
    data: PathBuf,
    status: watch::Sender<Status>,
    requests: mpsc::Receiver<Request>,
    groups: Arc<Mutex<Groups>>,
    logs: Logs,
    /// Set by a stop request; the supervisor then neither recovers nor starts
    /// the server until a start or restart request clears it.
    stopped: bool,
    server: Option<Process>,
    cli: Option<Process>,
    limits: Limits,
    port: u16,
    relay_port: u16,
    pipe_port: u16,
    /// The browser extension host's opt-in, read at every start.
    host_opt_in: Arc<AtomicBool>,
}

impl Supervisor {
    fn log(&self, text: impl AsRef<str>) {
        self.logs.push("supervisor", text.as_ref());
    }

    fn update(&self, f: impl FnOnce(&mut Status)) {
        let before = self.status.borrow().clone();
        self.status.send_modify(f);
        let after = self.status.borrow();
        if before.state != after.state
            || before.pid != after.pid
            || before.base_url != after.base_url
            || before.relay_address != after.relay_address
            || before.restarts != after.restarts
        {
            tracing::info!(
                state = ?after.state,
                pid = ?after.pid,
                base_url = ?after.base_url,
                relay_address = ?after.relay_address,
                restarts = after.restarts,
                "vscode supervisor state changed"
            );
        }
        if before.last_error != after.last_error {
            match &after.last_error {
                Some(error) => {
                    eprintln!("vscode supervisor error: {error}");
                    tracing::warn!(error = %error, state = ?after.state, "vscode supervisor error")
                }
                None => tracing::info!(state = ?after.state, "vscode supervisor error cleared"),
            }
        }
    }
    fn failed(&self, error: &str) {
        self.log(format!("failed: {error}"));
        self.update(|s| {
            s.state = ServerState::Failed;
            s.pid = None;
            s.base_url = None;
            s.relay_address = None;
            s.pipe_address = None;
            s.last_error = Some(bounded(error));
        });
    }

    async fn prepare(&mut self) -> Result<(), String> {
        self.launcher = self.config.vscode_launcher()?;
        if self.node.components().count() > 1 {
            self.node = absolute(self.node.clone());
        }
        let launcher = self
            .launcher
            .clone()
            .ok_or("VS Code launcher is unavailable")?;
        let package = process::working_directory(&launcher);
        let configured = self.config.vscode_server.as_ref().unwrap();
        if configured.is_dir() {
            let worker = worker_package(package);
            let resources = [
                ("package.json".to_string(), package.join("package.json")),
                ("product.json".to_string(), package.join("product.json")),
                (
                    format!("{WORKER_PACKAGE}/out/server-main.js"),
                    worker.join("out").join("server-main.js"),
                ),
            ];
            for (resource, path) in resources {
                if !path.is_file() {
                    return Err(format!(
                        "VS Code package is missing required resource: {resource}"
                    ));
                }
            }
        }
        let extensions = self.status.borrow().extensions_dir.clone();
        for dir in [&self.data, &extensions] {
            tokio::fs::create_dir_all(dir)
                .await
                .map_err(|e| format!("cannot create VS Code data directory: {e}"))?;
        }
        Ok(())
    }

    fn directory_args(&self) -> Vec<OsString> {
        vec![
            "--user-data-dir".into(),
            self.data.clone().into(),
            "--extensions-dir".into(),
            self.status.borrow().extensions_dir.clone().into(),
        ]
    }

    async fn start(&mut self) -> Result<(), String> {
        self.update(|s| {
            s.state = ServerState::Starting;
            s.pid = None;
            s.base_url = None;
            s.relay_address = None;
            s.pipe_address = None;
        });
        self.port = if self.config.vscode_server_port != 0 {
            self.config.vscode_server_port
        } else {
            let listener = TcpListener::bind(("127.0.0.1", 0))
                .await
                .map_err(|e| format!("cannot reserve VS Code loopback port: {e}"))?;
            listener.local_addr().map_err(|e| e.to_string())?.port()
        };
        self.relay_port = if self.config.vscode_lsp_port != 0 {
            self.config.vscode_lsp_port
        } else {
            let listener = TcpListener::bind(("127.0.0.1", 0))
                .await
                .map_err(|e| format!("cannot reserve VS Code relay port: {e}"))?;
            listener.local_addr().map_err(|e| e.to_string())?.port()
        };
        let opt_in = self.host_opt_in.load(Ordering::Relaxed);
        self.pipe_port = if opt_in {
            let listener = TcpListener::bind(("127.0.0.1", 0))
                .await
                .map_err(|e| format!("cannot reserve VS Code pipe port: {e}"))?;
            listener.local_addr().map_err(|e| e.to_string())?.port()
        } else {
            0
        };
        let mut args = vec![
            "--bind-addr".into(),
            format!("127.0.0.1:{}", self.port).into(),
        ];
        args.extend(self.directory_args());
        args.extend([
            "--gallery-url".into(),
            self.config.vscode_gallery_url.clone().into(),
        ]);
        args.extend([
            "--lsp-bind-addr".into(),
            format!("127.0.0.1:{}", self.relay_port).into(),
        ]);
        if opt_in {
            args.extend([
                "--pipe-bind-addr".into(),
                format!("127.0.0.1:{}", self.pipe_port).into(),
            ]);
        }
        args.extend([
            "--disable-telemetry".into(),
            "--disable-update-check".into(),
        ]);
        let launcher = self
            .launcher
            .as_ref()
            .ok_or("VS Code launcher is unavailable")?;
        tracing::info!(
            node = %self.node.display(),
            launcher = %launcher.display(),
            bind_addr = %format!("127.0.0.1:{}", self.port),
            relay_addr = %format!("127.0.0.1:{}", self.relay_port),
            "spawning vscode server"
        );
        self.log(format!(
            "spawning vscode server on 127.0.0.1:{} (relay 127.0.0.1:{})",
            self.port, self.relay_port
        ));
        self.server = Some(Process::spawn(
            &self.node,
            launcher,
            &args,
            &self.groups,
            &self.logs,
        )?);
        let deadline = Instant::now() + self.limits.readiness;
        loop {
            let process = self.server.as_mut().unwrap();
            if let Some(exit) = process.child.try_wait().map_err(|e| e.to_string())? {
                self.stop_server().await;
                return Err(format!("VS Code exited before readiness: {exit}"));
            }
            if Instant::now() >= deadline {
                self.stop_server().await;
                return Err("VS Code readiness timed out".into());
            }
            if timeout(
                deadline
                    .saturating_duration_since(Instant::now())
                    .min(Duration::from_millis(500)),
                healthy(self.port),
            )
            .await
            .unwrap_or(false)
            {
                let pid = self.server.as_ref().unwrap().child.id();
                self.log(format!("server ready (pid {pid:?})"));
                self.update(|s| {
                    s.state = ServerState::Running;
                    s.pid = pid;
                    s.base_url = Some(format!("http://127.0.0.1:{}", self.port));
                    s.relay_address = Some(format!("127.0.0.1:{}", self.relay_port));
                    s.pipe_address = opt_in.then(|| format!("127.0.0.1:{}", self.pipe_port));
                });
                return Ok(());
            }
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
    }

    async fn stop_server(&mut self) {
        if let Some(process) = self.server.as_mut() {
            process.cleanup().await;
        }
        if self.server.take().is_some() {
            self.log("server process stopped");
        }
        self.update(|s| {
            s.pid = None;
            s.base_url = None;
            s.relay_address = None;
            s.pipe_address = None;
        });
    }

    async fn cleanup(&mut self) {
        if let Some(process) = self.cli.as_mut() {
            process.cleanup().await;
        }
        self.cli.take();
        self.stop_server().await;
    }

    async fn cli(&mut self, operation: Vec<OsString>) -> Result<Vec<u8>, String> {
        let mut args = operation;
        args.extend(self.directory_args());
        let launcher = self
            .launcher
            .as_ref()
            .ok_or("VS Code launcher is unavailable")?;
        self.cli = Some(Process::spawn(
            &self.node,
            launcher,
            &args,
            &self.groups,
            &self.logs,
        )?);
        let exit = timeout(self.limits.cli, self.cli.as_mut().unwrap().child.wait()).await;
        let output = self.cli.as_mut().unwrap().cleanup().await;
        self.cli.take();
        match exit {
            Ok(Ok(status)) if status.success() => Ok(output),
            Ok(Ok(status)) => Err(format!("VS Code extension CLI exited: {status}")),
            Ok(Err(e)) => Err(format!("cannot wait for VS Code extension CLI: {e}")),
            Err(_) => Err("VS Code extension CLI timed out".into()),
        }
    }

    /// Install the facade the launcher built, unless the inventory already
    /// reports the built version. A failure is recorded, never propagated:
    /// neither startup nor the user's archives depend on it.
    async fn install_facade(&mut self) -> Option<InstallResult> {
        let built = match self
            .cli(vec!["--write-facade".into()])
            .await
            .and_then(|output| facade_package(&output))
        {
            Ok(built) => built,
            Err(error) => {
                return Some(InstallResult {
                    file: FACADE_FILE.into(),
                    ok: false,
                    error: Some(bounded(error)),
                })
            }
        };
        let installed = self
            .cli(vec!["--list-extensions".into(), "--show-versions".into()])
            .await
            .map(|output| inventory(&output))
            .unwrap_or_default();
        if installed
            .iter()
            .any(|e| e.id == built.id && e.version.as_deref() == Some(built.version.as_str()))
        {
            return None;
        }
        let result = self
            .cli(vec![
                "--install-extension".into(),
                built.path.clone().into(),
                "--force".into(),
            ])
            .await;
        Some(InstallResult {
            file: bounded(
                built
                    .path
                    .file_name()
                    .map(|name| name.to_string_lossy().into_owned())
                    .unwrap_or_else(|| FACADE_FILE.into()),
            ),
            ok: result.is_ok(),
            error: result.err().map(bounded),
        })
    }

    async fn install(&mut self) -> Result<Vec<InstallResult>, String> {
        let dir = self.status.borrow().vsix_dir.clone();
        let files = discover(dir.as_deref()).await?;
        let mut results = Vec::new();
        self.update(|s| s.install_results.clear());
        if let Some(result) = self.install_facade().await {
            results.push(result);
            self.update(|s| s.install_results = results.clone());
        }
        for file in files {
            let result = self
                .cli(vec![
                    "--install-extension".into(),
                    file.clone().into(),
                    "--force".into(),
                ])
                .await;
            results.push(InstallResult {
                file: bounded(file.file_name().unwrap().to_string_lossy()),
                ok: result.is_ok(),
                error: result.err().map(bounded),
            });
            self.update(|s| s.install_results = results.clone());
        }
        tracing::info!(
            installed = results.iter().filter(|result| result.ok).count(),
            failed = results.iter().filter(|result| !result.ok).count(),
            "vscode extension install finished"
        );
        Ok(results)
    }

    async fn initialize(&mut self) -> Result<(), String> {
        self.prepare().await?;
        self.install().await?;
        self.start().await
    }

    async fn recover(&mut self) {
        self.stop_server().await;
        while self.status.borrow().restarts < MAX_RESTARTS {
            let attempt = self.status.borrow().restarts;
            tracing::warn!(
                attempt = attempt + 1,
                max = MAX_RESTARTS,
                "recovering vscode server"
            );
            self.log(format!(
                "recovering server (attempt {} of {MAX_RESTARTS})",
                attempt + 1
            ));
            self.update(|s| {
                s.state = ServerState::Starting;
                s.restarts += 1;
            });
            tokio::time::sleep(Duration::from_millis(250 * (1u64 << attempt))).await;
            match self.start().await {
                Ok(()) => return,
                Err(error) => {
                    self.stop_server().await;
                    self.update(|s| s.last_error = Some(bounded(error)));
                }
            }
        }
        self.update(|s| s.state = ServerState::Failed);
    }

    async fn run(&mut self) {
        if let Err(error) = self.initialize().await {
            self.stop_server().await;
            self.failed(&error);
        }
        loop {
            let request = tokio::select! {
                request = self.requests.recv() => request,
                exit = async {
                    match self.server.as_mut() {
                        Some(server) => server.child.wait().await,
                        None => std::future::pending().await,
                    }
                } => {
                    let error = match exit { Ok(status) => format!("VS Code server exited unexpectedly: {status}"), Err(e) => format!("VS Code child wait failed: {e}") };
                    self.log(&error);
                    if self.stopped {
                        self.stop_server().await;
                        self.update(|s| {
                            s.state = ServerState::Stopped;
                            s.last_error = None;
                        });
                        continue;
                    }
                    self.update(|s| {
                        s.state = ServerState::Starting;
                        s.pid = None;
                        s.base_url = None;
                        s.last_error = Some(bounded(error));
                    });
                    self.recover().await;
                    continue;
                }
            };
            let Some(request) = request else {
                return;
            };
            match request {
                Request::Restart(reply) => {
                    tracing::info!("vscode restart requested");
                    self.log("restart requested");
                    self.stopped = false;
                    self.stop_server().await;
                    self.update(|s| {
                        s.restarts = 0;
                        s.last_error = None;
                        s.state = ServerState::Starting;
                    });
                    let result = async {
                        self.prepare().await?;
                        self.start().await
                    }
                    .await;
                    if let Err(error) = &result {
                        self.stop_server().await;
                        self.failed(error);
                    }
                    let _ = reply.send(
                        result
                            .map(|_| self.status.borrow().clone())
                            .map_err(bounded),
                    );
                }
                Request::Sync(reply) => {
                    tracing::info!("vscode extension sync requested");
                    self.log("extension sync requested");
                    self.stop_server().await;
                    if !self.stopped {
                        self.update(|s| {
                            s.restarts = 0;
                            s.last_error = None;
                            s.state = ServerState::Starting;
                        });
                    }
                    let result = async {
                        self.prepare().await?;
                        self.install().await
                    }
                    .await;
                    // A server stopped on request stays stopped: the archives
                    // are installed for the next start.
                    if !self.stopped {
                        match self.start().await {
                            Ok(()) => {}
                            Err(error) => {
                                self.stop_server().await;
                                self.failed(&error);
                            }
                        }
                    }
                    if let Err(error) = &result {
                        self.update(|s| s.last_error = Some(bounded(error)));
                    }
                    let _ = reply.send(result.map_err(bounded));
                }
                Request::Inventory(reply) => {
                    tracing::debug!("vscode inventory requested");
                    let result = self
                        .cli(vec!["--list-extensions".into(), "--show-versions".into()])
                        .await
                        .map(|out| inventory(&out));
                    let _ = reply.send(result.map_err(bounded));
                }
                Request::Start(reply) => {
                    tracing::info!("vscode start requested");
                    self.log("start requested");
                    if self.server.is_some() {
                        let _ = reply.send(Ok(self.status.borrow().clone()));
                        continue;
                    }
                    self.stopped = false;
                    self.update(|s| {
                        s.restarts = 0;
                        s.last_error = None;
                        s.state = ServerState::Starting;
                    });
                    let result = async {
                        self.prepare().await?;
                        self.start().await
                    }
                    .await;
                    if let Err(error) = &result {
                        self.stop_server().await;
                        self.failed(error);
                    }
                    let _ = reply.send(
                        result
                            .map(|_| self.status.borrow().clone())
                            .map_err(bounded),
                    );
                }
                Request::Install { id, version, reply } => {
                    tracing::info!(extension = %id, "vscode extension install requested");
                    self.log(format!("extension install requested: {id}"));
                    // The borrow ends with this statement, before the await.
                    let base_url = gallery::running_base_url(&self.status.borrow());
                    let result = match base_url {
                        Ok(base_url) => gallery::install(&base_url, &id, version.as_deref()).await,
                        Err(failure) => Err(failure),
                    };
                    if let Err(failure) = &result {
                        self.log(format!("extension install failed: {}", failure.message));
                    }
                    let _ = reply.send(result);
                }
                Request::Uninstall { id, reply } => {
                    tracing::info!(extension = %id, "vscode extension uninstall requested");
                    self.log(format!("extension uninstall requested: {id}"));
                    let base_url = gallery::running_base_url(&self.status.borrow());
                    let result = match base_url {
                        Ok(base_url) => gallery::uninstall(&base_url, &id).await,
                        Err(failure) => Err(failure),
                    };
                    if let Err(failure) = &result {
                        self.log(format!("extension uninstall failed: {}", failure.message));
                    }
                    let _ = reply.send(result);
                }
                Request::Stop(reply) => {
                    tracing::info!("vscode stop requested");
                    self.log("stop requested");
                    self.stopped = true;
                    self.stop_server().await;
                    self.update(|s| {
                        s.state = ServerState::Stopped;
                        s.restarts = 0;
                        s.last_error = None;
                    });
                    let _ = reply.send(Ok(self.status.borrow().clone()));
                }
                Request::ApplyHostOptIn(reply) => {
                    let enabled = self.host_opt_in.load(Ordering::Relaxed);
                    tracing::info!(enabled, "browser extension host opt-in changed");
                    self.log(format!(
                        "browser extension host {}",
                        if enabled { "enabled" } else { "disabled" }
                    ));
                    self.update(|s| s.browser_extension_host = enabled);
                    // The pipe listener is a launch argument, so only a server
                    // that is up has to be restarted; one stopped on request
                    // stays stopped and takes the new opt-in when it starts.
                    let result = if self.server.is_some() {
                        self.stop_server().await;
                        self.update(|s| {
                            s.restarts = 0;
                            s.last_error = None;
                            s.state = ServerState::Starting;
                        });
                        async {
                            self.prepare().await?;
                            self.start().await
                        }
                        .await
                    } else {
                        Ok(())
                    };
                    if let Err(error) = &result {
                        self.stop_server().await;
                        self.failed(error);
                    }
                    let _ = reply.send(
                        result
                            .map(|_| self.status.borrow().clone())
                            .map_err(bounded),
                    );
                }
            }
        }
    }
}

async fn healthy(port: u16) -> bool {
    let Ok(mut socket) = TcpStream::connect(("127.0.0.1", port)).await else {
        return false;
    };
    if socket
        .write_all(b"GET /healthz HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n")
        .await
        .is_err()
    {
        return false;
    }
    let mut bytes = Vec::new();
    let mut byte = [0];
    while bytes.len() < 128 {
        match socket.read(&mut byte).await {
            Ok(1) => bytes.push(byte[0]),
            _ => return false,
        }
        if byte[0] == b'\n' {
            break;
        }
    }
    let text = String::from_utf8_lossy(&bytes);
    let mut fields = text.split_ascii_whitespace();
    matches!(fields.next(), Some("HTTP/1.0" | "HTTP/1.1"))
        && fields
            .next()
            .and_then(|s| s.parse::<u16>().ok())
            .is_some_and(|code| (200..300).contains(&code))
}

async fn discover(dir: Option<&Path>) -> Result<Vec<PathBuf>, String> {
    let Some(dir) = dir else {
        return Ok(Vec::new());
    };
    let mut entries = match tokio::fs::read_dir(dir).await {
        Ok(entries) => entries,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(e) => return Err(format!("cannot read VSIX directory: {e}")),
    };
    let mut files = Vec::new();
    while let Some(entry) = entries
        .next_entry()
        .await
        .map_err(|e| format!("cannot read VSIX directory entry: {e}"))?
    {
        if entry
            .file_type()
            .await
            .map_err(|e| format!("cannot inspect VSIX entry: {e}"))?
            .is_file()
            && entry
                .path()
                .extension()
                .is_some_and(|suffix| suffix.eq_ignore_ascii_case("vsix"))
        {
            files.push(entry.path());
        }
    }
    files.sort_by(|a, b| a.file_name().cmp(&b.file_name()));
    Ok(files)
}

fn inventory(bytes: &[u8]) -> Vec<Extension> {
    let regex = regex::Regex::new(r"^([A-Za-z0-9][A-Za-z0-9_-]*\.[A-Za-z0-9][A-Za-z0-9_-]*)(?:@([0-9]+\.[0-9]+\.[0-9]+(?:[-+][A-Za-z0-9.-]+)?))?$").unwrap();
    String::from_utf8_lossy(bytes)
        .lines()
        .filter_map(|line| {
            let matched = regex.captures(line.trim_end_matches('\r'))?;
            Some(Extension {
                id: matched[1].into(),
                version: matched.get(2).map(|m| m.as_str().into()),
            })
        })
        .collect()
}
