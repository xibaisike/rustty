mod agent;
mod api;
mod config;
mod editor;
mod encode;
mod file_service;
mod git_service;
mod history;
mod line_buf;
mod lsp;
mod matcher;
mod osc133;
mod osc7;
mod processes;
mod projects;
mod pty;
mod session;
mod shell;
mod snapshot;
mod term;
mod term_state;
mod theme_service;
mod vscode;
mod ws;

use std::net::SocketAddr;
use std::sync::Arc;

use axum::http::{HeaderValue, Request};
use axum::{
    extract::{ws::WebSocketUpgrade, ConnectInfo, Query, State},
    http::{HeaderMap, StatusCode},
    middleware::{self, Next},
    response::{Html, IntoResponse, Response},
    routing::{delete, get, post},
    Router,
};
use serde::Deserialize;
use tower_http::cors::{AllowHeaders, AllowMethods, AllowOrigin, CorsLayer};
use tracing::{info, warn};
use tracing_subscriber::layer::SubscriberExt;
use tracing_subscriber::util::SubscriberInitExt;
use tracing_subscriber::EnvFilter;

use agent::AgentManager;
pub use config::{Config, DEFAULT_GALLERY_URL};
pub use file_service::{FileError, FileService, WatchRegistry};
use projects::ProjectRegistry;
use session::SessionManager;
pub use theme_service::ThemeCatalog;

#[derive(Clone)]
pub struct AppState {
    pub(crate) config: Arc<Config>,
    pub(crate) sessions: Arc<SessionManager>,
    pub(crate) hostname: String,
    /// The registered workspace roots: the default project (the
    /// configured file root) and every project a client registered.
    pub(crate) projects: Option<Arc<ProjectRegistry>>,
    /// Built-in appearance catalog; `None` when the catalog directory is
    /// missing or invalid — the appearance routes stay mounted and answer
    /// 503 `theme_catalog_unavailable` (design D6).
    pub(crate) theme_catalog: Option<Arc<ThemeCatalog>>,
    /// Root directory for session HTML snapshots (resolved from Config).
    pub(crate) snapshot_dir: std::path::PathBuf,
    /// Agent-run registry (engines templates + live/finished runs).
    pub(crate) agents: Arc<AgentManager>,
    /// Language-server preset registry (`--lsp-config`); an empty registry is
    /// still mounted, so the LSP routes answer an empty catalog and reject
    /// every spawn (design Migration Plan).
    pub(crate) lsp: Arc<lsp::LspRegistry>,
    pub(crate) vscode: Arc<vscode::Manager>,
    /// Shared file watchers for the watch SSE endpoint, keyed by canonical
    /// watch root so concurrent connections to the same path reuse one
    /// native watcher.
    pub(crate) watch_registry: Arc<WatchRegistry>,
    /// Agent-driven deep-capture registry (token-scoped MCP access).
    pub(crate) captures: Arc<snapshot::capture::state::CaptureManager>,
}

impl axum::extract::FromRef<AppState> for Arc<SessionManager> {
    fn from_ref(state: &AppState) -> Self {
        state.sessions.clone()
    }
}

impl axum::extract::FromRef<AppState> for Arc<Config> {
    fn from_ref(state: &AppState) -> Self {
        state.config.clone()
    }
}

impl axum::extract::FromRef<AppState> for Arc<AgentManager> {
    fn from_ref(state: &AppState) -> Self {
        state.agents.clone()
    }
}

impl axum::extract::FromRef<AppState> for Arc<lsp::LspRegistry> {
    fn from_ref(state: &AppState) -> Self {
        state.lsp.clone()
    }
}

impl axum::extract::FromRef<AppState> for Arc<vscode::Manager> {
    fn from_ref(state: &AppState) -> Self {
        state.vscode.clone()
    }
}

#[cfg(test)]
async fn build_app(cfg: Config) -> anyhow::Result<Router> {
    let vscode = Arc::new(vscode::Manager::new(&cfg));
    build_app_with_manager(cfg, vscode).await
}

async fn build_app_with_manager(
    cfg: Config,
    vscode: Arc<vscode::Manager>,
) -> anyhow::Result<Router> {
    let hostname = hostname::get()
        .map(|h| h.to_string_lossy().into_owned())
        .unwrap_or_else(|_| "localhost".to_string());

    // The project registry holds the workspace roots: the configured file
    // root is the default project, and a client may register more whose path
    // resolves inside the permitted parent.
    let projects = match cfg.file_root.as_deref() {
        Some(root) => Some(Arc::new(
            ProjectRegistry::new(
                root,
                cfg.projects_parent
                    .as_deref()
                    .unwrap_or_else(|| std::path::Path::new("/")),
                cfg.file_text_limit,
                cfg.file_upload_limit,
            )
            .await?,
        )),
        None => None,
    };
    // The PTY spawns in `-w`'s directory, or in the server's own working
    // directory when unset. Seed session cwd from the same value either way
    // so metadata (and the initial Git enrichment) reflects the real spawn.
    let spawn_cwd = cfg.cwd.clone().or_else(|| {
        std::env::current_dir()
            .ok()
            .map(|p| p.to_string_lossy().into_owned())
    });
    let sessions = SessionManager::new(cfg.scrollback_lines, spawn_cwd, projects.clone());
    // Agent-run channel: the engines registry comes from the optional
    // `--engines-config` document (absent = empty registry, endpoints stay
    // mounted and reject every engine name — design Migration Plan).
    let engines = cfg.load_engines().await?;
    let agents = Arc::new(AgentManager::new(engines, cfg.agent_log_dir()));
    // LSP preset registry: same fail-fast discipline as the engines document.
    let lsp = cfg.load_lsp().await?;
    // Skill discovery is rooted at the file service's workspace (absent when
    // the file API is disabled, which leaves only the user roots).
    let skill_home = cfg
        .agent_home
        .clone()
        .or_else(|| std::env::var_os("HOME").map(std::path::PathBuf::from));
    agents.set_skills(agent::SkillService::with_bases(
        cfg.file_root.clone(),
        skill_home,
    ));
    let config = Arc::new(cfg);
    // Appearance catalog: loaded and validated once at startup from the
    // `--themes-dir` resolution chain. A missing or invalid catalog logs a
    // warning and registers as absent — matching how a missing `--file-root`
    // leaves the workspace routes unmounted, the rest of the app keeps
    // working (design D6/D7).
    let theme_catalog = match config.themes_dir() {
        Some(dir) => match theme_service::ThemeCatalog::load(&dir).await {
            Ok(catalog) => {
                info!("Theme catalog registered from {}", dir.display());
                Some(Arc::new(catalog))
            }
            Err(error) => {
                warn!("Theme catalog at {} unavailable: {error}", dir.display());
                None
            }
        },
        None => {
            warn!("Theme catalog directory could not be resolved");
            None
        }
    };
    let state = AppState {
        snapshot_dir: config.snapshot_dir(),
        config: config.clone(),
        captures: Arc::new(snapshot::capture::state::CaptureManager::new(
            sessions.clone(),
        )),
        sessions,
        hostname,
        projects,
        theme_catalog,
        agents,
        lsp: Arc::new(lsp),
        vscode,
        watch_registry: Arc::new(WatchRegistry::new()),
    };

    let desktop = config.desktop;
    let router = app_router(config, state);
    // The desktop shell's webview loads the UI from the bundled asset origin
    // (`tauri://localhost`), so its HTTP calls are cross-origin. Allow exactly
    // those origins; a browser tab served by the same server keeps the
    // same-origin path with no CORS headers.
    Ok(if desktop {
        router.layer(desktop_cors())
    } else {
        router
    })
}

/// CORS for the desktop webview's asset origin — the only cross-origin client.
/// WebSocket upgrades are not CORS-gated; `EventSource` and preflighted JSON
/// requests are covered by this layer.
fn desktop_cors() -> CorsLayer {
    CorsLayer::new()
        .allow_origin(AllowOrigin::list([
            HeaderValue::from_static("tauri://localhost"),
            HeaderValue::from_static("http://tauri.localhost"),
            HeaderValue::from_static("https://tauri.localhost"),
        ]))
        .allow_methods(AllowMethods::any())
        .allow_headers(AllowHeaders::any())
}

/// Route table shared by `build_app` and tests that construct their own
/// `AppState` (e.g. to drive a session's PTY directly).
fn app_router(config: Arc<Config>, state: AppState) -> Router {
    let base = config.base_path.trim_end_matches('/').to_string();
    let mut app = Router::new()
        .nest(
            &format!("{}/api/vscode", base),
            vscode::routes::router().layer(middleware::from_fn_with_state(
                config.clone(),
                auth_middleware,
            )),
        )
        .route(
            &format!("{}/ws", base),
            get(ws_handler).layer(middleware::from_fn_with_state(
                config.clone(),
                auth_middleware,
            )),
        )
        .route(
            &format!("{}/token", base),
            get(token_handler).layer(middleware::from_fn_with_state(
                config.clone(),
                auth_middleware,
            )),
        )
        .route(
            &format!("{}/ws/agent", base),
            get(agent_ws_handler).layer(middleware::from_fn_with_state(
                config.clone(),
                auth_middleware,
            )),
        )
        .route(
            &format!("{}/api/sessions", base),
            get(api::list_sessions).layer(middleware::from_fn_with_state(
                config.clone(),
                auth_middleware,
            )),
        )
        .route(
            &format!("{}/api/sessions", base),
            post(api::create_session).layer(middleware::from_fn_with_state(
                config.clone(),
                auth_middleware,
            )),
        )
        .route(
            &format!("{}/api/sessions/processes", base),
            get(api::list_session_processes).layer(middleware::from_fn_with_state(
                config.clone(),
                auth_middleware,
            )),
        )
        .route(
            &format!("{}/api/agent/skills", base),
            get(agent::routes::list_skills).layer(middleware::from_fn_with_state(
                config.clone(),
                auth_middleware,
            )),
        )
        .route(
            &format!("{}/api/agent/engines", base),
            get(agent::routes::list_engines)
                .put(agent::routes::replace_engines)
                .layer(middleware::from_fn_with_state(
                    config.clone(),
                    auth_middleware,
                )),
        )
        .route(
            &format!("{}/api/agent/runs", base),
            get(agent::routes::list_runs)
                .post(agent::routes::create_run)
                .layer(middleware::from_fn_with_state(
                    config.clone(),
                    auth_middleware,
                )),
        )
        .route(
            &format!("{}/api/agent/runs/:id", base),
            get(agent::routes::get_run)
                .delete(agent::routes::delete_run)
                .layer(middleware::from_fn_with_state(
                    config.clone(),
                    auth_middleware,
                )),
        )
        .route(
            &format!("{}/api/lsp/servers", base),
            get(lsp::routes::list_servers).layer(middleware::from_fn_with_state(
                config.clone(),
                auth_middleware,
            )),
        )
        .route(
            &format!("{}/ws/lsp", base),
            get(lsp_ws_handler).layer(middleware::from_fn_with_state(
                config.clone(),
                auth_middleware,
            )),
        )
        .route(
            &format!("{}/api/sessions/:name", base),
            delete(api::delete_session).layer(middleware::from_fn_with_state(
                config.clone(),
                auth_middleware,
            )),
        )
        // Capture-agent MCP endpoint: authorized by its per-capture Bearer
        // token, not the shared credential middleware (design D5).
        .route(
            &format!("{}/api/capture/mcp", base),
            post(snapshot::capture::mcp::post_handler)
                .get(snapshot::capture::mcp::method_not_allowed),
        )
        .route(
            &format!("{}/api/sessions/:name/snapshots", base),
            get(snapshot::api::list_snapshots)
                .post(snapshot::api::create_snapshot)
                .layer(middleware::from_fn_with_state(
                    config.clone(),
                    auth_middleware,
                )),
        )
        .route(
            &format!("{}/api/sessions/:name/snapshots/:snap", base),
            get(snapshot::api::get_snapshot)
                .patch(snapshot::api::rename_snapshot)
                .delete(snapshot::api::delete_snapshot)
                .layer(middleware::from_fn_with_state(
                    config.clone(),
                    auth_middleware,
                )),
        )
        // Appearance catalog discovery + asset routes. Mounted
        // unconditionally so a missing catalog answers 503
        // `theme_catalog_unavailable` rather than 404 (design D6).
        .route(
            &format!("{}/api/appearance/themes", base),
            get(theme_service::themes_handler).layer(middleware::from_fn_with_state(
                config.clone(),
                auth_middleware,
            )),
        )
        .route(
            &format!("{}/api/appearance/icon-themes", base),
            get(theme_service::icon_themes_handler).layer(middleware::from_fn_with_state(
                config.clone(),
                auth_middleware,
            )),
        )
        .route(
            &format!("{}/api/appearance/icons/:theme/:glyph", base),
            get(theme_service::icon_asset_handler).layer(middleware::from_fn_with_state(
                config.clone(),
                auth_middleware,
            )),
        )
        .route(&format!("{}/", base), get(index_handler))
        .route(&format!("{}/*path", base), get(static_handler));

    // The node extension-host pipe. Mounted whether or not the opt-in is on,
    // so a toggle in Settings can turn the host on without a restart; the
    // route answers 404 while the opt-in is off. The extension resources
    // themselves are served under the API namespace either way.
    app = app.route(
        &format!("{}/ws/ext-host", base),
        get(ext_host_ws_handler)
            .layer(middleware::from_fn_with_state(
                state.clone(),
                ext_host_opt_in_gate,
            ))
            .layer(middleware::from_fn_with_state(
                config.clone(),
                auth_middleware,
            )),
    );

    if state.projects.is_some() {
        app = app
            .route(
                &format!("{}/api/projects", base),
                get(projects::list_handler)
                    .post(projects::register_handler)
                    .layer(middleware::from_fn_with_state(
                        config.clone(),
                        auth_middleware,
                    )),
            )
            .route(
                &format!("{}/api/projects/:id", base),
                delete(projects::remove_handler).layer(middleware::from_fn_with_state(
                    config.clone(),
                    auth_middleware,
                )),
            )
            .nest(
                &format!("{}/api/git", base),
                git_service::router().layer(middleware::from_fn_with_state(
                    config.clone(),
                    auth_middleware,
                )),
            )
            .route(
                &format!("{}/api/files/tree", base),
                get(file_service::tree_handler).layer(middleware::from_fn_with_state(
                    config.clone(),
                    auth_middleware,
                )),
            )
            .route(
                &format!("{}/api/files/navigation", base),
                get(file_service::navigation_handler).layer(middleware::from_fn_with_state(
                    config.clone(),
                    auth_middleware,
                )),
            )
            .route(
                &format!("{}/api/files/root", base),
                get(file_service::root_handler).layer(middleware::from_fn_with_state(
                    config.clone(),
                    auth_middleware,
                )),
            )
            .route(
                &format!("{}/api/files/search", base),
                get(file_service::search_handler).layer(middleware::from_fn_with_state(
                    config.clone(),
                    auth_middleware,
                )),
            )
            // Content search + verified replace live inside the same
            // conditional, authenticated router; the same-origin mutation
            // check in `auth_middleware` covers the replace POST.
            .route(
                &format!("{}/api/files/content/search", base),
                get(file_service::content_search_handler).layer(middleware::from_fn_with_state(
                    config.clone(),
                    auth_middleware,
                )),
            )
            .route(
                &format!("{}/api/files/content/replace", base),
                post(file_service::content_replace_handler).layer(middleware::from_fn_with_state(
                    config.clone(),
                    auth_middleware,
                )),
            )
            .route(
                &format!("{}/api/files/text", base),
                get(file_service::text_get_handler)
                    .put(file_service::text_put_handler)
                    .delete(file_service::delete_handler)
                    .layer(middleware::from_fn_with_state(
                        config.clone(),
                        auth_middleware,
                    )),
            )
            .route(
                &format!("{}/api/files/upload", base),
                post(file_service::upload_handler).layer(middleware::from_fn_with_state(
                    config.clone(),
                    auth_middleware,
                )),
            )
            .route(
                &format!("{}/api/files/mkdir", base),
                post(file_service::mkdir_handler).layer(middleware::from_fn_with_state(
                    config.clone(),
                    auth_middleware,
                )),
            )
            .route(
                &format!("{}/api/files/rename", base),
                post(file_service::rename_handler).layer(middleware::from_fn_with_state(
                    config.clone(),
                    auth_middleware,
                )),
            )
            .route(
                &format!("{}/api/files/download", base),
                get(file_service::download_handler).layer(middleware::from_fn_with_state(
                    config.clone(),
                    auth_middleware,
                )),
            )
            .route(
                &format!("{}/api/files/watch", base),
                get(file_service::watch_handler).layer(middleware::from_fn_with_state(
                    config.clone(),
                    auth_middleware,
                )),
            );
    }

    app.with_state(state)
}

/// A running server's handle. The listener is already bound when this is
/// returned, so a caller learns about a taken port immediately instead of
/// probing the socket later.
pub struct Server {
    port: u16,
    task: Option<tokio::task::JoinHandle<anyhow::Result<()>>>,
    vscode: vscode::LifecycleGuard,
}

impl Server {
    /// The actual bound port — meaningful when the config asked for `0`.
    pub fn port(&self) -> u16 {
        self.port
    }

    /// Wait for the serve task to finish (the `ttyd` binary's only path).
    pub async fn wait(mut self) -> anyhow::Result<()> {
        let result = self
            .task
            .as_mut()
            .unwrap()
            .await
            .map_err(|error| anyhow::anyhow!(error));
        self.vscode.0.stop().await;
        result?
    }
}

impl Drop for Server {
    fn drop(&mut self) {
        if let Some(task) = &self.task {
            task.abort();
        }
    }
}

/// The parts of a `--log` value: the tracing filter and the log file.
struct LogSpec<'a> {
    /// The tracing filter directive — a level name or a full `EnvFilter`
    /// directive.
    filter: &'a str,
    /// The log file, when the value names one.
    file: Option<&'a str>,
}

/// Whether the value starts with a Windows drive letter (`C:\logs\ttyx.log`).
/// A drive letter's colon is a path character, so such a value is a file
/// path — never a `level:file` pair.
fn has_drive_letter(value: &str) -> bool {
    let mut chars = value.chars();
    matches!(chars.next(), Some(letter) if letter.is_ascii_alphabetic())
        && matches!(chars.next(), Some(':'))
        && chars.next().is_some()
}

/// Split a `--log` value into its filter and its log file.
///
/// Accepted forms:
/// - `level:file` — an explicit level and file, e.g. `info:/var/log/ttyx.log`
/// - `file` — a path, implying the `info` level
/// - `level` — a level with no file
fn parse_log_option(log: &str) -> LogSpec<'_> {
    // A Windows drive letter is a path character, not a separator:
    // `C:\logs\ttyx.log` is the file, not the level `C` with the file
    // `\logs\ttyx.log`.
    if has_drive_letter(log) {
        return LogSpec {
            filter: "info",
            file: Some(log),
        };
    }
    if let Some((filter, file)) = log.split_once(':') {
        return LogSpec {
            filter,
            file: Some(file),
        };
    }
    if log.contains('/') || log.contains('\\') || log.ends_with(".log") {
        return LogSpec {
            filter: "info",
            file: Some(log),
        };
    }
    LogSpec {
        filter: log,
        file: None,
    }
}

/// The log file named by a `--log` value, when it names one.
fn log_file_path(log_option: Option<&str>) -> Option<&str> {
    parse_log_option(log_option?).file
}

fn init_tracing(debug: u8, log_option: Option<&str>) {
    // Parse --log option which can be:
    // - "level:file" (old format)
    // - "file" or "/path/to/file" (new format, implies info level)
    // - "level" (just a level, no file)
    let (filter_str, log_file) = match log_option {
        Some(log) => {
            let spec = parse_log_option(log);
            (spec.filter, spec.file)
        }
        None => {
            // Fall back to --debug
            let level = match debug {
                0 => "error",
                1 => "warn",
                2 => "info",
                _ => "debug",
            };
            (level, None)
        }
    };

    let filter = EnvFilter::try_new(filter_str).unwrap_or_else(|_| EnvFilter::new("info"));

    if let Some(file_path) = log_file {
        // Write to both stdout and file
        let file = std::fs::OpenOptions::new()
            .create(true)
            .append(true)
            .open(file_path);

        match file {
            Ok(file) => {
                let (non_blocking, guard) = tracing_appender::non_blocking(file);
                let fmt_layer = tracing_subscriber::fmt::layer();
                let file_layer = tracing_subscriber::fmt::layer()
                    .with_writer(non_blocking)
                    .with_ansi(false);

                // Leak the guard so it lives for the process lifetime
                std::mem::forget(guard);

                tracing_subscriber::registry()
                    .with(filter)
                    .with(fmt_layer)
                    .with(file_layer)
                    .try_init()
                    .ok();
            }
            Err(err) => {
                // Fall back to stdout only if file cannot be opened
                eprintln!("Warning: could not open log file {file_path}: {err}");
                tracing_subscriber::fmt()
                    .with_env_filter(filter)
                    .try_init()
                    .ok();
            }
        }
    } else {
        tracing_subscriber::fmt()
            .with_env_filter(filter)
            .try_init()
            .ok();
    }
}

/// Build the app, bind, and serve in a background task: the desktop shell owns
/// the lifecycle and stops it by dropping the runtime, the CLI awaits `wait`.
pub async fn start_server(mut cfg: Config) -> anyhow::Result<Server> {
    cfg.apply_runtime_defaults();
    init_tracing(cfg.debug, cfg.log.as_deref());
    let log_file = log_file_path(cfg.log.as_deref()).map(str::to_owned);

    // If --log specifies a file path, prune its parent directory from
    // file-watch events so that log writes do not flood the watcher.
    if let Some(ref log) = cfg.log {
        if let Some(file_path) = log_file_path(Some(log)) {
            if let Some(relative_dir) = relative_watch_log_dir(cfg.file_root.as_deref(), file_path)
            {
                crate::file_service::add_pruned_dir_name(relative_dir);
            }
        }
    }

    // --ignore-pattern names a file of prune patterns (one per line). A
    // named-but-unreadable file fails fast so a typo never silently loses
    // the ignore list; the default `$HOME/.rustty_ignore` is optional and
    // skipped when absent.
    let ignore_path = cfg.ignore_pattern();
    let ignore_explicit = cfg.ignore_pattern.is_some();
    match std::fs::read_to_string(&ignore_path) {
        Ok(text) => {
            for line in text.lines() {
                let pattern = line.trim();
                if !pattern.is_empty() && !pattern.starts_with('#') {
                    crate::file_service::add_pruned_dir_name(pattern.to_string());
                }
            }
        }
        Err(err) if !ignore_explicit && err.kind() == std::io::ErrorKind::NotFound => {}
        Err(err) => {
            return Err(anyhow::anyhow!(
                "cannot read ignore pattern file {}: {err}",
                ignore_path.display()
            ));
        }
    }

    let interface = cfg
        .interface
        .clone()
        .unwrap_or_else(|| "0.0.0.0".to_string());
    let port = cfg.port;
    let vscode = Arc::new(vscode::Manager::new(&cfg));
    let lifecycle = vscode::LifecycleGuard(vscode.clone());
    let app = build_app_with_manager(cfg, vscode.clone()).await?;
    let listener = tokio::net::TcpListener::bind((interface.as_str(), port)).await?;
    let port = listener.local_addr()?.port();
    info!("Listening on {}", listener.local_addr()?);
    if let Some(file_path) = log_file {
        info!("Log path: {}", file_path);
    }

    let serve_lifecycle = vscode::LifecycleGuard(vscode);
    let task = tokio::spawn(async move {
        let lifecycle = serve_lifecycle;
        let result = axum::serve(
            listener,
            app.into_make_service_with_connect_info::<SocketAddr>(),
        )
        .await;
        lifecycle.0.stop().await;
        result?;
        Ok(())
    });

    Ok(Server {
        port,
        task: Some(task),
        vscode: lifecycle,
    })
}

pub async fn run_server(cfg: Config) -> anyhow::Result<()> {
    let server = start_server(cfg).await?;
    let vscode = server.vscode.0.clone();
    tokio::select! {
        result = server.wait() => result,
        result = shutdown_signal() => {
            vscode.stop().await;
            result
        }
    }
}

async fn shutdown_signal() -> anyhow::Result<()> {
    #[cfg(unix)]
    {
        let mut terminate =
            tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate())?;
        tokio::select! {
            result = tokio::signal::ctrl_c() => result?,
            _ = terminate.recv() => {}
        }
    }
    #[cfg(not(unix))]
    tokio::signal::ctrl_c().await?;
    Ok(())
}

#[derive(Deserialize)]
struct WsQuery {
    pid: Option<String>,
}

async fn ws_handler(
    upgrade: WebSocketUpgrade,
    State(state): State<AppState>,
    Query(q): Query<WsQuery>,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
) -> Response {
    if state.config.check_origin {
        let origin = headers
            .get("origin")
            .and_then(|v| v.to_str().ok())
            .unwrap_or("");
        let host = headers
            .get("host")
            .and_then(|v| v.to_str().ok())
            .unwrap_or("");
        if !origins_match(origin, host) {
            return (StatusCode::FORBIDDEN, "origin mismatch").into_response();
        }
    }

    let ctx = ws::WsContext {
        config: state.config.clone(),
        sessions: state.sessions.clone(),
        hostname: state.hostname.clone(),
        pid_param: q.pid,
        peer_addr: addr.to_string(),
    };

    upgrade
        .protocols(["tty"])
        .on_upgrade(move |socket| ws::handle(socket, ctx))
}

/// `/ws/agent` upgrade: the dedicated agent-run byte pipe. Same origin
/// discipline as the main WS; no subprotocol (the agent framing is its own
/// tagged-binary protocol, documented in `src/agent/PROTOCOL.md`).
async fn agent_ws_handler(
    upgrade: WebSocketUpgrade,
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Response {
    if state.config.check_origin && origin_rejected(&headers) {
        return (StatusCode::FORBIDDEN, "origin mismatch").into_response();
    }
    let config = state.config.clone();
    let agents = state.agents.clone();
    upgrade.on_upgrade(move |socket| agent::ws::handle(socket, config, agents))
}

/// `/ws/lsp` upgrade: one language-server session per socket. Same origin
/// discipline as the other WS upgrades; the route sits behind the shared auth
/// middleware and the bridge spawns registry presets only (task 3.2) — the
/// reserved `vscode` id excepted, which is served by the extension host.
async fn lsp_ws_handler(
    upgrade: WebSocketUpgrade,
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(query): Query<lsp::LspWsQuery>,
) -> Response {
    if state.config.check_origin && origin_rejected(&headers) {
        return (StatusCode::FORBIDDEN, "origin mismatch").into_response();
    }
    let config = state.config.clone();
    let lsp = state.lsp.clone();
    let vscode = state.vscode.clone();
    upgrade.on_upgrade(move |socket| {
        let projects = state.projects.clone();
        lsp::ws::handle(socket, config, lsp, vscode, projects, query)
    })
}

/// `/ws/ext-host` upgrade: one node extension-host session per socket. The
/// route sits behind the shared auth middleware and forwards the extension-host
/// leg's binary frames to ttyx's pipe byte for byte; it speaks no protocol of
/// its own.
async fn ext_host_ws_handler(
    upgrade: WebSocketUpgrade,
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Response {
    if state.config.check_origin && origin_rejected(&headers) {
        return (StatusCode::FORBIDDEN, "origin mismatch").into_response();
    }
    let vscode = state.vscode.clone();
    upgrade.on_upgrade(move |socket| vscode::pipe::handle(socket, vscode))
}

/// The opt-in can be turned off while the server runs, so `/ws/ext-host`
/// answers as absent — not as an upgrade that closes — while it is off. The
/// gate sits outside the handler because the upgrade extractor refuses a
/// request that is not an upgrade before the handler ever runs.
async fn ext_host_opt_in_gate(
    State(state): State<AppState>,
    request: Request<axum::body::Body>,
    next: Next,
) -> Response {
    if !state.vscode.status().browser_extension_host {
        return StatusCode::NOT_FOUND.into_response();
    }
    next.run(request).await
}

/// The `--check-origin` verdict shared by the WS upgrade handlers.
fn origin_rejected(headers: &HeaderMap) -> bool {
    let origin = headers
        .get("origin")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("");
    let host = headers
        .get("host")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("");
    !origins_match(origin, host)
}

async fn auth_middleware(
    State(config): State<Arc<Config>>,
    request: Request<axum::body::Body>,
    next: Next,
) -> Response {
    let headers = request.headers();
    let basic_authorized = config.encoded_credential().is_none()
        || headers
            .get("authorization")
            .and_then(|value| value.to_str().ok())
            .and_then(|value| value.strip_prefix("Basic "))
            .zip(config.encoded_credential().as_deref())
            .map(|(actual, expected)| actual == expected)
            .unwrap_or(false);
    let proxy_authorized = config
        .auth_header
        .as_deref()
        .map(|header| headers.get(header).is_some())
        .unwrap_or(false);
    if !basic_authorized && !proxy_authorized {
        return StatusCode::UNAUTHORIZED.into_response();
    }

    // CSRF protection for state-changing file / git / VS Code requests: active when
    // --check-origin (-O) is set.  When enabled, the Origin header must match
    // the Host or X-Forwarded-Host (reverse-proxy support).
    let path = request
        .extensions()
        .get::<axum::extract::OriginalUri>()
        .map(|original| original.0.path())
        .unwrap_or_else(|| request.uri().path());
    if config.check_origin
        && (path.contains("/api/files/")
            || path.contains("/api/git/")
            || path.contains("/api/vscode/"))
        && request.method() != axum::http::Method::GET
    {
        if let Some(origin) = headers.get("origin").and_then(|value| value.to_str().ok()) {
            let host_matches = headers
                .get("host")
                .and_then(|value| value.to_str().ok())
                .map(|host| origins_match(origin, host))
                .unwrap_or(false);
            let forwarded_matches = headers
                .get("x-forwarded-host")
                .and_then(|value| value.to_str().ok())
                .map(|fwd| origins_match(origin, fwd))
                .unwrap_or(false);
            if !host_matches && !forwarded_matches {
                return StatusCode::FORBIDDEN.into_response();
            }
        }
    }
    next.run(request).await
}

async fn token_handler(State(state): State<AppState>) -> impl IntoResponse {
    let token = state.config.encoded_credential().unwrap_or_default();
    let body = format!(r#"{{"token": "{}"}}"#, token);
    (
        [(
            axum::http::header::CONTENT_TYPE,
            "application/json;charset=utf-8",
        )],
        body,
    )
}

async fn index_handler(State(state): State<AppState>) -> impl IntoResponse {
    for path in state.config.index_candidates() {
        if let Ok(content) = tokio::fs::read_to_string(&path).await {
            return Html(content).into_response();
        }
    }
    Html(BUILTIN_INDEX).into_response()
}

async fn static_handler(
    State(state): State<AppState>,
    axum::extract::Path(path): axum::extract::Path<String>,
) -> Response {
    if let Some(ref dir) = state.config.static_dir {
        if path.contains("..") {
            return (StatusCode::FORBIDDEN, "").into_response();
        }
        let full = format!(
            "{}/{}",
            dir.trim_end_matches('/'),
            path.trim_start_matches('/')
        );
        if let Ok(content) = tokio::fs::read(&full).await {
            let mime = mime_guess::from_path(&full)
                .first_or_octet_stream()
                .to_string();
            return (
                [
                    (axum::http::header::CONTENT_TYPE, mime),
                    (
                        axum::http::header::CACHE_CONTROL,
                        "public, max-age=86400".to_string(),
                    ),
                ],
                content,
            )
                .into_response();
        }
    }
    (StatusCode::NOT_FOUND, "").into_response()
}

#[cfg(test)]
mod tests {
    use std::{
        path::{Path, PathBuf},
        process::Command,
    };

    use axum::{
        body::Body,
        http::{header, Request, StatusCode},
        Router,
    };
    use futures_util::StreamExt;
    use serde_json::Value;
    use tower::util::ServiceExt;

    use super::{build_app, Config};

    fn git(repository: &Path, arguments: &[&str]) {
        let output = Command::new("git")
            .arg("-C")
            .arg(repository)
            .args(arguments)
            .output()
            .unwrap();
        assert!(
            output.status.success(),
            "{}",
            String::from_utf8_lossy(&output.stderr)
        );
    }

    fn encode_query(value: &str) -> String {
        value
            .bytes()
            .map(|byte| match byte {
                b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                    (byte as char).to_string()
                }
                _ => format!("%{byte:02X}"),
            })
            .collect()
    }

    async fn create_test_session(app: &Router, base: &str, token: Option<&str>) {
        let mut request = Request::builder()
            .method("POST")
            .uri(format!("{base}/api/sessions"))
            .header(header::CONTENT_TYPE, "application/json");
        if let Some(token) = token {
            request = request.header(header::AUTHORIZATION, format!("Basic {token}"));
        }
        let response = app
            .clone()
            .oneshot(request.body(Body::from(r#"{"name":"git-test"}"#)).unwrap())
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::CREATED);
    }

    async fn json_response(app: &Router, request: Request<Body>) -> (StatusCode, Value, String) {
        let response = app.clone().oneshot(request).await.unwrap();
        let status = response.status();
        let body = axum::body::to_bytes(response.into_body(), usize::MAX)
            .await
            .unwrap();
        let text = String::from_utf8(body.to_vec()).unwrap();
        let json = serde_json::from_str(&text).unwrap_or(Value::Null);
        (status, json, text)
    }

    /// Temporary workspace root, unique per call: tests run in parallel, and
    /// the timestamp alone can collide within the same clock tick.
    async fn temp_root() -> PathBuf {
        static TEMP_ROOT_ID: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
        let root = std::env::temp_dir().join(format!(
            "ttyx-file-router-{}-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos(),
            TEMP_ROOT_ID.fetch_add(1, std::sync::atomic::Ordering::Relaxed)
        ));
        let _ = tokio::fs::remove_dir_all(&root).await;
        tokio::fs::create_dir_all(&root).await.unwrap();
        root
    }

    fn config_for(file_root: Option<PathBuf>, base_path: &str, credential: Option<&str>) -> Config {
        Config {
            port: 0,
            interface: None,
            credential: credential.map(str::to_string),
            auth_header: None,
            signal: 1,
            cwd: None,
            url_arg: false,
            writable: false,
            terminal_type: "xterm-256color".to_string(),
            client_options: vec![],
            check_origin: false,
            editor_path: None,
            agent_home: None,
            max_clients: 0,
            once: false,
            exit_no_conn: false,
            scrollback_lines: 1000,
            static_dir: None,
            index: None,
            file_root,
            projects_parent: None,
            ignore_pattern: None,
            file_text_limit: 2 * 1024 * 1024,
            file_upload_limit: 100 * 1024 * 1024,
            base_path: base_path.to_string(),
            desktop: false,
            ping_interval: 5,
            ssl: false,
            ssl_cert: None,
            ssl_key: None,
            debug: 3,
            log: None,
            snapshot_dir: None,
            engines_config: None,
            lsp_config: None,
            lsp_detect_path: None,
            agent_log_dir: None,
            themes_dir: None,
            vscode_server: None,
            vscode_node: None,
            vscode_extensions_dir: None,
            vscode_user_data_dir: None,
            vscode_vsix_dir: None,
            vscode_server_port: 0,
            vscode_lsp_port: 0,
            browser_extension_host: false,
            vscode_gallery_url: crate::config::DEFAULT_GALLERY_URL.to_string(),
            command: vec![],
        }
    }

    #[tokio::test]
    async fn start_server_reports_the_bound_port() {
        let mut config = config_for(None, "", None);
        config.port = 0;
        config.interface = Some("127.0.0.1".to_string());
        config.debug = 0;

        let server = super::start_server(config).await.unwrap();
        assert_ne!(server.port(), 0);
        tokio::net::TcpStream::connect(("127.0.0.1", server.port()))
            .await
            .unwrap();
    }

    #[tokio::test]
    async fn start_server_surfaces_a_taken_port() {
        let mut first = config_for(None, "", None);
        first.port = 0;
        first.interface = Some("127.0.0.1".to_string());
        first.debug = 0;
        let server = super::start_server(first).await.unwrap();

        let mut second = config_for(None, "", None);
        second.port = server.port();
        second.interface = Some("127.0.0.1".to_string());
        second.debug = 0;

        let error = super::start_server(second).await.err().unwrap();
        assert!(!error.to_string().is_empty());
    }

    #[tokio::test]
    async fn desktop_mode_allows_the_asset_origin() {
        let mut config = config_for(None, "", None);
        config.desktop = true;
        let app = build_app(config).await.unwrap();

        let request = Request::builder()
            .uri("/api/sessions")
            .header(header::ORIGIN, "tauri://localhost")
            .body(Body::empty())
            .unwrap();
        let response = app.oneshot(request).await.unwrap();
        assert_eq!(
            response.headers()[header::ACCESS_CONTROL_ALLOW_ORIGIN],
            "tauri://localhost"
        );
    }

    #[tokio::test]
    async fn browser_mode_sends_no_cors_headers() {
        let config = config_for(None, "", None);
        let app = build_app(config).await.unwrap();

        let request = Request::builder()
            .uri("/api/sessions")
            .header(header::ORIGIN, "tauri://localhost")
            .body(Body::empty())
            .unwrap();
        let response = app.oneshot(request).await.unwrap();
        assert!(!response
            .headers()
            .contains_key(header::ACCESS_CONTROL_ALLOW_ORIGIN));
    }

    /// The app root falls back to `index.html` / `index.htm` under
    /// `--static-dir` when no `--index` file is given, then to the built-in
    /// page when neither exists.
    #[tokio::test]
    async fn app_root_falls_back_to_the_static_dir_index() {
        let root = temp_root().await;
        let mut config = config_for(None, "", None);
        config.static_dir = Some(root.to_string_lossy().into_owned());
        let app = build_app(config).await.unwrap();

        let get_root = |app: Router| async move {
            let response = app
                .oneshot(Request::builder().uri("/").body(Body::empty()).unwrap())
                .await
                .unwrap();
            assert_eq!(response.status(), StatusCode::OK);
            axum::body::to_bytes(response.into_body(), usize::MAX)
                .await
                .unwrap()
        };

        // No index file at all: the built-in page.
        assert!(get_root(app.clone()).await.starts_with(b"<!DOCTYPE html>"));

        // index.htm is picked up, and index.html wins over it.
        tokio::fs::write(root.join("index.htm"), "<h1>htm</h1>")
            .await
            .unwrap();
        assert_eq!(&get_root(app.clone()).await[..], b"<h1>htm</h1>");

        tokio::fs::write(root.join("index.html"), "<h1>html</h1>")
            .await
            .unwrap();
        assert_eq!(&get_root(app).await[..], b"<h1>html</h1>");

        let _ = tokio::fs::remove_dir_all(&root).await;
    }

    #[cfg(target_os = "linux")]
    #[tokio::test]
    async fn session_processes_route_uses_configured_authentication() {
        let config = config_for(None, "/mounted", Some("user:pass"));
        let token = config.encoded_credential().unwrap();
        let app = build_app(config).await.unwrap();

        let unauthenticated = Request::builder()
            .uri("/mounted/api/sessions/processes")
            .body(Body::empty())
            .unwrap();
        assert_eq!(
            app.clone().oneshot(unauthenticated).await.unwrap().status(),
            StatusCode::UNAUTHORIZED
        );

        let wrong_token = Request::builder()
            .uri("/mounted/api/sessions/processes")
            .header(header::AUTHORIZATION, "Basic dXNlcjp3cm9uZw==")
            .body(Body::empty())
            .unwrap();
        assert_eq!(
            app.clone().oneshot(wrong_token).await.unwrap().status(),
            StatusCode::UNAUTHORIZED
        );

        let authenticated = Request::builder()
            .uri("/mounted/api/sessions/processes")
            .header(header::AUTHORIZATION, format!("Basic {token}"))
            .body(Body::empty())
            .unwrap();
        let (status, json, _) = json_response(&app, authenticated).await;
        assert_eq!(status, StatusCode::OK);
        // No sessions yet: a ready inspection with an empty group list.
        assert_eq!(json["state"], "ready");
        assert_eq!(json["sessions"].as_array().unwrap().len(), 0);
    }

    #[cfg(target_os = "linux")]
    #[tokio::test]
    async fn session_processes_route_reports_not_started_sessions() {
        let app = build_app(config_for(None, "", None)).await.unwrap();
        create_test_session(&app, "", None).await;

        let request = Request::builder()
            .uri("/api/sessions/processes")
            .body(Body::empty())
            .unwrap();
        let (status, json, _) = json_response(&app, request).await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(json["state"], "ready");
        let sessions = json["sessions"].as_array().unwrap();
        // Only the session this test created may appear: the snapshot is
        // confined to known terminal sessions.
        assert_eq!(sessions.len(), 1);
        let group = &sessions[0];
        assert_eq!(group["name"], "git-test");
        // Created over HTTP without a WebSocket attach: the PTY has not
        // started, and no process records are fabricated.
        assert_eq!(group["state"], "notStarted");
        assert!(group["processes"].as_array().unwrap().is_empty());
        assert!(group["listeners"].as_array().unwrap().is_empty());
    }

    #[tokio::test]
    async fn session_delete_route_still_matches_after_static_processes_route() {
        let app = build_app(config_for(None, "", None)).await.unwrap();
        create_test_session(&app, "", None).await;
        let request = Request::builder()
            .method("DELETE")
            .uri("/api/sessions/git-test")
            .body(Body::empty())
            .unwrap();
        let (status, _, _) = json_response(&app, request).await;
        assert_eq!(status, StatusCode::OK);
    }

    #[tokio::test]
    async fn file_routes_are_absent_without_file_root() {
        let app = build_app(config_for(None, "", None)).await.unwrap();
        let request = Request::builder()
            .uri("/api/files/tree")
            .body(Body::empty())
            .unwrap();
        let response = app.oneshot(request).await.unwrap();
        assert_eq!(response.status(), StatusCode::NOT_FOUND);

        let app = build_app(config_for(None, "", None)).await.unwrap();
        let request = Request::builder()
            .uri("/api/files/navigation?cwd=%2Ftmp")
            .body(Body::empty())
            .unwrap();
        let response = app.oneshot(request).await.unwrap();
        assert_eq!(response.status(), StatusCode::NOT_FOUND);
    }

    #[tokio::test]
    async fn file_navigation_route_uses_base_path_and_authentication() {
        let root = temp_root().await;
        let nested = root.join("nested");
        tokio::fs::create_dir_all(&nested).await.unwrap();
        let config = config_for(Some(root.clone()), "/mounted", Some("user:pass"));
        let token = config.encoded_credential().unwrap();
        let app = build_app(config).await.unwrap();

        let request = Request::builder()
            .uri(format!(
                "/mounted/api/files/navigation?cwd={}",
                nested.to_str().unwrap()
            ))
            .header(header::AUTHORIZATION, format!("Basic {}", token))
            .body(Body::empty())
            .unwrap();
        let response = app.oneshot(request).await.unwrap();
        assert_eq!(response.status(), StatusCode::OK);
        let body = axum::body::to_bytes(response.into_body(), usize::MAX)
            .await
            .unwrap();
        let json: Value = serde_json::from_slice(&body).unwrap();
        assert_eq!(json["state"], "inWorkspace");
        assert_eq!(json["path"], "nested");

        let _ = tokio::fs::remove_dir_all(&root).await;
    }

    #[tokio::test]
    async fn file_tree_route_works_with_file_root_and_base_path() {
        let root = temp_root().await;
        tokio::fs::create_dir_all(root.join("nested"))
            .await
            .unwrap();
        tokio::fs::write(root.join("hello.txt"), b"hi")
            .await
            .unwrap();

        let config = config_for(Some(root.clone()), "/mounted", Some("user:pass"));
        let token = config.encoded_credential().unwrap();
        let app = build_app(config).await.unwrap();

        let request = Request::builder()
            .uri("/mounted/api/files/tree")
            .header(header::AUTHORIZATION, format!("Basic {}", token))
            .body(Body::empty())
            .unwrap();
        let response = app.oneshot(request).await.unwrap();
        assert_eq!(response.status(), StatusCode::OK);

        let body = axum::body::to_bytes(response.into_body(), usize::MAX)
            .await
            .unwrap();
        let json: Value = serde_json::from_slice(&body).unwrap();
        assert_eq!(json["path"], "");
        let names = json["entries"]
            .as_array()
            .unwrap()
            .iter()
            .map(|entry| entry["name"].as_str().unwrap().to_string())
            .collect::<Vec<_>>();
        assert!(names.contains(&"hello.txt".to_string()));
        assert!(names.contains(&"nested".to_string()));

        let _ = tokio::fs::remove_dir_all(&root).await;
    }

    #[tokio::test]
    async fn file_search_without_matches_returns_empty_success_page() {
        let root = temp_root().await;
        let config = config_for(Some(root.clone()), "", None);
        let app = build_app(config).await.unwrap();

        let request = Request::builder()
            .uri("/api/files/search?name=missing")
            .body(Body::empty())
            .unwrap();
        let (status, json, _) = json_response(&app, request).await;

        assert_eq!(status, StatusCode::OK);
        assert_eq!(json["files"].as_array().unwrap().len(), 0);
        assert_eq!(json["complete"], true);
        assert!(json["nextCursor"].is_null());

        let _ = tokio::fs::remove_dir_all(&root).await;
    }

    /// Register a second project and return its identifier.
    async fn register_project(app: &Router, path: &std::path::Path) -> String {
        let request = Request::builder()
            .method("POST")
            .uri("/api/projects")
            .header("content-type", "application/json")
            .body(Body::from(format!("{{\"path\":\"{}\"}}", path.display())))
            .unwrap();
        let (status, json, _) = json_response(app, request).await;
        assert_eq!(status, StatusCode::CREATED);
        json["id"].as_str().unwrap().to_string()
    }

    /// A root with one file, and a second, separate root with another — the
    /// second project is a peer of the first, not a directory inside it.
    async fn two_project_roots() -> (PathBuf, PathBuf) {
        let root = temp_root().await;
        tokio::fs::write(root.join("default.txt"), b"default")
            .await
            .unwrap();
        let second = temp_root().await;
        tokio::fs::write(second.join("second.txt"), b"second")
            .await
            .unwrap();
        (root, second)
    }

    /// Remove both project roots.
    async fn remove_project_roots(root: &PathBuf, second: &PathBuf) {
        let _ = tokio::fs::remove_dir_all(root).await;
        let _ = tokio::fs::remove_dir_all(second).await;
    }

    #[tokio::test]
    async fn a_file_request_resolves_against_the_named_project() {
        let (root, second) = two_project_roots().await;
        let config = config_for(Some(root.clone()), "", None);
        let app = build_app(config).await.unwrap();
        let project = register_project(&app, &second).await;

        // The named project serves its own root.
        let request = Request::builder()
            .uri(format!("/api/files/tree?project={project}"))
            .body(Body::empty())
            .unwrap();
        let (status, json, _) = json_response(&app, request).await;
        assert_eq!(status, StatusCode::OK);
        let names = json["entries"]
            .as_array()
            .unwrap()
            .iter()
            .map(|entry| entry["name"].as_str().unwrap().to_string())
            .collect::<Vec<_>>();
        assert_eq!(names, vec!["second.txt".to_string()]);

        // An unnamed request keeps the default project's root.
        let request = Request::builder()
            .uri("/api/files/tree")
            .body(Body::empty())
            .unwrap();
        let (status, json, _) = json_response(&app, request).await;
        assert_eq!(status, StatusCode::OK);
        let names = json["entries"]
            .as_array()
            .unwrap()
            .iter()
            .map(|entry| entry["name"].as_str().unwrap().to_string())
            .collect::<Vec<_>>();
        assert_eq!(names, vec!["default.txt".to_string()]);

        remove_project_roots(&root, &second).await;
    }

    #[tokio::test]
    async fn an_unknown_project_is_refused() {
        let (root, second) = two_project_roots().await;
        let config = config_for(Some(root.clone()), "", None);
        let app = build_app(config).await.unwrap();

        let request = Request::builder()
            .uri("/api/files/tree?project=nope")
            .body(Body::empty())
            .unwrap();
        let (status, json, _) = json_response(&app, request).await;
        assert_eq!(status, StatusCode::NOT_FOUND);
        assert_eq!(json["error"], "unknown_project");

        remove_project_roots(&root, &second).await;
    }

    #[tokio::test]
    async fn the_file_root_endpoint_reports_the_named_project() {
        let (root, second) = two_project_roots().await;
        let config = config_for(Some(root.clone()), "", None);
        let app = build_app(config).await.unwrap();
        let project = register_project(&app, &second).await;

        let request = Request::builder()
            .uri(format!("/api/files/root?project={project}"))
            .body(Body::empty())
            .unwrap();
        let (status, json, _) = json_response(&app, request).await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(
            json["path"].as_str().unwrap(),
            tokio::fs::canonicalize(&second)
                .await
                .unwrap()
                .to_str()
                .unwrap()
        );

        // Without a project the default project's root is reported.
        let request = Request::builder()
            .uri("/api/files/root")
            .body(Body::empty())
            .unwrap();
        let (status, json, _) = json_response(&app, request).await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(
            json["path"].as_str().unwrap(),
            tokio::fs::canonicalize(&root)
                .await
                .unwrap()
                .to_str()
                .unwrap()
        );

        remove_project_roots(&root, &second).await;
    }

    #[tokio::test]
    async fn file_operations_resolve_against_the_named_project() {
        let (root, second) = two_project_roots().await;
        let config = config_for(Some(root.clone()), "", None);
        let app = build_app(config).await.unwrap();
        let project = register_project(&app, &second).await;

        // The text endpoint reads the named project's file.
        let request = Request::builder()
            .uri(format!("/api/files/text?path=second.txt&project={project}"))
            .body(Body::empty())
            .unwrap();
        let (status, json, _) = json_response(&app, request).await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(json["content"], "second");

        // The same relative path in the default project names another file —
        // and here it does not exist at all.
        let request = Request::builder()
            .uri("/api/files/text?path=second.txt")
            .body(Body::empty())
            .unwrap();
        let (status, _json, _) = json_response(&app, request).await;
        assert_eq!(status, StatusCode::NOT_FOUND);

        // The name search scopes to the named project.
        let request = Request::builder()
            .uri(format!("/api/files/search?name=second&project={project}"))
            .body(Body::empty())
            .unwrap();
        let (status, json, _) = json_response(&app, request).await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(json["files"].as_array().unwrap().len(), 1);

        // The content search scopes to the named project too.
        let request = Request::builder()
            .uri(format!(
                "/api/files/content/search?query=second&project={project}"
            ))
            .body(Body::empty())
            .unwrap();
        let (status, json, _) = json_response(&app, request).await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(json["files"].as_array().unwrap().len(), 1);

        // A mutation lands inside the named project.
        let request = Request::builder()
            .method("POST")
            .uri(format!("/api/files/mkdir?path=made&project={project}"))
            .body(Body::empty())
            .unwrap();
        let (status, _json, _) = json_response(&app, request).await;
        assert_eq!(status, StatusCode::OK);
        assert!(second.join("made").is_dir());
        assert!(!root.join("made").exists());

        remove_project_roots(&root, &second).await;
    }

    #[tokio::test]
    async fn file_watch_route_works_with_file_root_and_base_path() {
        let root = temp_root().await;
        tokio::fs::create_dir_all(root.join("nested"))
            .await
            .unwrap();

        let config = config_for(Some(root.clone()), "/mounted", Some("user:pass"));
        let token = config.encoded_credential().unwrap();
        let app = build_app(config).await.unwrap();

        let request = Request::builder()
            .uri("/mounted/api/files/watch?path=nested")
            .header(header::AUTHORIZATION, format!("Basic {}", token))
            .body(Body::empty())
            .unwrap();
        let response = app.oneshot(request).await.unwrap();
        assert_eq!(response.status(), StatusCode::OK);

        let _ = tokio::fs::remove_dir_all(&root).await;
    }

    #[tokio::test]
    async fn file_watch_stream_survives_unreadable_directories_and_emits_events() {
        let root = temp_root().await;
        let locked = root.join("locked");
        tokio::fs::create_dir_all(&locked).await.unwrap();
        // A directory the server cannot read must not fail the whole watch.
        use std::os::unix::fs::PermissionsExt;
        tokio::fs::set_permissions(&locked, std::fs::Permissions::from_mode(0o000))
            .await
            .unwrap();

        let config = config_for(Some(root.clone()), "", None);
        let app = build_app(config).await.unwrap();

        let request = Request::builder()
            .uri("/api/files/watch")
            .body(Body::empty())
            .unwrap();
        let response = app.oneshot(request).await.unwrap();
        assert_eq!(response.status(), StatusCode::OK);

        let mut stream = response.into_body().into_data_stream();
        tokio::fs::write(root.join("hello.txt"), b"hi")
            .await
            .unwrap();
        let chunk = tokio::time::timeout(std::time::Duration::from_secs(10), stream.next())
            .await
            .expect("watch event should be delivered")
            .unwrap()
            .unwrap();
        let text = String::from_utf8(chunk.to_vec()).unwrap();
        assert!(text.contains("\"kind\":\"create\""), "{text}");
        assert!(text.contains("hello.txt"), "{text}");
        drop(stream);

        tokio::fs::set_permissions(&locked, std::fs::Permissions::from_mode(0o700))
            .await
            .unwrap();
        let _ = tokio::fs::remove_dir_all(&root).await;
    }

    #[tokio::test]
    async fn file_watch_ignores_pruned_directories() {
        let root = temp_root().await;
        tokio::fs::create_dir_all(root.join("node_modules/pkg"))
            .await
            .unwrap();
        let config = config_for(Some(root.clone()), "", None);
        let app = build_app(config).await.unwrap();

        let request = Request::builder()
            .uri("/api/files/watch")
            .body(Body::empty())
            .unwrap();
        let response = app.clone().oneshot(request).await.unwrap();
        assert_eq!(response.status(), StatusCode::OK);
        let mut stream = response.into_body().into_data_stream();

        // Ordinary workspace writes still emit events.
        tokio::fs::write(root.join("hello.txt"), b"hi")
            .await
            .unwrap();
        let chunk = tokio::time::timeout(std::time::Duration::from_secs(10), stream.next())
            .await
            .expect("watch event should be delivered")
            .unwrap()
            .unwrap();
        let text = String::from_utf8(chunk.to_vec()).unwrap();
        assert!(text.contains("\"kind\":\"create\""), "{text}");
        assert!(text.contains("hello.txt"), "{text}");

        // Writes inside pruned directories never produce entries: no watch
        // is registered for them and any recursively delivered event is
        // dropped, so nothing can arrive for them.
        tokio::fs::write(root.join("node_modules/pkg/index.js"), b"x")
            .await
            .unwrap();
        let result = tokio::time::timeout(std::time::Duration::from_secs(2), stream.next()).await;
        assert!(
            result.is_err(),
            "pruned directories must not emit watch events"
        );

        drop(stream);
        let _ = tokio::fs::remove_dir_all(&root).await;
    }

    #[tokio::test]
    async fn file_watch_connections_share_one_watcher_released_with_the_last() {
        let root = temp_root().await;
        let config = std::sync::Arc::new(config_for(Some(root.clone()), "", None));
        let registry = std::sync::Arc::new(crate::WatchRegistry::new());
        let sessions = crate::session::SessionManager::new(100, None, None);
        let state = crate::AppState {
            snapshot_dir: root.clone(),
            config: config.clone(),
            captures: std::sync::Arc::new(crate::snapshot::capture::state::CaptureManager::new(
                sessions.clone(),
            )),
            sessions,
            hostname: "test".to_string(),
            projects: Some(std::sync::Arc::new(
                crate::projects::ProjectRegistry::new(&root, std::path::Path::new("/"), 1024, 1024)
                    .await
                    .unwrap(),
            )),
            theme_catalog: None,
            agents: std::sync::Arc::new(crate::agent::AgentManager::new(
                crate::config::EngineRegistry::default(),
                root.join("agent-runs"),
            )),
            lsp: std::sync::Arc::new(crate::lsp::LspRegistry::default()),
            vscode: std::sync::Arc::new(crate::vscode::Manager::new(&Config::test_default())),
            watch_registry: registry.clone(),
        };
        let app = crate::app_router(config, state);

        let open_watch = || {
            Request::builder()
                .uri("/api/files/watch")
                .body(Body::empty())
                .unwrap()
        };
        let response = app.clone().oneshot(open_watch()).await.unwrap();
        assert_eq!(response.status(), StatusCode::OK);
        let mut first = response.into_body().into_data_stream();
        let response = app.clone().oneshot(open_watch()).await.unwrap();
        assert_eq!(response.status(), StatusCode::OK);
        let mut second = response.into_body().into_data_stream();
        assert_eq!(
            registry.watch_count(),
            1,
            "two connections to the same path share one native watcher"
        );

        // A write produces an event on both connections.
        tokio::fs::write(root.join("shared.txt"), b"hi")
            .await
            .unwrap();
        for stream in [&mut first, &mut second] {
            let chunk = tokio::time::timeout(std::time::Duration::from_secs(10), stream.next())
                .await
                .expect("watch event should be delivered")
                .unwrap()
                .unwrap();
            let text = String::from_utf8(chunk.to_vec()).unwrap();
            assert!(text.contains("shared.txt"), "{text}");
        }

        drop(first);
        drop(second);
        let mut reaped = false;
        for _ in 0..100 {
            if registry.watch_count() == 0 {
                reaped = true;
                break;
            }
            tokio::time::sleep(std::time::Duration::from_millis(20)).await;
        }
        assert!(
            reaped,
            "dropping every connection releases the shared watcher"
        );

        let _ = tokio::fs::remove_dir_all(&root).await;
    }

    #[tokio::test]
    async fn a_watch_under_a_second_project_maps_events_through_its_own_root() {
        let (root, second) = two_project_roots().await;
        let config = std::sync::Arc::new(config_for(Some(root.clone()), "", None));
        let registry = std::sync::Arc::new(crate::WatchRegistry::new());
        let sessions = crate::session::SessionManager::new(100, None, None);
        let state = crate::AppState {
            snapshot_dir: root.clone(),
            config: config.clone(),
            captures: std::sync::Arc::new(crate::snapshot::capture::state::CaptureManager::new(
                sessions.clone(),
            )),
            sessions,
            hostname: "test".to_string(),
            projects: Some(std::sync::Arc::new(
                crate::projects::ProjectRegistry::new(&root, std::path::Path::new("/"), 1024, 1024)
                    .await
                    .unwrap(),
            )),
            theme_catalog: None,
            agents: std::sync::Arc::new(crate::agent::AgentManager::new(
                crate::config::EngineRegistry::default(),
                root.join("agent-runs"),
            )),
            lsp: std::sync::Arc::new(crate::lsp::LspRegistry::default()),
            vscode: std::sync::Arc::new(crate::vscode::Manager::new(&Config::test_default())),
            watch_registry: registry.clone(),
        };
        let app = crate::app_router(config, state);
        let project = register_project(&app, &second).await;

        // One watch on the default project, one on the second project.
        let request = Request::builder()
            .uri("/api/files/watch")
            .body(Body::empty())
            .unwrap();
        let response = app.clone().oneshot(request).await.unwrap();
        assert_eq!(response.status(), StatusCode::OK);
        let mut default_stream = response.into_body().into_data_stream();

        let request = Request::builder()
            .uri(format!("/api/files/watch?project={project}"))
            .body(Body::empty())
            .unwrap();
        let response = app.clone().oneshot(request).await.unwrap();
        assert_eq!(response.status(), StatusCode::OK);
        let mut second_stream = response.into_body().into_data_stream();

        assert_eq!(
            registry.watch_count(),
            2,
            "each project root keeps its own native watcher"
        );

        // A write inside the second project arrives on its stream, with the
        // path relative to that project's root.
        tokio::fs::write(second.join("watched.txt"), b"hi")
            .await
            .unwrap();
        let chunk = tokio::time::timeout(std::time::Duration::from_secs(10), second_stream.next())
            .await
            .expect("watch event should be delivered")
            .unwrap()
            .unwrap();
        let text = String::from_utf8(chunk.to_vec()).unwrap();
        assert!(text.contains("watched.txt"), "{text}");
        assert!(text.contains("\"kind\":\"create\""), "{text}");

        // The default project's stream stays quiet about the other project.
        let result =
            tokio::time::timeout(std::time::Duration::from_secs(2), default_stream.next()).await;
        assert!(
            result.is_err(),
            "a write in another project must not reach this project's stream"
        );

        drop(default_stream);
        drop(second_stream);
        remove_project_roots(&root, &second).await;
    }

    #[tokio::test]
    async fn git_routes_require_file_root_authentication_base_path_and_session() {
        let app = build_app(config_for(None, "", None)).await.unwrap();
        let request = Request::builder()
            .uri("/api/git/context?cwd=%2Ftmp&sessionId=git-test")
            .body(Body::empty())
            .unwrap();
        assert_eq!(
            app.oneshot(request).await.unwrap().status(),
            StatusCode::NOT_FOUND
        );

        let root = temp_root().await;
        gix::init(&root).unwrap();
        let config = config_for(Some(root.clone()), "/mounted", Some("user:pass"));
        let token = config.encoded_credential().unwrap();
        let app = build_app(config).await.unwrap();
        let uri = format!(
            "/mounted/api/git/context?cwd={}&sessionId=git-test",
            encode_query(root.to_str().unwrap())
        );
        let unauthenticated = Request::builder().uri(&uri).body(Body::empty()).unwrap();
        assert_eq!(
            app.clone().oneshot(unauthenticated).await.unwrap().status(),
            StatusCode::UNAUTHORIZED
        );
        let missing_session = Request::builder()
            .uri(&uri)
            .header(header::AUTHORIZATION, format!("Basic {token}"))
            .body(Body::empty())
            .unwrap();
        assert_eq!(
            app.clone().oneshot(missing_session).await.unwrap().status(),
            StatusCode::NOT_FOUND
        );
        create_test_session(&app, "/mounted", Some(&token)).await;
        let authenticated = Request::builder()
            .uri(&uri)
            .header(header::AUTHORIZATION, format!("Basic {token}"))
            .body(Body::empty())
            .unwrap();
        let (status, json, text) = json_response(&app, authenticated).await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(json["state"], "ready");
        assert!(!text.contains(root.to_str().unwrap()));

        tokio::fs::remove_dir_all(root).await.unwrap();
    }

    #[tokio::test]
    async fn git_context_rejects_unsafe_paths_and_distinguishes_non_repositories() {
        let root = temp_root().await;
        let plain = root.join("plain");
        tokio::fs::create_dir_all(&plain).await.unwrap();
        let outside = temp_root().await;
        gix::init(&outside).unwrap();
        let app = build_app(config_for(Some(root.clone()), "", None))
            .await
            .unwrap();
        create_test_session(&app, "", None).await;

        let plain_request = Request::builder()
            .uri(format!(
                "/api/git/context?cwd={}&sessionId=git-test",
                encode_query(plain.to_str().unwrap())
            ))
            .body(Body::empty())
            .unwrap();
        let (status, json, _) = json_response(&app, plain_request).await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(json["state"], "notARepository");

        for cwd in [outside.clone(), root.join("plain/../plain")] {
            let request = Request::builder()
                .uri(format!(
                    "/api/git/context?cwd={}&sessionId=git-test",
                    encode_query(cwd.to_str().unwrap())
                ))
                .body(Body::empty())
                .unwrap();
            let (status, json, text) = json_response(&app, request).await;
            assert_eq!(status, StatusCode::FORBIDDEN);
            assert_eq!(json["error"], "permission_denied");
            assert!(!text.contains(root.to_str().unwrap()));
            assert!(!text.contains(outside.to_str().unwrap()));
        }

        #[cfg(unix)]
        {
            tokio::fs::symlink(&outside, root.join("link"))
                .await
                .unwrap();
            let request = Request::builder()
                .uri(format!(
                    "/api/git/context?cwd={}&sessionId=git-test",
                    encode_query(root.join("link").to_str().unwrap())
                ))
                .body(Body::empty())
                .unwrap();
            let (status, json, _) = json_response(&app, request).await;
            assert_eq!(status, StatusCode::FORBIDDEN);
            assert_eq!(json["error"], "permission_denied");
        }

        tokio::fs::remove_dir_all(root).await.unwrap();
        tokio::fs::remove_dir_all(outside).await.unwrap();
    }

    #[tokio::test]
    async fn git_resource_routes_return_relative_data_and_refresh_after_stash_write() {
        let root = temp_root().await;
        let repository = root.join("project");
        tokio::fs::create_dir_all(&repository).await.unwrap();
        git(&repository, &["init", "-b", "main"]);
        git(&repository, &["config", "user.name", "Test User"]);
        git(&repository, &["config", "user.email", "test@example.com"]);
        tokio::fs::write(repository.join("tracked.txt"), "base\n")
            .await
            .unwrap();
        git(&repository, &["add", "tracked.txt"]);
        git(&repository, &["commit", "-m", "initial"]);
        git(&repository, &["remote", "add", "origin", "."]);
        git(
            &repository,
            &["update-ref", "refs/remotes/origin/main", "HEAD"],
        );
        git(
            &repository,
            &["branch", "--set-upstream-to", "origin/main", "main"],
        );
        tokio::fs::write(repository.join("local.txt"), "local\n")
            .await
            .unwrap();
        git(&repository, &["add", "local.txt"]);
        git(&repository, &["commit", "-m", "local"]);
        tokio::fs::write(repository.join("tracked.txt"), "changed\n")
            .await
            .unwrap();
        tokio::fs::write(repository.join("staged.txt"), "staged\n")
            .await
            .unwrap();
        git(&repository, &["add", "staged.txt"]);
        tokio::fs::write(repository.join("untracked.txt"), "new\n")
            .await
            .unwrap();

        let app = build_app(config_for(Some(root.clone()), "", None))
            .await
            .unwrap();
        create_test_session(&app, "", None).await;
        let cwd = encode_query(repository.to_str().unwrap());
        for resource in ["stashes"] {
            let request = Request::builder()
                .uri(format!(
                    "/api/git/{resource}?cwd={cwd}&sessionId=git-test&limit=1"
                ))
                .body(Body::empty())
                .unwrap();
            let (status, _, text) = json_response(&app, request).await;
            assert_eq!(status, StatusCode::OK, "{resource}: {text}");
            assert!(!text.contains(root.to_str().unwrap()));

            let changes = Request::builder()
                .uri(format!("/api/git/changes?cwd={cwd}&sessionId=git-test"))
                .body(Body::empty())
                .unwrap();
            let (status, changes, text) = json_response(&app, changes).await;
            assert_eq!(status, StatusCode::OK);
            let states = changes["entries"]
                .as_array()
                .unwrap()
                .iter()
                .flat_map(|entry| entry["states"].as_array().unwrap())
                .filter_map(Value::as_str)
                .collect::<Vec<_>>();
            assert!(states.contains(&"staged"));
            assert!(states.contains(&"unstaged"));
            assert!(states.contains(&"untracked"));
            assert!(!text.contains(root.to_str().unwrap()));

            let branches = Request::builder()
                .uri(format!("/api/git/branches?cwd={cwd}&sessionId=git-test"))
                .body(Body::empty())
                .unwrap();
            let (status, branches, text) = json_response(&app, branches).await;
            assert_eq!(status, StatusCode::OK);
            let main = branches["branches"]
                .as_array()
                .unwrap()
                .iter()
                .find(|branch| branch["name"] == "main")
                .unwrap();
            assert_eq!(main["ahead"], 1);
            assert_eq!(main["behind"], 0);
            assert!(!text.contains(root.to_str().unwrap()));

            let diff = Request::builder()
                .uri(format!(
                    "/api/git/diff?cwd={cwd}&sessionId=git-test&path=tracked.txt&source=unstaged"
                ))
                .body(Body::empty())
                .unwrap();
            let (status, json, text) = json_response(&app, diff).await;
            assert_eq!(status, StatusCode::OK);
            assert_eq!(json["availability"], "text");
            assert_eq!(json["oldText"], "base\n");
            assert_eq!(json["newText"], "changed\n");
            assert!(!text.contains(root.to_str().unwrap()));

            let malformed = Request::builder()
                .method("POST")
                .uri("/api/git/stash")
                .header(header::CONTENT_TYPE, "application/json")
                .body(Body::from("{}"))
                .unwrap();
            let (status, json, _) = json_response(&app, malformed).await;
            assert_eq!(status, StatusCode::BAD_REQUEST);
            assert_eq!(json["error"], "bad_request");

            let stash = Request::builder()
                .method("POST")
                .uri("/api/git/stash")
                .header(header::CONTENT_TYPE, "application/json")
                .body(Body::from(format!(
                    r#"{{"cwd":"{}","sessionId":"git-test","operation":"push","message":"from api"}}"#,
                    repository.to_string_lossy()
                )))
                .unwrap();
            let (status, json, text) = json_response(&app, stash).await;
            assert_eq!(status, StatusCode::OK, "{text}");
            assert_eq!(json["stashes"]["entries"].as_array().unwrap().len(), 1);
            assert_eq!(json["changes"]["clean"], false);
            assert!(!text.contains(root.to_str().unwrap()));

            let stash_id = json["stashes"]["entries"][0]["id"].as_str().unwrap();
            let detail = Request::builder()
                .uri(format!(
                    "/api/git/stashes/{stash_id}?cwd={cwd}&sessionId=git-test"
                ))
                .body(Body::empty())
                .unwrap();
            let (status, detail, _) = json_response(&app, detail).await;
            assert_eq!(status, StatusCode::OK);
            assert_eq!(detail["id"], stash_id);
            assert_eq!(detail["files"].as_array().unwrap().len(), 2);

            tokio::fs::remove_dir_all(&root).await.unwrap();
        }
    }

    mod snapshot_routes {
        use super::*;
        use crate::session::SessionManager;
        use crate::{app_router, AppState};
        use std::sync::atomic::Ordering;
        use std::sync::Arc;

        async fn snapshot_app(credential: Option<&str>) -> (Router, PathBuf, Option<String>) {
            let dir = temp_root().await;
            let mut config = config_for(None, "", credential);
            config.snapshot_dir = Some(dir.clone());
            let token = config.encoded_credential();
            let app = build_app(config).await.unwrap();
            (app, dir, token)
        }

        fn authed(request: Request<Body>, token: &Option<String>) -> Request<Body> {
            if let Some(token) = token {
                let (mut parts, body) = request.into_parts();
                parts.headers.insert(
                    header::AUTHORIZATION,
                    format!("Basic {token}").parse().unwrap(),
                );
                Request::from_parts(parts, body)
            } else {
                request
            }
        }

        #[tokio::test]
        async fn snapshot_routes_round_trip_full_lifecycle() {
            let (app, dir, token) = snapshot_app(None).await;
            create_test_session(&app, "", token.as_deref()).await;

            // Create with an explicit name.
            let create = Request::builder()
                .method("POST")
                .uri("/api/sessions/git-test/snapshots?name=my-snap")
                .body(Body::empty())
                .unwrap();
            let (status, json, _) = json_response(&app, create).await;
            assert_eq!(status, StatusCode::CREATED);
            assert_eq!(json["name"], "my-snap");
            assert_eq!(json["type"], "full");
            assert!(json["size"].as_u64().unwrap() >= 1);
            assert!(json["createdAt"].as_u64().unwrap() > 0);

            // The HTML document landed on disk under the session dir.
            let on_disk = std::fs::read_to_string(dir.join("git-test").join("my-snap.html"))
                .expect("snapshot file written");
            assert!(on_disk.contains(r#"<meta name="ttyx-snapshot:type" content="full">"#));

            // Default name is timestamp-derived.
            let create_default = Request::builder()
                .method("POST")
                .uri("/api/sessions/git-test/snapshots")
                .body(Body::empty())
                .unwrap();
            let (status, json, _) = json_response(&app, create_default).await;
            assert_eq!(status, StatusCode::CREATED);
            let default_name = json["name"].as_str().unwrap();
            assert_eq!(default_name.len(), 15, "{default_name}");
            assert!(default_name.chars().all(|c| c.is_ascii_digit() || c == '-'));

            // List carries metadata plus the volatile deep eligibility.
            let list = Request::builder()
                .uri("/api/sessions/git-test/snapshots")
                .body(Body::empty())
                .unwrap();
            let (status, json, _) = json_response(&app, list).await;
            assert_eq!(status, StatusCode::OK);
            let snapshots = json["snapshots"].as_array().unwrap();
            assert_eq!(snapshots.len(), 2);
            assert_eq!(snapshots[0]["name"], default_name);
            assert_eq!(snapshots[1]["name"], "my-snap");
            assert_eq!(snapshots[1]["type"], "full");
            assert_eq!(json["deep"]["eligible"], false);
            assert!(json["deep"]["app"].is_null());

            // Open serves the HTML inline.
            let open = Request::builder()
                .uri("/api/sessions/git-test/snapshots/my-snap")
                .body(Body::empty())
                .unwrap();
            let response = app.clone().oneshot(open).await.unwrap();
            assert_eq!(response.status(), StatusCode::OK);
            assert_eq!(
                response.headers()["content-type"],
                "text/html; charset=utf-8"
            );
            assert!(response.headers().get("content-disposition").is_none());
            let body = axum::body::to_bytes(response.into_body(), usize::MAX)
                .await
                .unwrap();
            assert!(String::from_utf8_lossy(&body).contains("ttyx-snapshot:type"));

            // Download forces an attachment disposition with a file name.
            let download = Request::builder()
                .uri("/api/sessions/git-test/snapshots/my-snap?download=1")
                .body(Body::empty())
                .unwrap();
            let response = app.clone().oneshot(download).await.unwrap();
            assert_eq!(response.status(), StatusCode::OK);
            assert_eq!(
                response.headers()["content-disposition"],
                "attachment; filename=\"my-snap.html\""
            );

            // Rename moves the file.
            let rename = Request::builder()
                .method("PATCH")
                .uri("/api/sessions/git-test/snapshots/my-snap")
                .header(header::CONTENT_TYPE, "application/json")
                .body(Body::from(r#"{"name":"renamed"}"#))
                .unwrap();
            let (status, json, _) = json_response(&app, rename).await;
            assert_eq!(status, StatusCode::OK);
            assert_eq!(json["name"], "renamed");
            assert!(dir.join("git-test").join("renamed.html").exists());
            assert!(!dir.join("git-test").join("my-snap.html").exists());

            // Delete removes it from disk and from listings.
            let delete = Request::builder()
                .method("DELETE")
                .uri("/api/sessions/git-test/snapshots/renamed")
                .body(Body::empty())
                .unwrap();
            let (status, _, _) = json_response(&app, delete).await;
            assert_eq!(status, StatusCode::NO_CONTENT);
            assert!(!dir.join("git-test").join("renamed.html").exists());
            let gone = Request::builder()
                .uri("/api/sessions/git-test/snapshots/renamed")
                .body(Body::empty())
                .unwrap();
            let (status, _, _) = json_response(&app, gone).await;
            assert_eq!(status, StatusCode::NOT_FOUND);
            let list = Request::builder()
                .uri("/api/sessions/git-test/snapshots")
                .body(Body::empty())
                .unwrap();
            let (_, json, _) = json_response(&app, list).await;
            assert_eq!(json["snapshots"].as_array().unwrap().len(), 1);

            let _ = tokio::fs::remove_dir_all(&dir).await;
        }

        #[tokio::test]
        async fn snapshot_routes_report_error_codes() {
            let (app, dir, token) = snapshot_app(None).await;
            create_test_session(&app, "", token.as_deref()).await;

            // Unknown session: every verb reports not-found.
            for (method, uri) in [
                ("POST", "/api/sessions/ghost/snapshots"),
                ("GET", "/api/sessions/ghost/snapshots"),
                ("GET", "/api/sessions/ghost/snapshots/a"),
                ("PATCH", "/api/sessions/ghost/snapshots/a"),
                ("DELETE", "/api/sessions/ghost/snapshots/a"),
            ] {
                let mut builder = Request::builder().method(method).uri(uri);
                if method == "PATCH" {
                    builder = builder.header(header::CONTENT_TYPE, "application/json");
                }
                let (status, _, _) =
                    json_response(&app, builder.body(Body::from(r#"{"name":"b"}"#)).unwrap()).await;
                assert_eq!(status, StatusCode::NOT_FOUND, "{method} {uri}");
            }

            // Invalid names on create.
            for uri in [
                "/api/sessions/git-test/snapshots?name=a%2Fb",
                "/api/sessions/git-test/snapshots?name=..",
                "/api/sessions/git-test/snapshots?name=.hidden",
                "/api/sessions/git-test/snapshots?name=has%20space",
            ] {
                let create = Request::builder()
                    .method("POST")
                    .uri(uri)
                    .body(Body::empty())
                    .unwrap();
                let (status, _, _) = json_response(&app, create).await;
                assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY, "{uri}");
            }

            // Duplicate name on create.
            for _ in 0..2 {
                let create = Request::builder()
                    .method("POST")
                    .uri("/api/sessions/git-test/snapshots?name=dup")
                    .body(Body::empty())
                    .unwrap();
                json_response(&app, create).await;
            }
            let dup = Request::builder()
                .method("POST")
                .uri("/api/sessions/git-test/snapshots?name=dup")
                .body(Body::empty())
                .unwrap();
            let (status, _, _) = json_response(&app, dup).await;
            assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);

            // Deep capture on a session with no foreground app: conflict.
            let deep = Request::builder()
                .method("POST")
                .uri("/api/sessions/git-test/snapshots?deep=1")
                .body(Body::empty())
                .unwrap();
            let (status, _, _) = json_response(&app, deep).await;
            assert_eq!(status, StatusCode::CONFLICT);

            // Unknown snapshot for open/rename/delete.
            let open = Request::builder()
                .uri("/api/sessions/git-test/snapshots/missing")
                .body(Body::empty())
                .unwrap();
            let (status, _, _) = json_response(&app, open).await;
            assert_eq!(status, StatusCode::NOT_FOUND);
            let rename = Request::builder()
                .method("PATCH")
                .uri("/api/sessions/git-test/snapshots/missing")
                .header(header::CONTENT_TYPE, "application/json")
                .body(Body::from(r#"{"name":"x"}"#))
                .unwrap();
            let (status, _, _) = json_response(&app, rename).await;
            assert_eq!(status, StatusCode::NOT_FOUND);
            let delete = Request::builder()
                .method("DELETE")
                .uri("/api/sessions/git-test/snapshots/missing")
                .body(Body::empty())
                .unwrap();
            let (status, _, _) = json_response(&app, delete).await;
            assert_eq!(status, StatusCode::NOT_FOUND);

            // Rename validation: unsafe target name.
            let rename = Request::builder()
                .method("PATCH")
                .uri("/api/sessions/git-test/snapshots/dup")
                .header(header::CONTENT_TYPE, "application/json")
                .body(Body::from(r#"{"name":"a b"}"#))
                .unwrap();
            let (status, _, _) = json_response(&app, rename).await;
            assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);

            let _ = tokio::fs::remove_dir_all(&dir).await;
        }

        #[tokio::test]
        async fn snapshot_routes_require_authentication() {
            let (app, dir, token) = snapshot_app(Some("user:pass")).await;
            create_test_session(&app, "", token.as_deref()).await;

            for (method, uri) in [
                ("GET", "/api/sessions/git-test/snapshots"),
                ("POST", "/api/sessions/git-test/snapshots"),
                ("GET", "/api/sessions/git-test/snapshots/x"),
                ("DELETE", "/api/sessions/git-test/snapshots/x"),
            ] {
                let unauthenticated = Request::builder()
                    .method(method)
                    .uri(uri)
                    .body(Body::empty())
                    .unwrap();
                let (status, _, _) = json_response(&app, unauthenticated).await;
                assert_eq!(status, StatusCode::UNAUTHORIZED, "{method} {uri}");

                let authenticated = authed(
                    Request::builder()
                        .method(method)
                        .uri(uri)
                        .body(Body::empty())
                        .unwrap(),
                    &token,
                );
                let (status, _, _) = json_response(&app, authenticated).await;
                assert_ne!(status, StatusCode::UNAUTHORIZED, "{method} {uri}");
            }

            let _ = tokio::fs::remove_dir_all(&dir).await;
        }

        /// Snapshots outlive the in-memory session and the server process:
        /// a fresh router on a fresh SessionManager (i.e., a restart with
        /// the same snapshot dir) still lists and serves the files, while a
        /// session with neither presence still 404s.
        #[tokio::test]
        async fn snapshots_survive_session_loss_and_server_restart() {
            let dir = temp_root().await;
            let mut cfg = config_for(None, "", None);
            cfg.snapshot_dir = Some(dir.clone());
            let config = Arc::new(cfg);
            let build = |sessions: Arc<SessionManager>| {
                let state = AppState {
                    snapshot_dir: dir.clone(),
                    config: config.clone(),
                    captures: Arc::new(crate::snapshot::capture::state::CaptureManager::new(
                        sessions.clone(),
                    )),
                    sessions,
                    hostname: "test".to_string(),
                    projects: None,
                    theme_catalog: None,
                    agents: Arc::new(crate::agent::AgentManager::new(
                        crate::config::EngineRegistry::default(),
                        dir.join("agent-runs"),
                    )),
                    lsp: Arc::new(crate::lsp::LspRegistry::default()),
                    vscode: Arc::new(crate::vscode::Manager::new(&Config::test_default())),
                    watch_registry: Arc::new(crate::WatchRegistry::new()),
                };
                app_router(config.clone(), state)
            };

            let app1 = build(SessionManager::new(100, None, None));
            create_test_session(&app1, "", None).await;
            let create = Request::builder()
                .method("POST")
                .uri("/api/sessions/git-test/snapshots?name=persisted")
                .body(Body::empty())
                .unwrap();
            let (status, _, _) = json_response(&app1, create).await;
            assert_eq!(status, StatusCode::CREATED);

            // "Restart": the same dir behind a brand new session manager.
            let app2 = build(SessionManager::new(100, None, None));
            let list = Request::builder()
                .uri("/api/sessions/git-test/snapshots")
                .body(Body::empty())
                .unwrap();
            let (status, json, _) = json_response(&app2, list).await;
            assert_eq!(status, StatusCode::OK);
            assert_eq!(json["snapshots"][0]["name"], "persisted");
            // No live session: deep capture is ineligible with no app.
            assert_eq!(json["deep"]["eligible"], false);
            assert!(json["deep"]["app"].is_null());

            let open = Request::builder()
                .uri("/api/sessions/git-test/snapshots/persisted?download=1")
                .body(Body::empty())
                .unwrap();
            let (status, _, _) = json_response(&app2, open).await;
            assert_eq!(status, StatusCode::OK);

            // Neither live nor on disk: still a plain not-found.
            let gone = Request::builder()
                .uri("/api/sessions/never/snapshots")
                .body(Body::empty())
                .unwrap();
            let (status, _, _) = json_response(&app2, gone).await;
            assert_eq!(status, StatusCode::NOT_FOUND);

            let _ = tokio::fs::remove_dir_all(&dir).await;
        }

        /// Deep capture over the wire: rejected for a plain shell session
        /// (409), rejected while another capture runs (503), accepted as an
        /// async job (202) whose scripted MCP-client engine pages a real
        /// `more` session to a stored multi-screen `deep` snapshot.
        #[cfg(target_os = "linux")]
        #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
        async fn deep_snapshot_route_runs_an_async_capture_job() {
            let has_more = std::process::Command::new("/bin/sh")
                .arg("-c")
                .arg("command -v more")
                .output()
                .map(|output| output.status.success())
                .unwrap_or(false);
            let has_curl = std::process::Command::new("/bin/sh")
                .arg("-c")
                .arg("command -v curl")
                .output()
                .map(|output| output.status.success())
                .unwrap_or(false);
            if !has_more || !has_curl {
                eprintln!("skipping: `more`/`curl` not installed");
                return;
            }

            // The stub engine is a real MCP client over HTTP: serve the
            // router on an ephemeral port so the injected URL is reachable.
            let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
            let port = listener.local_addr().unwrap().port();
            let dir = temp_root().await;
            let mut cfg = config_for(None, "", None);
            cfg.port = port;
            cfg.snapshot_dir = Some(dir.clone());
            cfg.writable = true;
            let config = Arc::new(cfg);
            let sessions = SessionManager::new(100, None, None);

            // Stub capture engine: a scripted MCP client that registers
            // restore, pages until the pager exits, then finishes.
            let script = r#"
call() { curl -s -X POST "$TTYX_CAPTURE_URL" -H "Authorization: Bearer $TTYX_CAPTURE_TOKEN" -H 'content-type: application/json' -d "$1"; }
call '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"set_restore","arguments":{"keys":["q"]}}}' >/dev/null
n=0
while [ "$n" -lt 60 ]; do
  r=$(call '{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"send_keys","arguments":{"keys":["space"]}}}')
  case "$r" in *'"isError":true'*) break;; esac
  n=$((n+1))
done
call '{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"finish","arguments":{}}}' >/dev/null
"#;
            let mut engines = std::collections::BTreeMap::new();
            engines.insert(
                "dsh-capture".to_string(),
                crate::config::EngineTemplate {
                    cmd: "/bin/sh".to_string(),
                    args: vec!["-c".to_string(), script.to_string()],
                    env: std::collections::BTreeMap::new(),
                    prompt_via: crate::config::PromptVia::Stdin,
                    resume_flag: vec![],
                    models: vec![],
                    base_url: None,
                },
            );
            let state = AppState {
                snapshot_dir: dir.clone(),
                config: config.clone(),
                captures: Arc::new(crate::snapshot::capture::state::CaptureManager::new(
                    sessions.clone(),
                )),
                sessions: sessions.clone(),
                hostname: "test".to_string(),
                projects: None,
                theme_catalog: None,
                agents: Arc::new(crate::agent::AgentManager::new(
                    crate::config::EngineRegistry::from_templates(engines),
                    dir.join("agent-runs"),
                )),
                lsp: Arc::new(crate::lsp::LspRegistry::default()),
                vscode: Arc::new(crate::vscode::Manager::new(&Config::test_default())),
                watch_registry: Arc::new(crate::WatchRegistry::new()),
            };
            let app = app_router(config, state);
            let server_app = app.clone();
            tokio::spawn(async move {
                axum::serve(listener, server_app).await.unwrap();
            });

            let spawn = |name: &str, argv: Vec<String>| {
                assert!(sessions.create(name, 80, 24));
                let handle = crate::pty::spawn(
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
            };

            // Plain shell session: deep capture is not eligible.
            spawn("shell", vec!["/bin/sh".to_string()]);
            let deep = Request::builder()
                .method("POST")
                .uri("/api/sessions/shell/snapshots?deep=1")
                .body(Body::empty())
                .unwrap();
            let (status, _, _) = json_response(&app, deep).await;
            assert_eq!(status, StatusCode::CONFLICT);

            // A non-shell foreground app with long content.
            let long_file = dir.join("long.txt");
            std::fs::write(
                &long_file,
                (1..=300)
                    .map(|i| format!("content line {i}"))
                    .collect::<Vec<_>>()
                    .join("\n"),
            )
            .unwrap();
            spawn(
                "pager",
                vec![
                    "/bin/sh".to_string(),
                    "-mc".to_string(),
                    format!("more {}", long_file.display()),
                ],
            );
            tokio::time::timeout(std::time::Duration::from_secs(5), async {
                loop {
                    if crate::snapshot::deep::eligibility(&sessions, "pager", true).eligible {
                        break;
                    }
                    tokio::time::sleep(std::time::Duration::from_millis(20)).await;
                }
            })
            .await
            .expect("pager becomes eligible");

            // A held capture lock turns the request away with 503.
            sessions.with("pager", |s| {
                s.capture_in_progress.store(true, Ordering::SeqCst)
            });
            let busy = Request::builder()
                .method("POST")
                .uri("/api/sessions/pager/snapshots?deep=1")
                .body(Body::empty())
                .unwrap();
            let (status, _, _) = json_response(&app, busy).await;
            assert_eq!(status, StatusCode::SERVICE_UNAVAILABLE);
            sessions.with("pager", |s| {
                s.capture_in_progress.store(false, Ordering::SeqCst)
            });

            // Eligible deep capture: 202 with a job handle, no snapshot yet.
            let create = Request::builder()
                .method("POST")
                .uri("/api/sessions/pager/snapshots?deep=1")
                .body(Body::empty())
                .unwrap();
            let (status, json, _) = json_response(&app, create).await;
            assert_eq!(status, StatusCode::ACCEPTED);
            assert_eq!(json["state"], "running");
            let capture_id = json["captureId"].as_str().unwrap().to_string();
            assert!(json["runId"].as_str().is_some());

            // A second request while the job runs: 503, job undisturbed.
            let again = Request::builder()
                .method("POST")
                .uri("/api/sessions/pager/snapshots?deep=1")
                .body(Body::empty())
                .unwrap();
            let (status, _, _) = json_response(&app, again).await;
            assert_eq!(status, StatusCode::SERVICE_UNAVAILABLE);

            // Poll the list until the job finishes; the snapshot appears
            // without any other transport.
            let name = tokio::time::timeout(std::time::Duration::from_secs(30), async {
                loop {
                    let list = Request::builder()
                        .uri("/api/sessions/pager/snapshots")
                        .body(Body::empty())
                        .unwrap();
                    let (status, json, _) = json_response(&app, list).await;
                    assert_eq!(status, StatusCode::OK);
                    assert_eq!(json["capture"]["captureId"], capture_id);
                    match json["capture"]["state"].as_str() {
                        Some("done") => {
                            break json["capture"]["snapshot"].as_str().unwrap().to_string();
                        }
                        Some("failed") => {
                            panic!("capture failed: {}", json["capture"]["reason"]);
                        }
                        _ => {}
                    }
                    tokio::time::sleep(std::time::Duration::from_millis(100)).await;
                }
            })
            .await
            .expect("capture job finishes within 30s");

            let html = std::fs::read_to_string(dir.join("pager").join(format!("{name}.html")))
                .expect("deep snapshot written");
            assert!(html.contains(r#"<meta name="ttyx-snapshot:type" content="deep">"#));
            assert!(html.contains("content line 1"));
            assert!(html.contains("content line 100"));
            assert!(html.contains("content line 250"));

            let list = Request::builder()
                .uri("/api/sessions/pager/snapshots")
                .body(Body::empty())
                .unwrap();
            let (status, json, _) = json_response(&app, list).await;
            assert_eq!(status, StatusCode::OK);
            assert_eq!(json["snapshots"][0]["type"], "deep");

            let _ = tokio::fs::remove_dir_all(&dir).await;
        }

        /// A capture agent that exits without finishing surfaces as a failed
        /// capture with its reason in the list response, and no snapshot.
        #[cfg(target_os = "linux")]
        #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
        async fn deep_snapshot_route_reports_failed_capture() {
            let has_more = std::process::Command::new("/bin/sh")
                .arg("-c")
                .arg("command -v more")
                .output()
                .map(|output| output.status.success())
                .unwrap_or(false);
            if !has_more {
                eprintln!("skipping: `more` not installed");
                return;
            }
            let dir = temp_root().await;
            let mut cfg = config_for(None, "", None);
            cfg.snapshot_dir = Some(dir.clone());
            cfg.writable = true;
            let config = Arc::new(cfg);
            let sessions = SessionManager::new(100, None, None);
            let mut engines = std::collections::BTreeMap::new();
            engines.insert(
                "dsh-capture".to_string(),
                crate::config::EngineTemplate {
                    cmd: "/bin/sh".to_string(),
                    args: vec!["-c".to_string(), "printf 'leaving early'".to_string()],
                    env: std::collections::BTreeMap::new(),
                    prompt_via: crate::config::PromptVia::Stdin,
                    resume_flag: vec![],
                    models: vec![],
                    base_url: None,
                },
            );
            let state = AppState {
                snapshot_dir: dir.clone(),
                config: config.clone(),
                captures: Arc::new(crate::snapshot::capture::state::CaptureManager::new(
                    sessions.clone(),
                )),
                sessions: sessions.clone(),
                hostname: "test".to_string(),
                projects: None,
                theme_catalog: None,
                agents: Arc::new(crate::agent::AgentManager::new(
                    crate::config::EngineRegistry::from_templates(engines),
                    dir.join("agent-runs"),
                )),
                lsp: Arc::new(crate::lsp::LspRegistry::default()),
                vscode: Arc::new(crate::vscode::Manager::new(&Config::test_default())),
                watch_registry: Arc::new(crate::WatchRegistry::new()),
            };
            let app = app_router(config, state);

            assert!(sessions.create("pager", 80, 24));
            let long_file = dir.join("long.txt");
            std::fs::write(
                &long_file,
                (1..=300)
                    .map(|i| format!("content line {i}"))
                    .collect::<Vec<_>>()
                    .join("\n"),
            )
            .unwrap();
            let handle = crate::pty::spawn(
                "pager".to_string(),
                vec![
                    "/bin/sh".to_string(),
                    "-mc".to_string(),
                    format!("more {}", long_file.display()),
                ],
                None,
                "xterm-256color".to_string(),
                80,
                24,
                sessions.clone(),
                15,
            )
            .expect("spawn");
            sessions.with("pager", |s| s.pty = Some(Arc::new(handle)));
            tokio::time::timeout(std::time::Duration::from_secs(5), async {
                loop {
                    if crate::snapshot::deep::eligibility(&sessions, "pager", true).eligible {
                        break;
                    }
                    tokio::time::sleep(std::time::Duration::from_millis(20)).await;
                }
            })
            .await
            .expect("pager becomes eligible");

            let create = Request::builder()
                .method("POST")
                .uri("/api/sessions/pager/snapshots?deep=1")
                .body(Body::empty())
                .unwrap();
            let (status, _, _) = json_response(&app, create).await;
            assert_eq!(status, StatusCode::ACCEPTED);

            tokio::time::timeout(std::time::Duration::from_secs(15), async {
                loop {
                    let list = Request::builder()
                        .uri("/api/sessions/pager/snapshots")
                        .body(Body::empty())
                        .unwrap();
                    let (_, json, _) = json_response(&app, list).await;
                    if json["capture"]["state"] == "failed" {
                        assert_eq!(
                            json["capture"]["reason"],
                            "agent run exited without finishing"
                        );
                        assert!(json["snapshots"].as_array().unwrap().is_empty());
                        break;
                    }
                    tokio::time::sleep(std::time::Duration::from_millis(50)).await;
                }
            })
            .await
            .expect("failed capture reported");

            // The lock is free again (the pager is still foreground).
            let again = Request::builder()
                .method("POST")
                .uri("/api/sessions/pager/snapshots?deep=1")
                .body(Body::empty())
                .unwrap();
            let (status, _, _) = json_response(&app, again).await;
            assert_eq!(status, StatusCode::ACCEPTED);

            let _ = tokio::fs::remove_dir_all(&dir).await;
        }
    }

    mod theme_catalog_routes {
        use super::*;
        use crate::theme_service::{write_fixture_catalog, FIXTURE_PNG};

        /// Build the app with the fixture catalog registered under
        /// `base`; returns the app, the catalog dir, and the auth token.
        async fn catalog_app(
            base: &str,
            credential: Option<&str>,
        ) -> (Router, PathBuf, Option<String>) {
            let dir = temp_root().await;
            write_fixture_catalog(&dir).await;
            let mut config = config_for(None, base, credential);
            config.themes_dir = Some(dir.clone());
            let token = config.encoded_credential();
            let app = build_app(config).await.unwrap();
            (app, dir, token)
        }

        /// Build the app pointing at a catalog directory that does not
        /// exist: the catalog registers as absent, the app still works.
        async fn no_catalog_app(base: &str, credential: Option<&str>) -> (Router, Option<String>) {
            let mut config = config_for(None, base, credential);
            config.themes_dir = Some(PathBuf::from("/nonexistent/ttyx-test-catalog"));
            let token = config.encoded_credential();
            let app = build_app(config).await.unwrap();
            (app, token)
        }

        #[tokio::test]
        async fn appearance_routes_serve_both_catalog_documents() {
            let (app, dir, _) = catalog_app("", None).await;

            let themes = Request::builder()
                .uri("/api/appearance/themes")
                .body(Body::empty())
                .unwrap();
            let (status, json, _) = json_response(&app, themes).await;
            assert_eq!(status, StatusCode::OK);
            assert_eq!(json["version"], 1);
            assert_eq!(json["defaultThemeId"], "fixture-default");
            let themes = json["themes"].as_array().unwrap();
            assert_eq!(themes.len(), 2);
            assert_eq!(themes[0]["id"], "fixture-default");
            // Variants, chrome tokens, and terminal palette all ship.
            let dark = &themes[1]["variants"]["dark"];
            assert_eq!(dark["tokens"]["--background"], "#121212");
            assert_eq!(dark["terminal"]["ansi"].as_array().unwrap().len(), 16);
            assert!(themes[1]["variants"]["light"].is_null());

            let icon_themes = Request::builder()
                .uri("/api/appearance/icon-themes")
                .body(Body::empty())
                .unwrap();
            let (status, json, _) = json_response(&app, icon_themes).await;
            assert_eq!(status, StatusCode::OK);
            assert_eq!(json["defaultIconThemeId"], "fixture-icons");
            let icon_themes = json["iconThemes"].as_array().unwrap();
            assert_eq!(icon_themes.len(), 1);
            assert_eq!(icon_themes[0]["glyphs"]["rust"]["asset"], "rust.png");
            assert_eq!(icon_themes[0]["fileExtensions"]["rs"], "rust");

            let _ = tokio::fs::remove_dir_all(&dir).await;
        }

        #[tokio::test]
        async fn appearance_routes_answer_503_with_code_without_a_catalog() {
            let (app, _) = no_catalog_app("", None).await;

            for uri in [
                "/api/appearance/themes",
                "/api/appearance/icon-themes",
                "/api/appearance/icons/fixture-icons/rust",
            ] {
                let request = Request::builder().uri(uri).body(Body::empty()).unwrap();
                let (status, json, _) = json_response(&app, request).await;
                assert_eq!(status, StatusCode::SERVICE_UNAVAILABLE, "{uri}");
                assert_eq!(json["code"], "theme_catalog_unavailable", "{uri}");
            }
        }

        #[cfg(target_os = "linux")]
        #[tokio::test]
        async fn missing_catalog_leaves_the_rest_of_the_server_working() {
            let (app, _) = no_catalog_app("", None).await;

            let request = Request::builder()
                .uri("/api/sessions/processes")
                .body(Body::empty())
                .unwrap();
            let (status, json, _) = json_response(&app, request).await;
            assert_eq!(status, StatusCode::OK);
            assert_eq!(json["state"], "ready");

            create_test_session(&app, "", None).await;
            let request = Request::builder()
                .uri("/api/sessions/processes")
                .body(Body::empty())
                .unwrap();
            let (status, json, _) = json_response(&app, request).await;
            assert_eq!(status, StatusCode::OK);
            assert_eq!(json["sessions"].as_array().unwrap().len(), 1);
        }

        #[tokio::test]
        async fn icon_asset_route_serves_svg_and_png_with_immutable_cache() {
            let (app, dir, _) = catalog_app("", None).await;

            let svg = Request::builder()
                .uri("/api/appearance/icons/fixture-icons/file")
                .body(Body::empty())
                .unwrap();
            let response = app.clone().oneshot(svg).await.unwrap();
            assert_eq!(response.status(), StatusCode::OK);
            assert_eq!(response.headers()["content-type"], "image/svg+xml");
            assert_eq!(
                response.headers()["cache-control"],
                "public, max-age=31536000, immutable"
            );
            let body = axum::body::to_bytes(response.into_body(), usize::MAX)
                .await
                .unwrap();
            assert!(String::from_utf8_lossy(&body).contains("<svg"));

            let png = Request::builder()
                .uri("/api/appearance/icons/fixture-icons/rust")
                .body(Body::empty())
                .unwrap();
            let response = app.clone().oneshot(png).await.unwrap();
            assert_eq!(response.status(), StatusCode::OK);
            assert_eq!(response.headers()["content-type"], "image/png");
            assert_eq!(
                response.headers()["cache-control"],
                "public, max-age=31536000, immutable"
            );
            let body = axum::body::to_bytes(response.into_body(), usize::MAX)
                .await
                .unwrap();
            assert_eq!(body.as_ref(), FIXTURE_PNG);

            let _ = tokio::fs::remove_dir_all(&dir).await;
        }

        #[tokio::test]
        async fn icon_asset_route_404s_unknown_theme_or_glyph() {
            let (app, dir, _) = catalog_app("", None).await;

            for uri in [
                "/api/appearance/icons/ghost-theme/rust",
                "/api/appearance/icons/fixture-icons/ghost",
            ] {
                let request = Request::builder().uri(uri).body(Body::empty()).unwrap();
                let response = app.clone().oneshot(request).await.unwrap();
                assert_eq!(response.status(), StatusCode::NOT_FOUND, "{uri}");
                let body = axum::body::to_bytes(response.into_body(), usize::MAX)
                    .await
                    .unwrap();
                assert!(body.is_empty(), "{uri}: never an empty success body");
            }

            let _ = tokio::fs::remove_dir_all(&dir).await;
        }

        #[tokio::test]
        async fn icon_asset_route_never_escapes_the_catalog_on_disk() {
            let (app, dir, _) = catalog_app("", None).await;
            // A secret file next to the catalog that a traversal would reach
            // if raw user input were ever joined to disk.
            tokio::fs::write(dir.join("secret.txt"), b"top-secret")
                .await
                .unwrap();

            for glyph in ["..%2Fsecret", "..%5Csecret", "a%2Fb", "%2e%2e"] {
                let uri = format!("/api/appearance/icons/fixture-icons/{glyph}");
                let request = Request::builder().uri(&uri).body(Body::empty()).unwrap();
                let response = app.clone().oneshot(request).await.unwrap();
                assert!(
                    response.status() == StatusCode::NOT_FOUND
                        || response.status() == StatusCode::BAD_REQUEST,
                    "{uri}: {}",
                    response.status()
                );
                let body = axum::body::to_bytes(response.into_body(), usize::MAX)
                    .await
                    .unwrap();
                assert!(
                    !String::from_utf8_lossy(&body).contains("top-secret"),
                    "{uri} must never reach files outside icons/<theme>/"
                );
            }

            let _ = tokio::fs::remove_dir_all(&dir).await;
        }

        #[tokio::test]
        async fn appearance_routes_require_authentication_at_a_base_path() {
            let (app, dir, token) = catalog_app("/mounted", Some("user:pass")).await;
            let token = token.unwrap();

            for uri in [
                "/mounted/api/appearance/themes",
                "/mounted/api/appearance/icon-themes",
                "/mounted/api/appearance/icons/fixture-icons/rust",
            ] {
                let unauthenticated = Request::builder().uri(uri).body(Body::empty()).unwrap();
                assert_eq!(
                    app.clone().oneshot(unauthenticated).await.unwrap().status(),
                    StatusCode::UNAUTHORIZED,
                    "{uri}"
                );
                let wrong = Request::builder()
                    .uri(uri)
                    .header(header::AUTHORIZATION, "Basic dXNlcjp3cm9uZw==")
                    .body(Body::empty())
                    .unwrap();
                assert_eq!(
                    app.clone().oneshot(wrong).await.unwrap().status(),
                    StatusCode::UNAUTHORIZED,
                    "{uri}"
                );
                let authenticated = Request::builder()
                    .uri(uri)
                    .header(header::AUTHORIZATION, format!("Basic {token}"))
                    .body(Body::empty())
                    .unwrap();
                assert_eq!(
                    app.clone().oneshot(authenticated).await.unwrap().status(),
                    StatusCode::OK,
                    "{uri}"
                );
            }

            // The routes live under the configured base path only.
            let outside_base = Request::builder()
                .uri("/api/appearance/themes")
                .header(header::AUTHORIZATION, format!("Basic {token}"))
                .body(Body::empty())
                .unwrap();
            assert_eq!(
                app.clone().oneshot(outside_base).await.unwrap().status(),
                StatusCode::NOT_FOUND
            );

            let _ = tokio::fs::remove_dir_all(&dir).await;
        }
    }
}

fn origins_match(origin: &str, host: &str) -> bool {
    let addr = origin
        .trim_start_matches("https://")
        .trim_start_matches("http://");
    // Strip default ports from the origin.
    let addr = addr.trim_end_matches(":80").trim_end_matches(":443");
    // Strip any trailing port from the host (e.g. "localhost:3080").
    let host = host.rsplit_once(':').map(|(h, _)| h).unwrap_or(host);
    // Also strip any non-default port from the origin so both sides are port-less.
    let addr = addr.rsplit_once(':').map(|(a, _)| a).unwrap_or(addr);
    addr.eq_ignore_ascii_case(host)
}

#[cfg(test)]
mod origin_tests {
    use super::origins_match;

    #[test]
    fn exact_match() {
        assert!(origins_match("http://example.com", "example.com"));
        assert!(origins_match("https://example.com", "example.com"));
    }

    #[test]
    fn case_insensitive() {
        assert!(origins_match("http://Example.COM", "example.com"));
        assert!(origins_match("http://example.com", "EXAMPLE.COM"));
    }

    #[test]
    fn strips_default_ports() {
        assert!(origins_match("http://example.com:80", "example.com"));
        assert!(origins_match("https://example.com:443", "example.com"));
    }

    #[test]
    fn host_with_port() {
        // Host may carry a port (e.g. "localhost:3080"); strip it for comparison.
        assert!(origins_match("http://localhost:3080", "localhost:3080"));
        assert!(origins_match("http://example.com:8080", "example.com:9090"));
    }

    #[test]
    fn mismatch() {
        assert!(!origins_match("http://example.com", "other.com"));
        assert!(!origins_match("https://evil.com", "example.com"));
    }
}

const BUILTIN_INDEX: &str = r#"<!DOCTYPE html>
<html>
<head><title>ttyd</title></head>
<body><p>ttyd is running. Connect a ttyd-compatible frontend to this server.</p></body>
</html>
"#;

fn relative_watch_log_dir(file_root: Option<&std::path::Path>, file_path: &str) -> Option<String> {
    let file_root = file_root?;

    let absolute_root = if file_root.is_absolute() {
        file_root.to_path_buf()
    } else {
        std::env::current_dir().ok()?.join(file_root)
    };
    let absolute_root = std::fs::canonicalize(&absolute_root).unwrap_or(absolute_root);

    let log_path = std::path::Path::new(file_path);
    let absolute_log = if log_path.is_absolute() {
        log_path.to_path_buf()
    } else {
        std::env::current_dir().ok()?.join(log_path)
    };

    let relative = absolute_log.strip_prefix(&absolute_root).ok()?;
    let parent = relative.parent()?;
    let parent = parent.to_string_lossy().replace('\\', "/");
    (!parent.is_empty()).then_some(format!("{parent}/"))
}

#[cfg(test)]
mod log_option_tests {
    use super::{log_file_path, parse_log_option};

    /// A Windows drive letter is part of the path: the colon must not split
    /// the value into a level and a file.
    #[test]
    fn windows_drive_letter_path_is_a_file() {
        let spec = parse_log_option(r"C:\logs\ttyx.log");
        assert_eq!(spec.filter, "info");
        assert_eq!(spec.file, Some(r"C:\logs\ttyx.log"));
    }

    #[test]
    fn windows_drive_letter_path_with_forward_slashes_is_a_file() {
        let spec = parse_log_option("D:/logs/ttyx.log");
        assert_eq!(spec.filter, "info");
        assert_eq!(spec.file, Some("D:/logs/ttyx.log"));
    }

    /// An explicit level still wins, and the drive letter stays in the file.
    #[test]
    fn level_prefixed_windows_path_keeps_the_drive_letter() {
        let spec = parse_log_option(r"info:C:\logs\ttyx.log");
        assert_eq!(spec.filter, "info");
        assert_eq!(spec.file, Some(r"C:\logs\ttyx.log"));
    }

    #[test]
    fn level_and_posix_file() {
        let spec = parse_log_option("info:/var/log/ttyx.log");
        assert_eq!(spec.filter, "info");
        assert_eq!(spec.file, Some("/var/log/ttyx.log"));
    }

    #[test]
    fn bare_path_implies_info() {
        let spec = parse_log_option("/var/log/ttyx.log");
        assert_eq!(spec.filter, "info");
        assert_eq!(spec.file, Some("/var/log/ttyx.log"));
    }

    #[test]
    fn level_only_has_no_file() {
        let spec = parse_log_option("debug");
        assert_eq!(spec.filter, "debug");
        assert_eq!(spec.file, None);
    }

    /// The file helper the watcher pruning uses must report the whole path.
    #[test]
    fn log_file_path_keeps_the_drive_letter() {
        assert_eq!(
            log_file_path(Some(r"C:\logs\ttyx.log")),
            Some(r"C:\logs\ttyx.log")
        );
        assert_eq!(
            log_file_path(Some("info:/var/log/ttyx.log")),
            Some("/var/log/ttyx.log")
        );
        assert_eq!(log_file_path(Some("debug")), None);
        assert_eq!(log_file_path(None), None);
    }
}
