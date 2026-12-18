use super::{builtin_extensions_dir, ServerState, BUILTIN_ROOT, GLOBAL_ROOT};
use crate::{AppState, Config};
use serde_json::Value;
use std::path::{Path, PathBuf};
use std::time::Duration;
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::TcpStream,
    time::timeout,
};

/// The launcher's own route that answers the runtime's extension scan.
const SCAN_ROUTE: &str = "/scan-extensions";

/// The launcher bounds each step of a scan (connect, handshake, scanner
/// startup), so the proxy waits a little longer than those bounds add up to.
const SCAN_TIMEOUT: Duration = Duration::from_secs(60);

/// A scan is extension metadata, never file content; this bounds what a
/// misbehaving child can make the proxy hold.
const SCAN_LIMIT: u64 = 16 * 1024 * 1024;

/// The runtime's own scan — its remote authority and one description per
/// scanned extension. Only a running server is asked, and only for the scan:
/// no extension-host session is started.
pub(crate) async fn scan(state: &AppState) -> Result<Value, String> {
    let status = state.vscode.status();
    match status.state {
        ServerState::Running => {}
        ServerState::NotConfigured => return Err("vscode_not_configured".into()),
        other => return Err(format!("the VS Code server is not running ({other:?})")),
    }
    let Some(base_url) = status.base_url.clone() else {
        return Err("the VS Code server reports no address to scan".into());
    };
    let (code, body) = timeout(SCAN_TIMEOUT, fetch(&base_url))
        .await
        .map_err(|_| "the extension scan timed out".to_string())??;
    if code != 200 {
        let reason = serde_json::from_slice::<Value>(&body)
            .ok()
            .and_then(|answer| {
                answer
                    .get("message")
                    .and_then(Value::as_str)
                    .map(str::to_string)
            })
            .unwrap_or_else(|| format!("the server answered {code}"));
        return Err(format!("the extension scan failed: {reason}"));
    }
    let scan: Value = serde_json::from_slice(&body)
        .map_err(|error| format!("the VS Code server answered an unreadable scan: {error}"))?;
    let object = scan
        .as_object()
        .ok_or("the VS Code server answered a scan that is not an object")?;
    if !object.get("authority").is_some_and(Value::is_string)
        || !object.get("extensions").is_some_and(Value::is_array)
    {
        return Err(
            "the VS Code server answered a scan without its authority and extensions".into(),
        );
    }
    // The route answers the authority and the extensions alone: the runtime's
    // environment data describes the server's own paths, which the client has
    // no use for.
    let mut extensions = object["extensions"].clone();
    rooted(&mut extensions, &roots(&state.config).await);
    Ok(serde_json::json!({
        "authority": object["authority"].clone(),
        "extensions": extensions,
    }))
}

/// A root the scan's extension locations are addressed under: the marker the
/// resource route resolves it by, and the paths the root may be written as.
struct Root {
    marker: &'static str,
    /// Each form of the root, with the separator that follows it.
    prefixes: Vec<String>,
}

impl Root {
    /// The path beneath the root, when the root holds it.
    fn under<'a>(&self, path: &'a str) -> Option<&'a str> {
        self.prefixes
            .iter()
            .find_map(|prefix| path.strip_prefix(prefix.as_str()))
    }
}

/// The roots the scan's locations are addressed under: the built-in
/// extensions the runtime ships and the operator-installed ones.
async fn roots(config: &Config) -> Vec<Root> {
    let mut roots = Vec::new();
    if let Some(builtin) = builtin_extensions_dir(config) {
        roots.push(Root {
            marker: BUILTIN_ROOT,
            prefixes: prefixes_of(&builtin).await,
        });
    }
    roots.push(Root {
        marker: GLOBAL_ROOT,
        prefixes: prefixes_of(&config.vscode_extensions_dir()).await,
    });
    roots
}

/// The forms a directory may be written as: the one configured and the one it
/// resolves to on disk.
async fn prefixes_of(directory: &Path) -> Vec<String> {
    let mut prefixes = vec![prefix_of(directory)];
    if let Ok(canonical) = tokio::fs::canonicalize(directory).await {
        let canonical = prefix_of(&canonical);
        if !prefixes.contains(&canonical) {
            prefixes.push(canonical);
        }
    }
    prefixes
}

fn prefix_of(directory: &Path) -> String {
    let text = directory.to_string_lossy().into_owned();
    format!("{}/", text.trim_end_matches('/'))
}

/// The scan's extension locations as the resource route addresses them: an
/// absolute path under one of the roots becomes that root's marker and the
/// path beneath it, so a client addresses either root without knowing where
/// the extension lives. A location no root holds keeps the path the runtime
/// reported.
fn rooted(extensions: &mut Value, roots: &[Root]) {
    let Some(descriptions) = extensions.as_array_mut() else {
        return;
    };
    for description in descriptions {
        let Some(location) = description
            .get_mut("extensionLocation")
            .and_then(Value::as_object_mut)
        else {
            continue;
        };
        let Some(path) = location.get_mut("path").and_then(|path| path.as_str()) else {
            continue;
        };
        let reported = path.to_string();
        let Some((marker, rest)) = roots
            .iter()
            .find_map(|root| root.under(&reported).map(|rest| (root.marker, rest)))
        else {
            continue;
        };
        let replaced = format!("{marker}/{rest}");
        if let Some(path) = location.get_mut("path") {
            *path = Value::String(replaced);
        }
    }
}

async fn fetch(base_url: &str) -> Result<(u16, Vec<u8>), String> {
    let (host, port) = address(base_url)?;
    let mut socket = TcpStream::connect((host.as_str(), port))
        .await
        .map_err(|error| format!("cannot reach the VS Code server: {error}"))?;
    let request = format!(
        "GET {SCAN_ROUTE} HTTP/1.1\r\nHost: {host}:{port}\r\nAccept: application/json\r\nConnection: close\r\n\r\n"
    );
    socket
        .write_all(request.as_bytes())
        .await
        .map_err(|error| format!("cannot request the extension scan: {error}"))?;
    let mut raw = Vec::new();
    socket
        .take(SCAN_LIMIT)
        .read_to_end(&mut raw)
        .await
        .map_err(|error| format!("cannot read the extension scan: {error}"))?;
    response(&raw)
}

fn address(base_url: &str) -> Result<(String, u16), String> {
    let unsupported = || format!("unsupported VS Code server address: {base_url}");
    let authority = base_url.strip_prefix("http://").ok_or_else(unsupported)?;
    let (host, port) = authority.rsplit_once(':').ok_or_else(unsupported)?;
    let port = port.parse::<u16>().map_err(|_| unsupported())?;
    Ok((host.to_string(), port))
}

fn response(raw: &[u8]) -> Result<(u16, Vec<u8>), String> {
    let split = raw
        .windows(4)
        .position(|window| window == b"\r\n\r\n")
        .ok_or("the VS Code server answered no headers")?;
    let head = String::from_utf8_lossy(&raw[..split]).to_string();
    let mut lines = head.split("\r\n");
    let status = lines.next().unwrap_or_default();
    let code = status
        .split_ascii_whitespace()
        .nth(1)
        .and_then(|code| code.parse::<u16>().ok())
        .ok_or_else(|| format!("the VS Code server answered an unreadable status: {status}"))?;
    let chunked = lines.any(|line| {
        let (name, value) = line.split_once(':').unwrap_or((line, ""));
        name.trim().eq_ignore_ascii_case("transfer-encoding")
            && value.to_ascii_lowercase().contains("chunked")
    });
    let body = &raw[split + 4..];
    Ok((
        code,
        if chunked {
            decode(body)?
        } else {
            body.to_vec()
        },
    ))
}

fn decode(mut rest: &[u8]) -> Result<Vec<u8>, String> {
    let mut body = Vec::new();
    loop {
        let end = rest
            .windows(2)
            .position(|window| window == b"\r\n")
            .ok_or("the VS Code server sent a truncated chunked scan")?;
        let size = std::str::from_utf8(&rest[..end])
            .ok()
            .and_then(|line| {
                usize::from_str_radix(line.split(';').next().unwrap_or_default().trim(), 16).ok()
            })
            .ok_or("the VS Code server sent an unreadable chunk size")?;
        rest = &rest[end + 2..];
        if size == 0 {
            return Ok(body);
        }
        if rest.len() < size + 2 {
            return Err("the VS Code server sent a truncated chunk".into());
        }
        body.extend_from_slice(&rest[..size]);
        rest = &rest[size + 2..];
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        vscode::{Manager, Status},
        Config,
    };
    use axum::{body::Body, http::Request, Router};
    use serde_json::json;
    use std::{
        path::PathBuf,
        sync::{Arc, Mutex},
    };
    use tokio::net::TcpListener;
    use tower::ServiceExt;

    const SCAN_URI: &str = "/api/vscode/scan-extensions";

    /// A stand-in launcher that answers every request with `answer` and records
    /// the request lines it was asked.
    async fn launcher(answer: String) -> (String, Arc<Mutex<Vec<String>>>) {
        let listener = TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
        let base_url = format!("http://127.0.0.1:{}", listener.local_addr().unwrap().port());
        let requests = Arc::new(Mutex::new(Vec::new()));
        let seen = requests.clone();
        tokio::spawn(async move {
            while let Ok((mut socket, _)) = listener.accept().await {
                let mut head = Vec::new();
                let mut byte = [0u8; 1];
                while !head.ends_with(b"\r\n\r\n") {
                    match socket.read(&mut byte).await {
                        Ok(1) => head.push(byte[0]),
                        _ => break,
                    }
                }
                seen.lock().unwrap().push(
                    String::from_utf8_lossy(&head)
                        .lines()
                        .next()
                        .unwrap_or_default()
                        .to_string(),
                );
                let _ = socket.write_all(answer.as_bytes()).await;
                let _ = socket.shutdown().await;
            }
        });
        (base_url, requests)
    }

    fn answer(code: &str, body: &str) -> String {
        format!(
            "HTTP/1.1 {code}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
            body.len()
        )
    }

    fn chunked(code: &str, body: &str) -> String {
        format!(
            "HTTP/1.1 {code}\r\nContent-Type: application/json\r\nTransfer-Encoding: chunked\r\nConnection: close\r\n\r\n{:x}\r\n{body}\r\n0\r\n\r\n",
            body.len()
        )
    }

    fn status(state: ServerState, base_url: Option<String>) -> Status {
        Status {
            configured: state != ServerState::NotConfigured,
            state,
            pid: None,
            base_url,
            relay_address: None,
            pipe_address: None,
            restarts: 0,
            last_error: None,
            extensions_dir: PathBuf::new(),
            builtin_extensions_dir: None,
            vsix_dir: None,
            install_results: Vec::new(),
            browser_extension_host: false,
        }
    }

    async fn app_for(status: Status) -> (Router, Config) {
        app_for_config(Config::test_default(), status).await
    }

    async fn app_for_config(config: Config, status: Status) -> (Router, Config) {
        let mut config = config;
        config.credential = Some("user:pass".into());
        let app = crate::build_app_with_manager(config.clone(), Arc::new(Manager::stub(status)))
            .await
            .unwrap();
        (app, config)
    }

    async fn get(app: &Router, auth: Option<&str>) -> (axum::http::StatusCode, Value) {
        let mut request = Request::builder()
            .uri(SCAN_URI)
            .header("host", "localhost:7681");
        if let Some(auth) = auth {
            request = request.header("authorization", format!("Basic {auth}"));
        }
        let response = app
            .clone()
            .oneshot(request.body(Body::empty()).unwrap())
            .await
            .unwrap();
        let code = response.status();
        let bytes = axum::body::to_bytes(response.into_body(), 1024 * 1024)
            .await
            .unwrap()
            .to_vec();
        (code, serde_json::from_slice(&bytes).unwrap_or(Value::Null))
    }

    #[tokio::test]
    async fn a_running_server_reports_the_runtime_scan() {
        let description = json!({
            "identifier": { "id": "fixture.language", "uuid": "uuid-1" },
            "version": "1.0.0",
            "main": "./out/main.js",
            "browser": "./dist/browser.js",
            "extensionKind": ["ui"],
            "activationEvents": ["onLanguage:markdown"],
            "extensionLocation": {
                "$mid": 1,
                "scheme": "vscode-remote",
                "authority": "127.0.0.1:7000",
                "path": "/fixture.language-1.0.0"
            }
        });
        let body = json!({
            "authority": "127.0.0.1:7000",
            "environment": { "appRoot": "/fixture/app", "logsPath": "/fixture/logs" },
            "extensions": [description.clone()]
        })
        .to_string();
        let (base_url, requests) = launcher(answer("200 OK", &body)).await;
        let (app, config) = app_for(status(ServerState::Running, Some(base_url))).await;

        let (code, scan) = get(&app, Some(&config.encoded_credential().unwrap())).await;

        assert_eq!(code, axum::http::StatusCode::OK);
        assert_eq!(scan["authority"], "127.0.0.1:7000");
        assert_eq!(scan["extensions"], json!([description]));
        assert!(
            scan.get("environment").is_none(),
            "the scan reports the authority and the extensions alone: {scan}"
        );
        assert_eq!(
            requests.lock().unwrap().as_slice(),
            ["GET /scan-extensions HTTP/1.1"]
        );
    }

    #[tokio::test]
    async fn the_scan_addresses_every_extension_under_the_root_it_lives_in() {
        let root = std::env::temp_dir().join(format!(
            "ttyx-scan-roots-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        let extensions = root.join("extensions");
        std::fs::create_dir_all(&extensions).unwrap();
        let package = root.join("package");
        let builtins = package
            .join(crate::vscode::WORKER_PACKAGE)
            .join("extensions");
        std::fs::create_dir_all(&builtins).unwrap();
        std::fs::create_dir_all(package.join("server")).unwrap();
        std::fs::write(package.join("server/server.mjs"), "launcher").unwrap();

        let body = json!({
            "authority": "127.0.0.1:7000",
            "environment": { "appRoot": "/fixture/app" },
            "extensions": [
                {
                    "identifier": { "id": "vscodevim.vim" },
                    "extensionLocation": {
                        "$mid": 1,
                        "scheme": "vscode-remote",
                        "authority": "127.0.0.1:7000",
                        "path": format!("{}/vscodevim.vim-1.33.1", extensions.display())
                    }
                },
                {
                    "identifier": { "id": "vscode.git" },
                    "extensionLocation": {
                        "$mid": 1,
                        "scheme": "vscode-remote",
                        "authority": "127.0.0.1:7000",
                        "path": format!("{}/git", builtins.display())
                    }
                },
                {
                    "identifier": { "id": "acme.elsewhere" },
                    "extensionLocation": {
                        "$mid": 1,
                        "scheme": "vscode-remote",
                        "authority": "127.0.0.1:7000",
                        "path": "/somewhere/else/acme.elsewhere-1.0.0"
                    }
                }
            ]
        })
        .to_string();
        let (base_url, _requests) = launcher(answer("200 OK", &body)).await;

        let mut config = Config::test_default();
        config.vscode_extensions_dir = Some(extensions.clone());
        config.vscode_server = Some(package.join("server/server.mjs"));
        let (app, config) =
            app_for_config(config, status(ServerState::Running, Some(base_url))).await;

        let (code, scan) = get(&app, Some(&config.encoded_credential().unwrap())).await;

        assert_eq!(code, axum::http::StatusCode::OK);
        assert_eq!(
            scan["extensions"][0]["extensionLocation"]["path"],
            "$GLOBAL/vscodevim.vim-1.33.1"
        );
        assert_eq!(
            scan["extensions"][1]["extensionLocation"]["path"],
            "$BUILTIN/git"
        );
        assert_eq!(
            scan["extensions"][2]["extensionLocation"]["path"],
            "/somewhere/else/acme.elsewhere-1.0.0"
        );
        std::fs::remove_dir_all(&root).ok();
    }

    #[tokio::test]
    async fn a_server_that_is_not_available_reports_a_reason_without_scanning() {
        let (base_url, requests) = launcher(answer("200 OK", "{}")).await;

        let (app, config) =
            app_for(status(ServerState::NotConfigured, Some(base_url.clone()))).await;
        let token = config.encoded_credential().unwrap();
        let (code, refusal) = get(&app, Some(&token)).await;
        assert_eq!(code, axum::http::StatusCode::SERVICE_UNAVAILABLE);
        assert_eq!(refusal["error"], "vscode_not_configured");

        let (stopped, _) = app_for(status(ServerState::Stopped, Some(base_url))).await;
        let (code, refusal) = get(&stopped, Some(&token)).await;
        assert_eq!(code, axum::http::StatusCode::SERVICE_UNAVAILABLE);
        assert_eq!(refusal["error"], "vscode_operation_failed");
        assert!(
            refusal["message"]
                .as_str()
                .is_some_and(|message| message.contains("not running")),
            "{refusal}"
        );

        assert!(requests.lock().unwrap().is_empty());
    }

    #[tokio::test]
    async fn an_unauthenticated_scan_is_rejected_without_contacting_the_runtime() {
        let (base_url, requests) = launcher(answer("200 OK", "{}")).await;
        let (app, _) = app_for(status(ServerState::Running, Some(base_url))).await;

        for auth in [None, Some("wrong")] {
            let (code, _) = get(&app, auth).await;
            assert_eq!(code, axum::http::StatusCode::UNAUTHORIZED);
        }
        assert!(requests.lock().unwrap().is_empty());
    }

    #[tokio::test]
    async fn a_failed_scan_reports_the_reason_the_launcher_gave() {
        let body = json!({ "error": "scan_failed", "message": "the runtime refused" }).to_string();
        let (base_url, requests) = launcher(chunked("502 Bad Gateway", &body)).await;
        let (app, config) = app_for(status(ServerState::Running, Some(base_url))).await;

        let (code, refusal) = get(&app, Some(&config.encoded_credential().unwrap())).await;

        assert_eq!(code, axum::http::StatusCode::SERVICE_UNAVAILABLE);
        assert!(
            refusal["message"]
                .as_str()
                .is_some_and(|message| message.contains("the runtime refused")),
            "{refusal}"
        );
        assert_eq!(requests.lock().unwrap().len(), 1);
    }
}
