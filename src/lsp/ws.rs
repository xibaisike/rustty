//! `/ws/lsp` — one editor socket ↔ one language-server child
//! (add-lsp-editor-integration tasks 3.2/3.3; spec "Spawn by preset id only",
//! "Framed stdio bridge", "Session lifecycle and exit reporting"; design
//! D2/D4/D5/D6).
//!
//! # Wire protocol (pinned; the browser app is built against this)
//!
//! `GET <base>/ws/lsp?preset=<id>&path=<workspace-relative>`, behind the same
//! shared auth middleware as every other route. Client → server: bare
//! JSON-RPC text frames only. Server → client frames are either
//!
//! - control envelopes, which carry `type` and NO `jsonrpc` key:
//!   - `{"type":"ready","root":"<abs>","fileRoot":"<abs>"}` — always the first
//!     frame, sent before any child output is forwarded;
//!   - `{"type":"error","code":"unknown_preset"|"invalid_path"|"spawn_failed",
//!     "message":"..."}` — then the socket closes;
//!   - `{"type":"log","stream":"stderr","text":"<bounded chunk>"}` — child
//!     stderr forwarded while the session lives (best-effort: chunks are
//!     dropped when the client is slow, never delaying JSON-RPC);
//!   - `{"type":"exit","code":<number|null>,"signal":<number|null>,
//!     "stderr":"<bounded tail>"}` — after the child exits, then closes;
//! - or bare JSON-RPC messages (always `"jsonrpc":"2.0"`), one complete
//!   message per text frame.
//!
//! The bridge strips `Content-Length` framing from the child's stdout and
//! re-applies it to the client's frames, so the browser never deals with
//! header framing. Nothing client-supplied contributes argv or environment:
//! the query only names a registry preset and a workspace-relative path.
//!
//! The reserved id `vscode` is not a registry preset: it routes to
//! [`crate::lsp::relay`], which speaks the same wire protocol over a loopback
//! connection to ttyx's relay inside the VS Code server.
//!
//! Lifecycle: a socket close for any reason (tab gone, navigation, transport
//! error, missed ping pong) kills and reaps a still-running child, so a
//! language server never outlives the connection that spawned it.

use std::sync::Arc;
use std::time::Duration;

use axum::extract::ws::{CloseFrame, Message, WebSocket};
use serde::Deserialize;
use tokio::io::AsyncWriteExt;
use tokio::sync::mpsc;

use crate::config::Config;
use crate::lsp::bridge::{self, ChildExit, SpawnedChild};
use crate::lsp::{relay, root, LspRegistry};
use crate::projects::ProjectRegistry;
use crate::vscode::Manager;

/// WS close codes (axum 0.7 carries raw u16 codes): 1000 after a delivered
/// exit frame, 1008 (policy violation) after an error frame.
pub(super) const CLOSE_NORMAL: u16 = 1000;
pub(super) const CLOSE_POLICY_VIOLATION: u16 = 1008;

/// Bounded queue between the stdout pump and the socket: backpressure instead
/// of unbounded buffering when the client is slow (design Risks).
pub(super) const STDOUT_CHANNEL_CAPACITY: usize = 64;

/// Bounded queue for stderr `log` frames. Logs are best-effort: the pump uses
/// `try_send`, so a full queue drops log chunks instead of stalling the drain
/// or competing with JSON-RPC for backpressure (design D5 / Risks).
pub(super) const LOG_CHANNEL_CAPACITY: usize = 16;

/// The `/ws/lsp` query. Only these two fields are read; unknown query
/// parameters are ignored by serde, so a client cannot smuggle a command line
/// or environment through the URL (spec "Client fields cannot inject argv").
#[derive(Debug, Deserialize)]
pub(crate) struct LspWsQuery {
    /// Registry preset id — the only source of argv/env.
    pub preset: Option<String>,
    /// Workspace-relative path of the file being opened.
    pub path: Option<String>,
    /// The project the path is relative to; absent names the default
    /// project.
    pub project: Option<String>,
}

/// Upgrade handler body: resolve, spawn, and bridge until one side ends.
pub(crate) async fn handle(
    mut socket: WebSocket,
    config: Arc<Config>,
    lsp: Arc<LspRegistry>,
    vscode: Arc<Manager>,
    projects: Option<Arc<ProjectRegistry>>,
    query: LspWsQuery,
) {
    // 0. The reserved `vscode` id is served by the extension host behind
    //    ttyx's relay, never by a registry child — it wins over a preset that
    //    happens to carry the same id (add-vscode-language-facade task 5.1).
    if query.preset.as_deref() == Some(relay::PRESET_ID) {
        return relay::handle(socket, config, vscode, projects, query).await;
    }

    // 1. Registry lookup. Unknown ids (including every id when the server runs
    //    without `--lsp-config`) are rejected before anything spawns.
    let Some(preset) = query.preset.as_deref().and_then(|id| lsp.get(id)).cloned() else {
        let id = query.preset.as_deref().unwrap_or("");
        reject(
            &mut socket,
            "unknown_preset",
            &format!("preset `{id}` is not registered on this server"),
        )
        .await;
        return;
    };

    // 2. Server-side workspace setup. The browser cannot see the server
    //    filesystem, so the absolute project root is resolved here (design D5).
    let Some(projects) = projects.clone() else {
        reject(
            &mut socket,
            "invalid_path",
            "this server has no --file-root workspace",
        )
        .await;
        return;
    };
    let project = match projects.get(query.project.as_deref()) {
        Ok(project) => project,
        Err(_) => {
            reject(
                &mut socket,
                "invalid_path",
                "the requested project is not registered",
            )
            .await;
            return;
        }
    };
    let file_root = project.root.clone();
    let Some(workspace_path) = query.path.as_deref() else {
        reject(
            &mut socket,
            "invalid_path",
            "a workspace-relative `path` query parameter is required",
        )
        .await;
        return;
    };
    // 3. Root resolution: containment + marker walk, clamped at the file root
    //    (spec "Workspace root resolution", task 3.1).
    let workspace_root =
        match root::resolve_workspace_root(&file_root, workspace_path, &preset.root_markers) {
            Ok(root) => root,
            Err(_) => {
                reject(
                    &mut socket,
                    "invalid_path",
                    "the requested path is invalid or outside the workspace",
                )
                .await;
                return;
            }
        };

    // 4. Spawn from the registry template only. `${secret:NAME}` values
    //    resolve from the server environment at this moment; failures name
    //    the reference, never a value.
    let spawned = match bridge::spawn(&preset, &workspace_root, &|name| std::env::var(name).ok()) {
        Ok(spawned) => spawned,
        Err(error) => {
            reject(&mut socket, "spawn_failed", &error.to_string()).await;
            return;
        }
    };
    let SpawnedChild {
        mut child,
        stdin,
        stdout,
        stderr,
    } = spawned;
    let mut stdin = stdin;

    // 5. `ready` before any forwarded child output (pinned ordering): the
    //    client builds `initialize` params from these two absolute paths.
    if socket
        .send(Message::Text(bridge::ready_frame(
            &workspace_root,
            &file_root,
        )))
        .await
        .is_err()
    {
        bridge::kill_and_reap(&mut child).await;
        return;
    }

    // 6. Stdio pumps. stdout forwards complete messages as text; stderr is
    //    forwarded as bounded `log` frames and reduced to the bounded tail the
    //    exit frame carries.
    let (stdout_tx, mut stdout_rx) = mpsc::channel::<String>(STDOUT_CHANNEL_CAPACITY);
    let stdout_task = tokio::spawn(bridge::pump_stdout(stdout, stdout_tx));
    let (log_tx, mut log_rx) = mpsc::channel::<String>(LOG_CHANNEL_CAPACITY);
    let mut stderr_task = Some(tokio::spawn(bridge::pump_stderr(stderr, log_tx)));
    let mut ping = PingTimer::new(config.ping_interval);
    let mut awaiting_pong = false;
    let mut stdout_open = true;
    let mut logs_open = true;
    // `Some` exactly when the child exited on its own; `None` means the socket
    // (or liveness) ended first and the child must be killed.
    let mut exit: Option<ChildExit> = None;

    // 7. Event loop over socket, stdout, child exit and the ping timer.
    loop {
        tokio::select! {
            incoming = socket.recv() => {
                match incoming {
                    Some(Ok(Message::Text(text))) => {
                        // One client JSON-RPC message = one framed stdin write.
                        // EPIPE (child already gone) is not fatal here: the
                        // child's exit event follows through `wait()`.
                        let _ = stdin
                            .write_all(&bridge::encode_frame(text.as_bytes()))
                            .await;
                    }
                    // Protocol: client → server frames are bare JSON-RPC text.
                    Some(Ok(Message::Binary(_))) => {}
                    // tungstenite answers pings itself; pongs prove liveness.
                    Some(Ok(Message::Ping(_))) => {}
                    Some(Ok(Message::Pong(_))) => awaiting_pong = false,
                    Some(Ok(Message::Close(_))) | None | Some(Err(_)) => break,
                }
            }
            message = stdout_rx.recv(), if stdout_open => {
                match message {
                    Some(text) => {
                        if socket.send(Message::Text(text)).await.is_err() {
                            break;
                        }
                    }
                    // Child closed stdout; keep watching for its exit.
                    None => stdout_open = false,
                }
            }
            log = log_rx.recv(), if logs_open => {
                match log {
                    Some(text) => {
                        if socket.send(Message::Text(text)).await.is_err() {
                            break;
                        }
                    }
                    // Child closed stderr; the exit tail still follows.
                    None => logs_open = false,
                }
            }
            status = child.wait() => {
                exit = Some(match status {
                    Ok(status) => ChildExit::from_status(&status),
                    // A reap failure still ends the session: report an
                    // unknown exit rather than waiting forever.
                    Err(_) => ChildExit { code: None, signal: None },
                });
                break;
            }
            _ = ping.tick(), if ping.enabled() => {
                if awaiting_pong {
                    // Missed pong: the peer is gone (half-open TCP). Treated
                    // exactly like a socket close, so the child dies too
                    // (design D6 / Risks).
                    break;
                }
                if socket
                    .send(Message::Ping(Vec::new().into()))
                    .await
                    .is_err()
                {
                    break;
                }
                awaiting_pong = true;
            }
        }
    }

    // 8. Teardown.
    match exit {
        Some(exit) => {
            // Child exited on its own: forward every message it produced
            // before the exit report, then the bounded stderr tail, then
            // close (spec ordering: no reordering across the exit frame).
            let drained = drain_frames(&mut socket, &mut stdout_rx).await;
            let tail = match stderr_task.take() {
                Some(task) => match tokio::time::timeout(bridge::EXIT_DRAIN_TIMEOUT, task).await {
                    Ok(Ok(tail)) => tail,
                    // Bounded drain: an out-of-tree descendant may hold the
                    // stderr pipe open past the child exit.
                    _ => String::new(),
                },
                None => String::new(),
            };
            stdout_task.abort();
            let _ = stdout_task.await;
            // Log frames still queued precede the exit frame, so a crash's
            // last stderr lines are readable before the session ends.
            let drained = drained && drain_frames(&mut socket, &mut log_rx).await;
            if drained {
                let _ = socket
                    .send(Message::Text(bridge::exit_frame(exit, &tail)))
                    .await;
                let _ = socket
                    .send(Message::Close(Some(CloseFrame {
                        code: CLOSE_NORMAL,
                        reason: "language server exited".into(),
                    })))
                    .await;
            }
        }
        None => {
            // Socket closed (or liveness lost) while the child may still be
            // running: kill AND reap — no language server outlives the
            // connection that spawned it (spec "Disconnect kills the child").
            bridge::kill_and_reap(&mut child).await;
            stdout_task.abort();
            let _ = stdout_task.await;
            if let Some(task) = stderr_task.take() {
                task.abort();
                let _ = task.await;
            }
        }
    }
}

/// Reject a session before/without streaming: error frame, then a
/// policy-violation close. The pinned error codes are `unknown_preset`,
/// `invalid_path`, and `spawn_failed`.
pub(super) async fn reject(socket: &mut WebSocket, code: &str, message: &str) {
    let _ = socket
        .send(Message::Text(bridge::error_frame(code, message)))
        .await;
    let _ = socket
        .send(Message::Close(Some(CloseFrame {
            code: CLOSE_POLICY_VIOLATION,
            reason: code.to_string().into(),
        })))
        .await;
}

/// Forward frames still queued after the child was reaped (stdout messages,
/// then stderr logs). Returns false when a socket write failed (the client is
/// gone).
async fn drain_frames(socket: &mut WebSocket, rx: &mut mpsc::Receiver<String>) -> bool {
    loop {
        match tokio::time::timeout(bridge::EXIT_DRAIN_TIMEOUT, rx.recv()).await {
            Ok(Some(text)) => {
                if socket.send(Message::Text(text)).await.is_err() {
                    return false;
                }
            }
            // The pump finished (None) or the bounded drain expired.
            Ok(None) | Err(_) => return true,
        }
    }
}

/// Periodic server → client pings with a one-interval grace period for the
/// pong (design D6/Risks: a half-open socket must not strand a child). The
/// interval is the existing `--ping-interval` (0 disables pings).
pub(super) struct PingTimer {
    interval: Option<tokio::time::Interval>,
}

impl PingTimer {
    pub(super) fn new(seconds: u64) -> Self {
        let interval = (seconds > 0).then(|| {
            let period = Duration::from_secs(seconds);
            tokio::time::interval_at(tokio::time::Instant::now() + period, period)
        });
        Self { interval }
    }

    pub(super) fn enabled(&self) -> bool {
        self.interval.is_some()
    }

    /// Tick once, or never resolve when pings are disabled (the select branch
    /// is additionally guarded by [`Self::enabled`]).
    pub(super) async fn tick(&mut self) {
        match self.interval.as_mut() {
            Some(interval) => {
                interval.tick().await;
            }
            None => std::future::pending::<()>().await,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::build_app;
    use crate::lsp::bridge::{LOG_CHUNK_BYTES, STDERR_TAIL_BYTES};
    use axum::Router;
    use futures_util::{SinkExt, StreamExt};
    use serde_json::{json, Value};
    use std::net::SocketAddr;
    use std::path::{Path, PathBuf};
    use std::time::{SystemTime, UNIX_EPOCH};
    use tokio_tungstenite::connect_async;
    use tokio_tungstenite::tungstenite::client::IntoClientRequest;
    use tokio_tungstenite::tungstenite::Message as WsMessage;
    use tokio_tungstenite::{MaybeTlsStream, WebSocketStream};

    type Client = WebSocketStream<MaybeTlsStream<tokio::net::TcpStream>>;

    const READ_TIMEOUT: Duration = Duration::from_secs(15);

    fn node_available() -> bool {
        std::process::Command::new("node")
            .arg("--version")
            .output()
            .map(|output| output.status.success())
            .unwrap_or(false)
    }

    async fn temp_dir(tag: &str) -> PathBuf {
        let unique = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir =
            std::env::temp_dir().join(format!("ttyx-lsp-ws-{tag}-{}-{unique}", std::process::id()));
        let _ = tokio::fs::remove_dir_all(&dir).await;
        tokio::fs::create_dir_all(&dir).await.unwrap();
        dir
    }

    /// Boot a REAL server on an ephemeral port with a generated `lsp`
    /// document, mirroring the `/ws/agent` real-socket harness.
    struct TestServer {
        port: u16,
        dir: PathBuf,
        root: PathBuf,
        token: Option<String>,
    }

    async fn start_server(
        dir: PathBuf,
        lsp: Value,
        credential: Option<&str>,
        base_path: &str,
        with_file_root: bool,
    ) -> TestServer {
        let root = dir.join("workspace");
        tokio::fs::create_dir_all(&root).await.unwrap();
        let config_path = dir.join("config.json");
        tokio::fs::write(
            &config_path,
            json!({ "env": [], "args": [], "lsp": lsp }).to_string(),
        )
        .await
        .unwrap();
        let mut config = Config::test_default();
        config.lsp_config = Some(config_path);
        config.file_root = with_file_root.then(|| root.clone());
        config.credential = credential.map(str::to_string);
        config.base_path = base_path.to_string();
        let token = config.encoded_credential();
        let app: Router = build_app(config).await.expect("app builds");
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        tokio::spawn(async move {
            axum::serve(
                listener,
                app.into_make_service_with_connect_info::<SocketAddr>(),
            )
            .await
            .expect("server runs");
        });
        TestServer {
            port,
            dir,
            root,
            token,
        }
    }

    async fn write_stub(dir: &Path, name: &str, source: &str) -> PathBuf {
        let path = dir.join(name);
        tokio::fs::write(&path, source).await.unwrap();
        path
    }

    fn stub_preset(script: &Path, extra: Value) -> Value {
        let mut preset = json!({
            "cmd": "node",
            "args": [script.to_string_lossy().into_owned()],
            "languages": { "rs": "rust" },
            "root_markers": []
        });
        if let Value::Object(extra) = extra {
            for (key, value) in extra {
                preset[key] = value;
            }
        }
        preset
    }

    async fn connect(server: &TestServer, path_and_query: &str, token: Option<&str>) -> Client {
        let url = format!("ws://127.0.0.1:{}{}", server.port, path_and_query);
        let mut request = url.into_client_request().unwrap();
        if let Some(token) = token {
            request
                .headers_mut()
                .insert("authorization", format!("Basic {token}").parse().unwrap());
        }
        let (client, response) = connect_async(request).await.expect("ws handshake");
        assert_eq!(response.status(), 101);
        client
    }

    /// Next text frame, skipping protocol noise; `None` when the server
    /// closed the socket.
    async fn next_text(client: &mut Client) -> Option<String> {
        loop {
            match tokio::time::timeout(READ_TIMEOUT, client.next())
                .await
                .expect("a frame within the read timeout")
            {
                Some(Ok(WsMessage::Text(text))) => return Some(text),
                Some(Ok(WsMessage::Binary(_)))
                | Some(Ok(WsMessage::Ping(_)))
                | Some(Ok(WsMessage::Pong(_))) => continue,
                Some(Ok(WsMessage::Close(_))) | None | Some(Err(_)) => return None,
                Some(Ok(WsMessage::Frame(_))) => continue,
            }
        }
    }

    async fn next_json(client: &mut Client) -> Value {
        let text = next_text(client).await.expect("a JSON frame");
        serde_json::from_str(&text).expect("valid JSON frame")
    }

    async fn expect_ready(client: &mut Client) -> Value {
        let value = next_json(client).await;
        assert_eq!(value["type"], "ready", "{value}");
        assert!(value.get("jsonrpc").is_none(), "control envelope: {value}");
        value
    }

    async fn expect_error(client: &mut Client, code: &str) -> Value {
        let value = next_json(client).await;
        assert_eq!(value["type"], "error", "{value}");
        assert_eq!(value["code"], code, "{value}");
        assert!(value.get("jsonrpc").is_none(), "control envelope: {value}");
        value
    }

    /// The server closes the socket (one final Close frame or EOF).
    async fn expect_closed(client: &mut Client) {
        match tokio::time::timeout(READ_TIMEOUT, client.next())
            .await
            .expect("close within the read timeout")
        {
            Some(Ok(WsMessage::Close(_))) | None => {}
            other => panic!("expected the socket to close, got {other:?}"),
        }
    }

    async fn wait_for_file(path: &Path) -> String {
        tokio::time::timeout(READ_TIMEOUT, async {
            loop {
                if let Ok(text) = tokio::fs::read_to_string(path).await {
                    return text;
                }
                tokio::time::sleep(Duration::from_millis(20)).await;
            }
        })
        .await
        .expect("probe file appears")
    }

    async fn cleanup(dir: &Path) {
        let _ = tokio::fs::remove_dir_all(dir).await;
    }

    /// The probe stub: records its registry-owned argv and selected env to a
    /// file, emits two framed JSON-RPC messages in ONE stdout write, then
    /// echoes every framed client message verbatim.
    const ECHO_STUB: &str = r#"
'use strict';
const fs = require('fs');
fs.writeFileSync(process.argv[2], JSON.stringify({
  argv: process.argv,
  extra: process.env.LSP_STUB_EXTRA || null,
  registry: process.env.LSP_STUB_REGISTRY || null
}));
function frame(text) {
  return 'Content-Length: ' + Buffer.byteLength(text) + '\r\n\r\n' + text;
}
process.stdout.write(
  frame('{"jsonrpc":"2.0","method":"stub/first"}') +
  frame('{"jsonrpc":"2.0","method":"stub/second"}')
);
let pending = Buffer.alloc(0);
process.stdin.on('data', (chunk) => {
  pending = Buffer.concat([pending, chunk]);
  for (;;) {
    const headerEnd = pending.indexOf('\r\n\r\n');
    if (headerEnd < 0) return;
    const header = pending.slice(0, headerEnd).toString('utf8');
    const match = /content-length:\s*(\d+)/i.exec(header);
    if (!match) process.exit(2);
    const bodyStart = headerEnd + 4;
    const bodyEnd = bodyStart + parseInt(match[1], 10);
    if (pending.length < bodyEnd) return;
    const body = pending.slice(bodyStart, bodyEnd).toString('utf8');
    pending = pending.slice(bodyEnd);
    process.stdout.write(frame(body));
  }
});
"#;

    /// Writes its own pid to a file, then stays alive until killed.
    const PID_STUB: &str = r#"
'use strict';
const fs = require('fs');
fs.writeFileSync(process.argv[2], String(process.pid));
setInterval(() => {}, 1000);
"#;

    /// Floods stderr with 200 KiB, appends a sentinel, then exits 3.
    const CRASH_STUB: &str = r#"
'use strict';
const fs = require('fs');
fs.writeFileSync(process.argv[2], 'started');
fs.writeFileSync(2, Buffer.alloc(200 * 1024, 'e'));
fs.writeFileSync(2, Buffer.from('TAIL-END\n'));
process.exit(3);
"#;

    /// Task 3.2: the first frame is `ready` with absolute `root`/`fileRoot`;
    /// the marker walk chose the project directory (spec "Marker ancestor
    /// wins") and the file root is the canonicalized `--file-root`.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn ready_frame_reports_the_resolved_absolute_roots() {
        if !node_available() {
            eprintln!("skipping: `node` not installed");
            return;
        }
        let dir = temp_dir("ready").await;
        let script = write_stub(&dir, "echo.js", ECHO_STUB).await;
        // Marked project under the file root: the marker ancestor must win.
        tokio::fs::create_dir_all(dir.join("workspace/project/src"))
            .await
            .unwrap();
        tokio::fs::write(dir.join("workspace/project/Cargo.toml"), "marker")
            .await
            .unwrap();
        let preset = stub_preset(
            &script,
            json!({ "args": [script.to_string_lossy().into_owned(), dir.join("probe.json").to_string_lossy().into_owned()], "root_markers": ["Cargo.toml"] }),
        );
        let server = start_server(dir, json!({ "stub": preset }), None, "", true).await;

        let mut client = connect(
            &server,
            "/ws/lsp?preset=stub&path=project/src/main.rs",
            server.token.as_deref(),
        )
        .await;
        let ready = expect_ready(&mut client).await;

        let expected_root = tokio::fs::canonicalize(server.root.join("project"))
            .await
            .unwrap();
        let expected_file_root = tokio::fs::canonicalize(&server.root).await.unwrap();
        assert_eq!(ready["root"], expected_root.to_string_lossy().as_ref());
        assert_eq!(
            ready["fileRoot"],
            expected_file_root.to_string_lossy().as_ref()
        );
        assert!(Path::new(ready["root"].as_str().unwrap()).is_absolute());
        assert!(Path::new(ready["fileRoot"].as_str().unwrap()).is_absolute());

        drop(client);
        cleanup(&server.dir).await;
    }

    /// Task 3.2: unknown preset → error frame + close, and the stub provably
    /// never ran (no probe file). Same for a missing preset parameter.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn unknown_preset_is_rejected_without_spawning() {
        if !node_available() {
            eprintln!("skipping: `node` not installed");
            return;
        }
        let dir = temp_dir("unknown").await;
        let script = write_stub(&dir, "echo.js", ECHO_STUB).await;
        let probe = dir.join("probe.json");
        let preset = stub_preset(
            &script,
            json!({ "args": [script.to_string_lossy().into_owned(), probe.to_string_lossy().into_owned()] }),
        );
        let server = start_server(dir, json!({ "stub": preset }), None, "", true).await;

        let mut client = connect(
            &server,
            "/ws/lsp?preset=ghost&path=src/main.rs",
            server.token.as_deref(),
        )
        .await;
        let error = expect_error(&mut client, "unknown_preset").await;
        assert!(error["message"].as_str().unwrap().contains("ghost"));
        expect_closed(&mut client).await;

        // A path-only request names no preset: the same rejection.
        let mut client =
            connect(&server, "/ws/lsp?path=src/main.rs", server.token.as_deref()).await;
        expect_error(&mut client, "unknown_preset").await;
        expect_closed(&mut client).await;

        // Nothing spawned: the stub's probe file never appeared.
        tokio::time::sleep(Duration::from_millis(300)).await;
        assert!(!probe.exists(), "no process may be spawned");

        cleanup(&server.dir).await;
    }

    /// Task 3.2: extra client query fields cannot contribute argv or env — the
    /// spawn comes only from the registry snapshot.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn client_query_fields_cannot_inject_argv_or_env() {
        if !node_available() {
            eprintln!("skipping: `node` not installed");
            return;
        }
        let dir = temp_dir("inject").await;
        let script = write_stub(&dir, "echo.js", ECHO_STUB).await;
        let probe = dir.join("probe.json");
        let preset = stub_preset(
            &script,
            json!({
                "args": [script.to_string_lossy().into_owned(), probe.to_string_lossy().into_owned()],
                "env": {
                    "LSP_STUB_REGISTRY": "registry-value",
                    "LSP_STUB_EXTRA": "registry-extra"
                }
            }),
        );
        let server = start_server(dir, json!({ "stub": preset }), None, "", true).await;

        // cmd/args/env query parameters are ignored by the query parser.
        let mut client = connect(
            &server,
            "/ws/lsp?preset=stub&path=src/main.rs&cmd=%2Fevil&args=--evil&env=LSP_STUB_EXTRA%3Devil",
            server.token.as_deref(),
        )
        .await;
        expect_ready(&mut client).await;

        let probe_text = wait_for_file(&probe).await;
        let record: Value = serde_json::from_str(&probe_text).unwrap();
        let argv = record["argv"].as_array().unwrap();
        // node <script> <probe>: exactly the registry template, nothing else.
        assert_eq!(argv.len(), 3, "argv must be registry-only: {record}");
        assert!(argv[0].as_str().unwrap().ends_with("node"), "{record}");
        assert_eq!(argv[1], json!(script.to_string_lossy().into_owned()));
        assert_eq!(argv[2], json!(probe.to_string_lossy().into_owned()));
        assert!(
            !probe_text.contains("/evil") && !probe_text.contains("--evil"),
            "client argv leaked into the spawn: {probe_text}"
        );
        assert_eq!(record["registry"], "registry-value");
        assert_eq!(
            record["extra"], "registry-extra",
            "client env must not override the registry env"
        );

        drop(client);
        cleanup(&server.dir).await;
    }

    /// Task 3.3: framing round-trip and batched output. Two messages written
    /// in one child stdout write arrive as two separate text frames, in
    /// order; a client frame reaches the child and its echo comes back as
    /// exactly one frame with identical content (non-ASCII included).
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn framing_round_trip_separates_batched_messages() {
        if !node_available() {
            eprintln!("skipping: `node` not installed");
            return;
        }
        let dir = temp_dir("framing").await;
        let script = write_stub(&dir, "echo.js", ECHO_STUB).await;
        let probe = dir.join("probe.json");
        let preset = stub_preset(
            &script,
            json!({ "args": [script.to_string_lossy().into_owned(), probe.to_string_lossy().into_owned()] }),
        );
        let server = start_server(dir, json!({ "stub": preset }), None, "", true).await;
        let mut client = connect(
            &server,
            "/ws/lsp?preset=stub&path=src/main.rs",
            server.token.as_deref(),
        )
        .await;
        expect_ready(&mut client).await;

        // One child write, two frames, order preserved, framing stripped.
        let first_text = next_text(&mut client).await.expect("first batched frame");
        let second_text = next_text(&mut client).await.expect("second batched frame");
        let first: Value = serde_json::from_str(&first_text).unwrap();
        let second: Value = serde_json::from_str(&second_text).unwrap();
        assert_eq!(first["method"], "stub/first");
        assert_eq!(second["method"], "stub/second");
        assert_eq!(first["jsonrpc"], "2.0");
        assert_eq!(second["jsonrpc"], "2.0");
        assert!(!first_text.contains("Content-Length"), "{first_text}");
        assert!(!second_text.contains("Content-Length"), "{second_text}");

        // Client frame -> framed stdin -> echoed as exactly one frame.
        let sent = r#"{"jsonrpc":"2.0","id":7,"method":"stub/echo"}"#;
        client
            .send(WsMessage::Text(sent.to_string()))
            .await
            .unwrap();
        assert_eq!(next_text(&mut client).await.as_deref(), Some(sent));

        // Byte length framing is exact for non-ASCII payloads.
        let sent = r#"{"jsonrpc":"2.0","id":8,"method":"stub/echo","params":{"text":"héllo→"}}"#;
        client
            .send(WsMessage::Text(sent.to_string()))
            .await
            .unwrap();
        assert_eq!(next_text(&mut client).await.as_deref(), Some(sent));

        drop(client);
        cleanup(&server.dir).await;
    }

    fn process_exists(pid: u32) -> bool {
        #[cfg(target_os = "linux")]
        {
            Path::new(&format!("/proc/{pid}")).exists()
        }
        #[cfg(all(unix, not(target_os = "linux")))]
        {
            std::process::Command::new("kill")
                .arg("-0")
                .arg(pid.to_string())
                .status()
                .map(|status| status.success())
                .unwrap_or(false)
        }
        #[cfg(not(unix))]
        {
            let _ = pid;
            false
        }
    }

    async fn wait_process_gone(pid: u32) {
        tokio::time::timeout(Duration::from_secs(10), async {
            while process_exists(pid) {
                tokio::time::sleep(Duration::from_millis(25)).await;
            }
        })
        .await
        .expect("the child is killed and reaped");
    }

    /// Task 3.3: socket close kills AND reaps a still-running child, so a tab
    /// close can never leave a language server behind.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn socket_close_kills_and_reaps_the_child() {
        if !node_available() {
            eprintln!("skipping: `node` not installed");
            return;
        }
        let dir = temp_dir("kill").await;
        let script = write_stub(&dir, "pid.js", PID_STUB).await;
        let pid_file = dir.join("pid.txt");
        let preset = stub_preset(
            &script,
            json!({ "args": [script.to_string_lossy().into_owned(), pid_file.to_string_lossy().into_owned()] }),
        );
        let server = start_server(dir, json!({ "stub": preset }), None, "", true).await;
        let mut client = connect(
            &server,
            "/ws/lsp?preset=stub&path=src/main.rs",
            server.token.as_deref(),
        )
        .await;
        expect_ready(&mut client).await;
        let pid: u32 = wait_for_file(&pid_file).await.trim().parse().unwrap();
        assert!(process_exists(pid), "stub should be running");

        // Unclean close (no WS close handshake): the bridge must still kill.
        drop(client);
        wait_process_gone(pid).await;

        cleanup(&server.dir).await;
    }

    /// Task 3.3 / spec "Crash is reported": a child exiting with status 3
    /// after a large stderr burst produces an exit frame with code 3 and only
    /// a bounded stderr tail, then the socket closes.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn child_death_reports_a_bounded_exit_frame() {
        if !node_available() {
            eprintln!("skipping: `node` not installed");
            return;
        }
        let dir = temp_dir("crash").await;
        let script = write_stub(&dir, "crash.js", CRASH_STUB).await;
        let marker = dir.join("started.txt");
        let preset = stub_preset(
            &script,
            json!({ "args": [script.to_string_lossy().into_owned(), marker.to_string_lossy().into_owned()] }),
        );
        let server = start_server(dir, json!({ "stub": preset }), None, "", true).await;
        let mut client = connect(
            &server,
            "/ws/lsp?preset=stub&path=src/main.rs",
            server.token.as_deref(),
        )
        .await;
        expect_ready(&mut client).await;

        // Stderr now also streams as `log` frames; the exit report is the
        // first non-log control frame after them.
        let exit = loop {
            let value = next_json(&mut client).await;
            if value["type"] == "log" {
                continue;
            }
            break value;
        };
        assert_eq!(exit["type"], "exit", "{exit}");
        assert!(exit.get("jsonrpc").is_none(), "control envelope: {exit}");
        assert_eq!(exit["code"], 3, "{exit}");
        assert!(exit["signal"].is_null(), "{exit}");
        let stderr = exit["stderr"].as_str().expect("stderr tail");
        assert!(
            stderr.len() <= STDERR_TAIL_BYTES,
            "stderr tail must be bounded, got {} bytes",
            stderr.len()
        );
        assert!(
            stderr.ends_with("TAIL-END\n"),
            "tail keeps the newest bytes: {stderr:?}"
        );
        assert!(marker.exists(), "the stub should have run");
        expect_closed(&mut client).await;

        cleanup(&server.dir).await;
    }

    /// Writes stderr while it runs, interleaved with stdout messages: an early
    /// line, then (once the client sends anything) a 64 KiB burst in paced
    /// 8 KiB writes, a second stdout message, and a final sentinel before
    /// exiting 3.
    const LOG_STUB: &str = r#"
'use strict';
const fs = require('fs');
fs.writeFileSync(process.argv[2], 'started');
function frame(text) {
  return 'Content-Length: ' + Buffer.byteLength(text) + '\r\n\r\n' + text;
}
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
process.stderr.write('EARLY-LOG\n');
process.stdout.write(frame('{"jsonrpc":"2.0","method":"stub/first"}'));
let pending = Buffer.alloc(0);
let triggered = false;
process.stdin.on('data', (chunk) => {
  pending = Buffer.concat([pending, chunk]);
  if (triggered || pending.indexOf('\r\n\r\n') < 0) return;
  triggered = true;
  (async () => {
    for (let index = 0; index < 8; index++) {
      fs.writeFileSync(2, Buffer.alloc(8 * 1024, 'e'));
      await sleep(20);
    }
    process.stdout.write(frame('{"jsonrpc":"2.0","method":"stub/second"}'));
    fs.writeFileSync(2, Buffer.from('TAIL-END\n'));
    await sleep(20);
    process.exit(3);
  })();
});
"#;

    /// Task 1.1 / spec "Session log stream": stderr reaches the client as
    /// bounded `log` envelopes while the child runs, JSON-RPC frames keep
    /// their one-message-per-frame order, and the exit frame still carries
    /// its bounded tail last.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn stderr_streams_as_bounded_log_frames_before_the_exit_frame() {
        if !node_available() {
            eprintln!("skipping: `node` not installed");
            return;
        }
        let dir = temp_dir("logs").await;
        let script = write_stub(&dir, "log.js", LOG_STUB).await;
        let marker = dir.join("started.txt");
        let preset = stub_preset(
            &script,
            json!({ "args": [script.to_string_lossy().into_owned(), marker.to_string_lossy().into_owned()] }),
        );
        let server = start_server(dir, json!({ "stub": preset }), None, "", true).await;
        let mut client = connect(
            &server,
            "/ws/lsp?preset=stub&path=src/main.rs",
            server.token.as_deref(),
        )
        .await;
        expect_ready(&mut client).await;

        let mut methods: Vec<String> = Vec::new();
        let mut log_texts: Vec<String> = Vec::new();
        let mut exit: Option<Value> = None;
        // The early line must arrive while the child is still running: it has
        // not been told to produce the burst yet.
        let first = next_json(&mut client).await;
        assert_eq!(first["type"], "log", "{first}");
        assert_eq!(first["stream"], "stderr");
        assert!(first.get("jsonrpc").is_none(), "control envelope: {first}");
        assert!(first["text"].as_str().unwrap().contains("EARLY-LOG"));
        log_texts.push(first["text"].as_str().unwrap().to_string());
        assert!(marker.exists(), "the stub should be running");

        client
            .send(WsMessage::Text(
                r#"{"jsonrpc":"2.0","method":"stub/go"}"#.to_string(),
            ))
            .await
            .unwrap();

        loop {
            let value = next_json(&mut client).await;
            if value.get("jsonrpc").is_some() {
                assert!(value.get("type").is_none(), "protocol frame: {value}");
                methods.push(value["method"].as_str().unwrap().to_string());
                continue;
            }
            match value["type"].as_str() {
                Some("log") => {
                    let text = value["text"].as_str().expect("log text");
                    assert!(
                        text.len() <= LOG_CHUNK_BYTES,
                        "log chunk must be bounded, got {} bytes",
                        text.len()
                    );
                    assert_eq!(value["stream"], "stderr");
                    log_texts.push(text.to_string());
                }
                Some("exit") => {
                    exit = Some(value);
                    break;
                }
                other => panic!("unexpected control frame: {other:?} {value}"),
            }
        }

        // JSON-RPC order and framing are untouched by the log stream.
        assert_eq!(methods, vec!["stub/first", "stub/second"]);
        // The burst was split into bounded chunks rather than one huge frame.
        let burst_chunks = log_texts
            .iter()
            .filter(|text| !text.is_empty() && text.bytes().all(|byte| byte == b'e'))
            .count();
        assert!(burst_chunks >= 2, "burst must be chunked: {log_texts:?}");
        assert!(log_texts.iter().any(|text| text.contains("EARLY-LOG")));

        let exit = exit.expect("an exit frame");
        assert_eq!(exit["code"], 3, "{exit}");
        assert!(exit.get("jsonrpc").is_none(), "control envelope: {exit}");
        let stderr = exit["stderr"].as_str().expect("stderr tail");
        assert!(stderr.len() <= STDERR_TAIL_BYTES, "{stderr}");
        assert!(stderr.ends_with("TAIL-END\n"), "{stderr:?}");
        expect_closed(&mut client).await;

        cleanup(&server.dir).await;
    }

    /// Task 3.1 (wire side): a path that escapes the file root and a request
    /// without a path are rejected with `invalid_path` before any spawn.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn invalid_paths_are_rejected_without_spawning() {
        if !node_available() {
            eprintln!("skipping: `node` not installed");
            return;
        }
        let dir = temp_dir("invalid-path").await;
        let script = write_stub(&dir, "echo.js", ECHO_STUB).await;
        let probe = dir.join("probe.json");
        let preset = stub_preset(
            &script,
            json!({ "args": [script.to_string_lossy().into_owned(), probe.to_string_lossy().into_owned()] }),
        );
        let server = start_server(dir, json!({ "stub": preset }), None, "", true).await;

        for query in [
            "/ws/lsp?preset=stub&path=..%2Foutside.rs",
            "/ws/lsp?preset=stub&path=%2Fetc%2Fpasswd",
            "/ws/lsp?preset=stub",
        ] {
            let mut client = connect(&server, query, server.token.as_deref()).await;
            expect_error(&mut client, "invalid_path").await;
            expect_closed(&mut client).await;
        }

        tokio::time::sleep(Duration::from_millis(300)).await;
        assert!(!probe.exists(), "rejected paths must not spawn");

        cleanup(&server.dir).await;
    }

    /// Pinned error code `spawn_failed`: a registry command the OS cannot
    /// start is reported as an error frame, then the socket closes — nothing
    /// is streamed and no ready frame precedes it.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn unstartable_command_reports_spawn_failed() {
        let dir = temp_dir("spawn-failed").await;
        let preset = json!({
            "cmd": dir.join("definitely-not-a-real-binary-ttyx").to_string_lossy().into_owned(),
            "languages": { "rs": "rust" }
        });
        let server = start_server(dir, json!({ "broken": preset }), None, "", true).await;
        let mut client = connect(
            &server,
            "/ws/lsp?preset=broken&path=src/main.rs",
            server.token.as_deref(),
        )
        .await;
        let error = expect_error(&mut client, "spawn_failed").await;
        assert!(
            error["message"].as_str().map(str::len).unwrap_or(0) > 3,
            "{error}"
        );
        expect_closed(&mut client).await;
        cleanup(&server.dir).await;
    }

    /// Without `--file-root` there is no workspace to resolve: the bridge
    /// rejects instead of spawning in some ambient directory.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn missing_file_root_is_rejected() {
        if !node_available() {
            eprintln!("skipping: `node` not installed");
            return;
        }
        let dir = temp_dir("no-root").await;
        let script = write_stub(&dir, "echo.js", ECHO_STUB).await;
        let preset = stub_preset(
            &script,
            json!({ "args": [script.to_string_lossy().into_owned()] }),
        );
        let server = start_server(dir, json!({ "stub": preset }), None, "", false).await;
        let mut client = connect(
            &server,
            "/ws/lsp?preset=stub&path=src/main.rs",
            server.token.as_deref(),
        )
        .await;
        expect_error(&mut client, "invalid_path").await;
        expect_closed(&mut client).await;
        cleanup(&server.dir).await;
    }

    /// Spec "Authenticated ... rejected": the shared auth middleware rejects
    /// the upgrade itself (HTTP 401, no socket); with credentials the same
    /// request reaches the bridge. The route is mounted under the base path.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn ws_lsp_requires_authentication_and_honors_the_base_path() {
        if !node_available() {
            eprintln!("skipping: `node` not installed");
            return;
        }
        let dir = temp_dir("auth").await;
        let script = write_stub(&dir, "echo.js", ECHO_STUB).await;
        let probe = dir.join("probe.json");
        let preset = stub_preset(
            &script,
            json!({ "args": [script.to_string_lossy().into_owned(), probe.to_string_lossy().into_owned()] }),
        );
        let server = start_server(
            dir,
            json!({ "stub": preset }),
            Some("user:pass"),
            "/mounted",
            true,
        )
        .await;

        // No Authorization header on the upgrade: HTTP 401, no socket.
        let attempt = connect_async(format!(
            "ws://127.0.0.1:{}/mounted/ws/lsp?preset=stub&path=src/main.rs",
            server.port
        ))
        .await;
        match attempt {
            Err(tokio_tungstenite::tungstenite::Error::Http(response)) => {
                assert_eq!(response.status(), 401);
            }
            other => panic!("expected HTTP rejection, got {other:?}"),
        }

        // Correct token on the mounted route: the session runs.
        let mut client = connect(
            &server,
            "/mounted/ws/lsp?preset=stub&path=src/main.rs",
            server.token.as_deref(),
        )
        .await;
        expect_ready(&mut client).await;

        // The unmounted path is not a route when a base path is configured.
        let attempt = connect_async(format!(
            "ws://127.0.0.1:{}/ws/lsp?preset=stub&path=src/main.rs",
            server.port
        ))
        .await;
        match attempt {
            Err(tokio_tungstenite::tungstenite::Error::Http(response)) => {
                assert_eq!(response.status(), 404);
            }
            other => panic!("expected 404, got {other:?}"),
        }

        drop(client);
        cleanup(&server.dir).await;
    }
}
