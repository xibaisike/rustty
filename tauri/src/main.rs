mod server;

use std::{
    path::{Path, PathBuf},
    sync::Arc,
};

use serde::Serialize;
use tauri::{Manager, WebviewWindowBuilder};

use server::ServerManager;

/// Repository-relative path anchored at build time (`tauri`'s parent).
fn repo_path(relative: &str) -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .expect("tauri lives inside the project root")
        .join(relative)
}

/// Resolve a bundled resource, preferring the Tauri resource dir populated by
/// `tauri dev`/`tauri build`. Plain `cargo run` leaves that dir empty, so dev
/// builds fall back to the repo checkout; release builds never do, because the
/// fallback is anchored at the compile-time `CARGO_MANIFEST_DIR`, which is
/// meaningless on any other machine. `None` when neither location exists, so
/// the server keeps its defaults instead of a dangling path.
fn bundled_path(app: &tauri::AppHandle, name: &str, repo_relative: &str) -> Option<PathBuf> {
    if let Ok(dir) = app.path().resource_dir() {
        let candidate = dir.join(name);
        if candidate.exists() {
            return Some(candidate);
        }
    }
    if !cfg!(dev) {
        return None;
    }
    let repo = repo_path(repo_relative);
    repo.exists().then_some(repo)
}

/// The `--log` value the desktop server logs with: `info` level, written to a
/// file under the app log directory (falling back to the system temp
/// directory). A packaged app has no terminal to print to, so the file is the
/// only durable trace of a server run.
///
/// The `level:file` form is used deliberately: the server splits the value at
/// the first `:`, so a bare Windows path (`C:\...`) would be read as a level
/// and the `level:` prefix keeps the drive letter inside the file part.
fn desktop_log_option(app: &tauri::AppHandle) -> String {
    let dir = app
        .path()
        .app_log_dir()
        .unwrap_or_else(|_| std::env::temp_dir().join("rustty"));
    log_option_in(&dir)
}

/// The log writer creates the file but not its parent directory, so the
/// directory is created here; when that fails the file falls back to the temp
/// directory itself, which always exists.
fn log_option_in(dir: &Path) -> String {
    if std::fs::create_dir_all(dir).is_ok() {
        format!("info:{}", dir.join("desktop.log").display())
    } else {
        format!(
            "info:{}",
            std::env::temp_dir().join("rustty-desktop.log").display()
        )
    }
}

/// The VS Code package the desktop shell hands to the server: the bundled
/// artifact when it was staged, and in a development build the repository
/// checkout. `None` when neither carries a launcher, so a build without the
/// artifact leaves the backend unavailable instead of failing to start.
fn vscode_package(app: &tauri::AppHandle) -> Option<PathBuf> {
    let mut candidates = Vec::new();
    if let Some(package) = bundled_path(app, "vscode", "vscode-artifact") {
        candidates.push(package);
    }
    if cfg!(dev) {
        candidates.push(repo_path("packages/vscode"));
    }
    candidates
        .into_iter()
        .find(|package| package.join("server").join("server.mjs").is_file())
}

/// The Node.js binary staged inside the artifact beside the worker. A
/// development checkout has none, so the supervisor keeps using `node` from
/// `PATH` there.
fn vscode_node_binary(package: &Path) -> Option<PathBuf> {
    let binary = if cfg!(windows) { "node.exe" } else { "node" };
    let path = package.join("runtime").join("node").join(binary);
    path.is_file().then_some(path)
}

/// The server the desktop shell starts. The appearance catalog and the LSP
/// preset registry come from bundled resources (`catalog/` and
/// `config.json`), falling back to the repository copies when running
/// unpackaged; the static dir keeps the same server usable from a browser
/// tab. A missing catalog or build never blocks startup — the appearance
/// routes answer 503 `theme_catalog_unavailable` and the index falls back to
/// the built-in shell.
fn desktop_config(app: &tauri::AppHandle, port: u16) -> tty_rust::Config {
    let vscode = vscode_package(app);
    let vscode_node = vscode.as_deref().and_then(vscode_node_binary);
    let data_dir = app.path().app_data_dir().ok();
    let data_path = |leaf: &str| data_dir.as_ref().map(|dir| dir.join(leaf));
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
        projects_parent: None,
        ignore_pattern: None,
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
        // The desktop shell logs at `info` into the platform app log dir:
        // a packaged app has no console, so the log file is the only trace
        // of a server run.
        log: Some(desktop_log_option(app)),
        // Desktop state lives under the platform app data dir (XDG data home
        // on Linux, Application Support on macOS, %APPDATA% on Windows).
        snapshot_dir: data_path("snapshots"),
        // Desktop ships without an engines registry file: None = empty
        // registry (agent-run endpoints stay mounted and reject every engine
        // name).
        engines_config: None,
        // The bundled `config.json` supplies the LSP preset registry (its `lsp`
        // key); the loader ignores the document's other keys.
        lsp_config: bundled_path(app, "config.json", "config.json"),
        // Test-only seam (`--arg(skip)` in the server crate); the desktop shell
        // always uses the real PATH.
        lsp_detect_path: None,
        agent_log_dir: data_path("agent-runs"),
        // Bundled appearance catalog; the repo copy keeps `cargo run` working.
        themes_dir: bundled_path(app, "catalog", "build-in/catalog"),
        vscode_server: vscode,
        vscode_node,
        vscode_extensions_dir: data_path("extensions"),
        vscode_user_data_dir: data_path("data"),
        vscode_vsix_dir: data_path("vsix"),
        vscode_server_port: 0,
        vscode_lsp_port: 0,
        // The desktop shell never hosts extensions in a browser extension
        // host, and the gallery reads the default Open VSX registry.
        browser_extension_host: false,
        vscode_gallery_url: tty_rust::DEFAULT_GALLERY_URL.to_string(),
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

#[cfg(test)]
mod tests {
    use super::*;

    /// The server splits `--log` at the first `:`, so the option must carry the
    /// level as a prefix and the file path behind it — a bare path would be
    /// read as a level on Windows (`C:\...`).
    #[test]
    fn log_option_is_info_level_with_a_file_inside_the_given_directory() {
        let dir = std::env::temp_dir()
            .join(format!("rustty-log-test-{}", std::process::id()))
            .join("logs");
        let option = log_option_in(&dir);
        let (level, file) = option.split_once(':').expect("`level:file` form");
        assert_eq!(level, "info");

        let path = Path::new(file);
        assert_eq!(path.file_name().unwrap(), "desktop.log");
        assert!(path.starts_with(&dir), "{path:?} must live under {dir:?}");
        assert!(
            path.parent().unwrap().is_dir(),
            "the log directory must exist before the server opens the file"
        );
        let _ = std::fs::remove_dir_all(std::env::temp_dir().join(format!(
            "rustty-log-test-{}",
            std::process::id()
        )));
    }
}
