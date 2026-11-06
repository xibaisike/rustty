mod server;

use std::{path::{Path, PathBuf}, sync::Arc};

use serde::Serialize;
use tauri::{Manager, WebviewWindowBuilder};

use server::ServerManager;

/// Repository-relative path anchored at build time (`src-tauri`'s parent).
fn repo_path(relative: &str) -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .expect("src-tauri lives inside the project root")
        .join(relative)
}

/// The server the desktop shell starts. Paths are dev-time anchored at the
/// repository root: the catalog is loaded from `build-in/catalog` and the
/// static dir keeps the same server usable from a browser tab. A missing
/// catalog or build never blocks startup — the appearance routes answer 503
/// `theme_catalog_unavailable` and the index falls back to the built-in shell.
fn desktop_config(app: &tauri::AppHandle, port: u16) -> tty_rust::Config {
    tty_rust::Config {
        port,
        // The webview calls this server cross-origin over loopback; nothing
        // outside the machine needs to reach a server started from Settings.
        interface: Some("127.0.0.1".to_string()),
        credential: None,
        auth_header: None,
        signal: 1,
        cwd: None,
        url_arg: false,
        writable: true,
        terminal_type: "xterm-256color".to_string(),
        client_options: vec![],
        check_origin: false,
        agent_home: None,
        editor_path: None,
        max_clients: 0,
        once: false,
        exit_no_conn: false,
        scrollback_lines: 1000,
        static_dir: Some(
            repo_path("packages/app/dist")
                .to_string_lossy()
                .into_owned(),
        ),
        index: Some(
            repo_path("packages/app/dist/index.html")
                .to_string_lossy()
                .into_owned(),
        ),
        file_root: app.path().home_dir().ok(),
        file_text_limit: 2 * 1024 * 1024,
        file_upload_limit: 100 * 1024 * 1024,
        base_path: String::new(),
        // Desktop mode adds CORS for the Tauri asset origin that serves the UI.
        desktop: true,
        ping_interval: 5,
        ssl: false,
        ssl_cert: None,
        ssl_key: None,
        debug: 3,
        // None = platform default ($XDG_DATA_HOME/ttyx/snapshots layout).
        snapshot_dir: None,
        // Desktop ships without an engines registry file for now:
        // None = empty registry (agent-run endpoints stay mounted and reject
        // every engine name).
        engines_config: None,
        // Desktop ships without an LSP preset registry for now: None = empty
        // registry (LSP routes stay mounted, catalog empty, spawns rejected).
        lsp_config: None,
        // Test-only seam (`--arg(skip)` in the server crate); the desktop shell
        // always uses the real PATH.
        lsp_detect_path: None,
        // None = platform default ($XDG_DATA_HOME/ttyx/agent-runs).
        agent_log_dir: None,
        themes_dir: Some(repo_path("build-in/catalog")),
        command: vec![],
    }
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct ServerStatus {
    running: bool,
    port: u16,
    address: String,
}

fn status_of(manager: &ServerManager) -> ServerStatus {
    match manager.status() {
        Some(port) => ServerStatus {
            running: true,
            port,
            address: format!("127.0.0.1:{port}"),
        },
        None => ServerStatus {
            running: false,
            port: 0,
            address: String::new(),
        },
    }
}

#[tauri::command]
fn server_status(state: tauri::State<'_, Arc<ServerManager>>) -> ServerStatus {
    status_of(state.inner())
}

#[tauri::command]
async fn server_start(
    app: tauri::AppHandle,
    state: tauri::State<'_, Arc<ServerManager>>,
    port: u16,
) -> Result<ServerStatus, String> {
    if port == 0 {
        return Err("Choose a port between 1 and 65535".to_string());
    }

    let manager = state.inner().clone();
    let config = desktop_config(&app, port);
    let bound = tauri::async_runtime::spawn_blocking(move || manager.start(config))
        .await
        .map_err(|error| format!("server task failed: {error}"))??;

    Ok(ServerStatus {
        running: true,
        port: bound,
        address: format!("127.0.0.1:{bound}"),
    })
}

#[tauri::command]
async fn server_stop(state: tauri::State<'_, Arc<ServerManager>>) -> Result<(), String> {
    let manager = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || manager.stop())
        .await
        .map_err(|error| format!("server task failed: {error}"))?
}

fn main() {
    tauri::Builder::default()
        .manage(Arc::new(ServerManager::default()))
        .invoke_handler(tauri::generate_handler![
            server_status,
            server_start,
            server_stop
        ])
        .setup(move |app| {
            // The window loads the bundled frontend, so it is created straight
            // away: a missing or stopped server never blocks the UI.
            let window_config = app
                .config()
                .app
                .windows
                .iter()
                .find(|w| w.label == "main")
                .cloned()
                .ok_or("missing `main` window config in tauri.conf.json")?;
            WebviewWindowBuilder::from_config(app.handle(), &window_config)?.build()?;
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
