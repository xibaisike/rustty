//! The reserved `vscode` `/ws/lsp` session: one editor socket ↔ one
//! extension-backed session inside ttyx's VS Code runtime
//! (add-vscode-language-facade task 5.1; design decisions 2 and 6).
//!
//! The browser wire protocol is unchanged — `ready` first, bare JSON-RPC text
//! frames in both directions, `error`/`exit` control envelopes. Only the far
//! end differs from a registry session: instead of a spawned child, a loopback
//! TCP connection to ttyx's relay in the VS Code server process, framed with
//! the same `Content-Length` codec ([`bridge::FrameParser`],
//! [`bridge::encode_frame`]).
//!
//! The relay's first frame is the session claim
//! `{"jsonrpc":"2.0","id":"ttyx-session","method":"ttyx/session",
//! "params":{"root":"<absolute workspace root>"}}`. The relay answers it once
//! the session's extension host started and a facade paired, then relays both
//! directions verbatim; frames the editor sent before that answer are held by
//! the relay, so this side never gates anything. The claim's own answer is
//! withheld from the editor (the browser never issued that id), and the
//! relay's `ttyx/exit` notification becomes the pinned `exit` frame with its
//! bounded reason in the `stderr` field.
//!
//! A `vscode` request never falls back to a registry preset: an unavailable
//! backend is an error frame, not a spawn.

use std::sync::Arc;

use axum::extract::ws::{CloseFrame, Message, WebSocket};
use serde_json::{json, Value};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::tcp::OwnedReadHalf;
use tokio::net::TcpStream;
use tokio::sync::mpsc;

use crate::config::Config;
use crate::lsp::bridge::{self, ChildExit, FrameParser};
use crate::lsp::ws::{reject, PingTimer, CLOSE_NORMAL, STDOUT_CHANNEL_CAPACITY};
use crate::lsp::{root, LspWsQuery};
use crate::projects::ProjectRegistry;
use crate::vscode::{Manager, ServerState};

/// The reserved preset id (design decision 5). It is never read from the
/// registry, so a preset that happens to carry this id cannot be spawned for
/// it.
pub(crate) const PRESET_ID: &str = "vscode";

/// The relay's session claim and its end-of-session notification
/// (`packages/vscode/server/relay/index.js`).
const SESSION_METHOD: &str = "ttyx/session";
const EXIT_METHOD: &str = "ttyx/exit";

/// The claim's JSON-RPC id: a string the browser's client never issues, so the
/// relay's answer is recognizable and never forwarded.
const SESSION_ID: &str = "ttyx-session";

/// ttyx's project markers for the workspace root (design decision 6): the
/// nearest ancestor of the opened file holding one of these, clamped at the
/// file root, is the folder the relay opens in the extension host.
const ROOT_MARKERS: [&str; 10] = [
    "Cargo.toml",
    "package.json",
    "pyproject.toml",
    "go.mod",
    "pom.xml",
    "build.gradle",
    "Gemfile",
    "composer.json",
    "mix.exs",
    ".git",
];

/// Bound on the reason the exit frame carries (the relay already bounds its
/// own text; this is the boundary on ttyx's side).
const MAX_REASON_CHARS: usize = 4096;

/// Read chunk size for the relay pump.
const READ_BUFFER_BYTES: usize = 16 * 1024;

/// Reason reported when the relay connection ends without an explicit reason.
const CLOSED_REASON: &str = "the VS Code language relay closed the session";

/// One frame from the relay, after the frames this side owns are taken out.
enum RelayEvent {
    /// A JSON-RPC message for the editor, forwarded verbatim.
    Message(String),
    /// The session ended; the reason goes into the exit frame.
    Exit(String),
    /// The relay accepted the session claim. Never forwarded.
    Claimed,
}

/// Serve one editor socket from the extension-backed session.
pub(crate) async fn handle(
    mut socket: WebSocket,
    config: Arc<Config>,
    vscode: Arc<Manager>,
    projects: Option<Arc<ProjectRegistry>>,
    query: LspWsQuery,
) {
    // 1. Server-side workspace setup, identical to a registry session: the
    //    browser only ever handles workspace-relative paths.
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
    let markers: Vec<String> = ROOT_MARKERS
        .iter()
        .map(|marker| marker.to_string())
        .collect();
    let workspace_root = match root::resolve_workspace_root(&file_root, workspace_path, &markers) {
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

    // 2. Backend availability: a `vscode` request never falls back to a
    //    registry preset (spec "Backend is unavailable").
    let status = vscode.status();
    let relay_address = match status.state {
        ServerState::Running => status.relay_address.clone(),
        _ => None,
    };
    let Some(relay_address) = relay_address else {
        reject(
            &mut socket,
            "spawn_failed",
            "the VS Code language backend is not running",
        )
        .await;
        return;
    };

    // 3. `ready` before anything is forwarded (pinned ordering); the client
    //    builds its `initialize` params from these two absolute paths.
    if socket
        .send(Message::Text(bridge::ready_frame(
            &workspace_root,
            &file_root,
        )))
        .await
        .is_err()
    {
        return;
    }

    // 4. Claim the session on the relay. An unreachable relay is an error
    //    frame, never a registry spawn.
    let stream = match TcpStream::connect(relay_address.as_str()).await {
        Ok(stream) => stream,
        Err(error) => {
            reject(
                &mut socket,
                "spawn_failed",
                &format!("cannot reach the VS Code language relay: {error}"),
            )
            .await;
            return;
        }
    };
    let (read_half, mut write_half) = stream.into_split();
    let claim = json!({
        "jsonrpc": "2.0",
        "id": SESSION_ID,
        "method": SESSION_METHOD,
        "params": { "root": workspace_root.to_string_lossy() },
    })
    .to_string();
    if write_half
        .write_all(&bridge::encode_frame(claim.as_bytes()))
        .await
        .is_err()
    {
        reject(
            &mut socket,
            "spawn_failed",
            "the VS Code language relay closed before the session started",
        )
        .await;
        return;
    }

    // 5. Pumps. The relay's frames arrive in wire order through one bounded
    //    channel, so an `exit` never overtakes a message sent before it.
    let (event_tx, mut event_rx) = mpsc::channel::<RelayEvent>(STDOUT_CHANNEL_CAPACITY);
    let read_task = tokio::spawn(pump(read_half, event_tx));
    let mut ping = PingTimer::new(config.ping_interval);
    let mut awaiting_pong = false;
    // `Some` exactly when the relay ended the session; `None` means the socket
    // (or liveness) ended first and nothing is reported to the client.
    let mut ended: Option<String> = None;

    loop {
        tokio::select! {
            incoming = socket.recv() => {
                match incoming {
                    // One client JSON-RPC message = one framed relay write.
                    Some(Ok(Message::Text(text))) => {
                        if write_half
                            .write_all(&bridge::encode_frame(text.as_bytes()))
                            .await
                            .is_err()
                        {
                            ended = Some(CLOSED_REASON.into());
                            break;
                        }
                    }
                    // Protocol: client → server frames are bare JSON-RPC text.
                    Some(Ok(Message::Binary(_))) | Some(Ok(Message::Ping(_))) => {}
                    Some(Ok(Message::Pong(_))) => awaiting_pong = false,
                    Some(Ok(Message::Close(_))) | None | Some(Err(_)) => break,
                }
            }
            event = event_rx.recv() => {
                match event {
                    Some(RelayEvent::Message(text)) => {
                        if socket.send(Message::Text(text)).await.is_err() {
                            break;
                        }
                    }
                    Some(RelayEvent::Exit(reason)) => {
                        ended = Some(reason);
                        break;
                    }
                    Some(RelayEvent::Claimed) => {}
                    None => {
                        ended = Some(CLOSED_REASON.into());
                        break;
                    }
                }
            }
            _ = ping.tick(), if ping.enabled() => {
                if awaiting_pong {
                    // Missed pong: the peer is gone (half-open TCP). Treated
                    // exactly like a socket close, so the relay session ends.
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

    // 6. Teardown. Closing the connection ends the relay's session and its
    //    extension host (spec "Session cleanup"), whichever side ended first.
    let _ = write_half.shutdown().await;
    read_task.abort();
    let _ = read_task.await;

    if let Some(reason) = ended {
        let _ = socket
            .send(Message::Text(bridge::exit_frame(
                ChildExit {
                    code: None,
                    signal: None,
                },
                &bounded_reason(&reason),
            )))
            .await;
        let _ = socket
            .send(Message::Close(Some(CloseFrame {
                code: CLOSE_NORMAL,
                reason: "language session ended".into(),
            })))
            .await;
    }
}

/// Forward every complete message from the relay, in order, withholding the
/// frames this side owns. Ends on EOF, on a framing error, or after an
/// end-of-session notification.
async fn pump(mut read: OwnedReadHalf, tx: mpsc::Sender<RelayEvent>) {
    let mut parser = FrameParser::new();
    let mut buffer = vec![0u8; READ_BUFFER_BYTES];
    loop {
        let read_bytes = match read.read(&mut buffer).await {
            Ok(0) | Err(_) => return,
            Ok(read_bytes) => read_bytes,
        };
        let messages = match parser.push(&buffer[..read_bytes]) {
            Ok(messages) => messages,
            Err(error) => {
                let _ = tx
                    .send(RelayEvent::Exit(format!(
                        "the relay sent a malformed frame: {error}"
                    )))
                    .await;
                return;
            }
        };
        for message in messages {
            let event = classify(String::from_utf8_lossy(&message).into_owned());
            let terminal = matches!(event, RelayEvent::Exit(_));
            if tx.send(event).await.is_err() || terminal {
                return;
            }
        }
    }
}

/// Sort one relay frame: verbatim for the editor, the claim's own answer, or
/// the end of the session. A frame that is not JSON is relayed untouched.
fn classify(text: String) -> RelayEvent {
    let Ok(value) = serde_json::from_str::<Value>(&text) else {
        return RelayEvent::Message(text);
    };
    if value.get("method").and_then(Value::as_str) == Some(EXIT_METHOD) {
        let reason = value
            .pointer("/params/reason")
            .and_then(Value::as_str)
            .unwrap_or("the language session ended");
        return RelayEvent::Exit(reason.to_string());
    }
    if value.get("method").is_none() && value.get("id").and_then(Value::as_str) == Some(SESSION_ID)
    {
        return match value.get("error") {
            Some(error) => RelayEvent::Exit(
                error
                    .get("message")
                    .and_then(Value::as_str)
                    .unwrap_or("the relay refused the session")
                    .to_string(),
            ),
            None => RelayEvent::Claimed,
        };
    }
    RelayEvent::Message(text)
}

fn bounded_reason(reason: &str) -> String {
    reason.chars().take(MAX_REASON_CHARS).collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::build_app_with_manager;
    use crate::config::Config;
    use crate::vscode::Status;
    use axum::Router;
    use futures_util::{SinkExt, StreamExt};
    use std::net::SocketAddr;
    use std::path::{Path, PathBuf};
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::Mutex;
    use std::time::{Duration, SystemTime, UNIX_EPOCH};
    use tokio_tungstenite::connect_async;
    use tokio_tungstenite::tungstenite::client::IntoClientRequest;
    use tokio_tungstenite::tungstenite::Message as WsMessage;
    use tokio_tungstenite::{MaybeTlsStream, WebSocketStream};

    type Client = WebSocketStream<MaybeTlsStream<tokio::net::TcpStream>>;

    const READ_TIMEOUT: Duration = Duration::from_secs(15);

    /// A registry stub that would prove a child was spawned: it records its
    /// argv to `probe`. No `vscode` session may ever produce that file.
    const PROBE_STUB: &str = r#"
'use strict';
require('fs').writeFileSync(process.argv[2], JSON.stringify(process.argv));
setInterval(() => {}, 1000);
"#;

    async fn temp_dir(tag: &str) -> PathBuf {
        let unique = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!(
            "ttyx-lsp-relay-{tag}-{}-{unique}",
            std::process::id()
        ));
        let _ = tokio::fs::remove_dir_all(&dir).await;
        tokio::fs::create_dir_all(&dir).await.unwrap();
        dir
    }

    /// What a fake relay observed: the session claims it received, the frames
    /// relayed afterwards, and whether ttyx closed the connection.
    #[derive(Default)]
    struct RelayLog {
        claims: Mutex<Vec<Value>>,
        frames: Mutex<Vec<Value>>,
        closed: AtomicBool,
    }

    struct FakeRelay {
        address: String,
        log: Arc<RelayLog>,
    }

    impl FakeRelay {
        async fn start() -> Self {
            let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
            let address = listener.local_addr().unwrap().to_string();
            let log = Arc::new(RelayLog::default());
            let task_log = log.clone();
            tokio::spawn(async move { serve_relay(listener, task_log).await });
            Self { address, log }
        }

        fn claims(&self) -> Vec<Value> {
            self.log.claims.lock().unwrap().clone()
        }

        fn frames(&self) -> Vec<Value> {
            self.log.frames.lock().unwrap().clone()
        }

        fn closed(&self) -> bool {
            self.log.closed.load(Ordering::SeqCst)
        }
    }

    /// The relay contract this session depends on: answer the first frame's
    /// claim, echo every later frame verbatim, and end the session with the
    /// `ttyx/exit` notification when the editor asks for it.
    async fn serve_relay(listener: tokio::net::TcpListener, log: Arc<RelayLog>) {
        let Ok((stream, _)) = listener.accept().await else {
            return;
        };
        let (mut read, mut write) = stream.into_split();
        let mut parser = FrameParser::new();
        let mut buffer = vec![0u8; 4096];
        let mut claimed = false;
        loop {
            let read_bytes = match read.read(&mut buffer).await {
                Ok(0) | Err(_) => {
                    log.closed.store(true, Ordering::SeqCst);
                    return;
                }
                Ok(read_bytes) => read_bytes,
            };
            let Ok(messages) = parser.push(&buffer[..read_bytes]) else {
                return;
            };
            for message in messages {
                let Ok(value) = serde_json::from_slice::<Value>(&message) else {
                    return;
                };
                if !claimed {
                    claimed = true;
                    log.claims.lock().unwrap().push(value.clone());
                    let answer = json!({
                        "jsonrpc": "2.0",
                        "id": value["id"],
                        "result": {
                            "root": value["params"]["root"],
                            "folder": "vscode-remote://127.0.0.1:1/workspace",
                        },
                    });
                    if write
                        .write_all(&bridge::encode_frame(answer.to_string().as_bytes()))
                        .await
                        .is_err()
                    {
                        return;
                    }
                    continue;
                }
                log.frames.lock().unwrap().push(value.clone());
                if value.get("method").and_then(Value::as_str) == Some("test/end") {
                    let exit = json!({
                        "jsonrpc": "2.0",
                        "method": EXIT_METHOD,
                        "params": { "reason": "the extension host exited" },
                    });
                    let _ = write
                        .write_all(&bridge::encode_frame(exit.to_string().as_bytes()))
                        .await;
                    let _ = write.shutdown().await;
                    return;
                }
                if write
                    .write_all(&bridge::encode_frame(&message))
                    .await
                    .is_err()
                {
                    return;
                }
            }
        }
    }

    struct TestServer {
        port: u16,
        dir: PathBuf,
        root: PathBuf,
        token: Option<String>,
    }

    /// Boot a real server whose VS Code manager is frozen on `status`.
    async fn start_server(dir: PathBuf, lsp: Value, status: Status) -> TestServer {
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
        config.file_root = Some(root.clone());
        let token = config.encoded_credential();
        let app: Router = build_app_with_manager(config, Arc::new(Manager::stub(status)))
            .await
            .expect("app builds");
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

    fn running(relay_address: Option<String>, extensions_dir: &Path) -> Status {
        Status {
            configured: true,
            state: ServerState::Running,
            pid: Some(1),
            base_url: Some("http://127.0.0.1:1".into()),
            relay_address,
            pipe_address: None,
            restarts: 0,
            last_error: None,
            extensions_dir: extensions_dir.to_path_buf(),
            builtin_extensions_dir: None,
            vsix_dir: None,
            install_results: Vec::new(),
            browser_extension_host: false,
            gallery_url: crate::config::DEFAULT_GALLERY_URL.to_string(),
        }
    }

    fn not_running(extensions_dir: &Path) -> Status {
        Status {
            state: ServerState::Starting,
            ..running(None, extensions_dir)
        }
    }

    /// A registry preset carrying the reserved id: it must never be spawned.
    fn reserved_preset(script: &Path, probe: &Path) -> Value {
        json!({
            "vscode": {
                "cmd": "node",
                "args": [script.to_string_lossy(), probe.to_string_lossy()],
                "languages": { "rs": "rust" }
            }
        })
    }

    async fn connect(server: &TestServer, path_and_query: &str) -> Client {
        let url = format!("ws://127.0.0.1:{}{}", server.port, path_and_query);
        let mut request = url.into_client_request().unwrap();
        if let Some(token) = server.token.as_deref() {
            request
                .headers_mut()
                .insert("authorization", format!("Basic {token}").parse().unwrap());
        }
        let (client, response) = connect_async(request).await.expect("ws handshake");
        assert_eq!(response.status(), 101);
        client
    }

    async fn next_text(client: &mut Client) -> Option<String> {
        loop {
            match tokio::time::timeout(READ_TIMEOUT, client.next())
                .await
                .expect("a frame within the read timeout")
            {
                Some(Ok(WsMessage::Text(text))) => return Some(text),
                Some(Ok(WsMessage::Binary(_)))
                | Some(Ok(WsMessage::Ping(_)))
                | Some(Ok(WsMessage::Pong(_)))
                | Some(Ok(WsMessage::Frame(_))) => continue,
                Some(Ok(WsMessage::Close(_))) | None | Some(Err(_)) => return None,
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

    async fn expect_closed(client: &mut Client) {
        match tokio::time::timeout(READ_TIMEOUT, client.next())
            .await
            .expect("close within the read timeout")
        {
            Some(Ok(WsMessage::Close(_))) | None => {}
            other => panic!("expected the socket to close, got {other:?}"),
        }
    }

    async fn canonical(path: PathBuf) -> String {
        tokio::fs::canonicalize(path)
            .await
            .unwrap()
            .to_string_lossy()
            .into_owned()
    }

    /// The claim is written after `ready`, so a test waits for the relay to
    /// have read it rather than assuming it already did.
    async fn wait_for_claims(relay: &FakeRelay) -> Vec<Value> {
        tokio::time::timeout(READ_TIMEOUT, async {
            loop {
                let claims = relay.claims();
                if !claims.is_empty() {
                    return claims;
                }
                tokio::time::sleep(Duration::from_millis(10)).await;
            }
        })
        .await
        .expect("the relay receives the session claim")
    }

    /// Task 5.1: the `ready` frame carries the marker-resolved workspace root
    /// and the file root, the relay is claimed with that root, both directions
    /// are relayed verbatim, the claim's own answer never reaches the editor,
    /// and the relay's end-of-session notification becomes the exit frame —
    /// all without spawning the registry preset that carries the reserved id.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn the_ready_frame_claims_the_root_and_relays_both_directions() {
        let dir = temp_dir("session").await;
        let root = dir.join("workspace");
        tokio::fs::create_dir_all(root.join("project/src"))
            .await
            .unwrap();
        tokio::fs::write(root.join("project/package.json"), "{}")
            .await
            .unwrap();
        let script = dir.join("probe.js");
        tokio::fs::write(&script, PROBE_STUB).await.unwrap();
        let probe = dir.join("probe.json");
        let relay = FakeRelay::start().await;
        let status = running(Some(relay.address.clone()), &dir);
        let server = start_server(dir, reserved_preset(&script, &probe), status).await;

        let mut client = connect(&server, "/ws/lsp?preset=vscode&path=project/src/main.ts").await;
        let ready = expect_ready(&mut client).await;
        assert_eq!(ready["root"], canonical(root.join("project")).await);
        assert_eq!(ready["fileRoot"], canonical(root.clone()).await);

        // The relay was claimed with the resolved root, not the file root.
        let claims = wait_for_claims(&relay).await;
        assert_eq!(claims.len(), 1, "{claims:?}");
        assert_eq!(claims[0]["method"], SESSION_METHOD);
        assert_eq!(claims[0]["params"]["root"], ready["root"]);

        // The first frame after `ready` is the editor's own message echoed
        // back: the claim's answer was withheld.
        let sent = r#"{"jsonrpc":"2.0","id":1,"method":"initialize"}"#;
        client
            .send(WsMessage::Text(sent.to_string()))
            .await
            .unwrap();
        assert_eq!(next_text(&mut client).await.as_deref(), Some(sent));
        assert_eq!(relay.frames()[0]["method"], "initialize");

        // The relay ends the session: an exit frame with the bounded reason.
        client
            .send(WsMessage::Text(
                json!({ "jsonrpc": "2.0", "method": "test/end" }).to_string(),
            ))
            .await
            .unwrap();
        let exit = next_json(&mut client).await;
        assert_eq!(exit["type"], "exit", "{exit}");
        assert!(exit.get("jsonrpc").is_none(), "control envelope: {exit}");
        assert!(exit["code"].is_null(), "{exit}");
        assert!(exit["signal"].is_null(), "{exit}");
        assert_eq!(exit["stderr"], "the extension host exited");
        expect_closed(&mut client).await;

        // No registry child was ever spawned for the reserved id.
        tokio::time::sleep(Duration::from_millis(300)).await;
        assert!(!probe.exists(), "the reserved id must not spawn a preset");

        let _ = tokio::fs::remove_dir_all(&server.dir).await;
    }

    /// Task 5.1: the workspace root is the nearest ancestor holding a ttyx
    /// project marker, and the file root is the fallback when none holds one.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn the_workspace_root_follows_the_project_marker_list() {
        let dir = temp_dir("markers").await;
        let root = dir.join("workspace");
        tokio::fs::create_dir_all(root.join("crate/src"))
            .await
            .unwrap();
        tokio::fs::write(root.join("crate/Cargo.toml"), "marker")
            .await
            .unwrap();
        tokio::fs::create_dir_all(root.join("loose")).await.unwrap();
        let relay = FakeRelay::start().await;
        let server =
            start_server(dir, json!({}), running(Some(relay.address.clone()), &root)).await;

        let mut client = connect(&server, "/ws/lsp?preset=vscode&path=crate/src/lib.rs").await;
        let ready = expect_ready(&mut client).await;
        assert_eq!(ready["root"], canonical(root.join("crate")).await);
        drop(client);

        let mut client = connect(&server, "/ws/lsp?preset=vscode&path=loose/notes.txt").await;
        let ready = expect_ready(&mut client).await;
        assert_eq!(ready["root"], canonical(root.clone()).await);
        drop(client);

        let _ = tokio::fs::remove_dir_all(&server.dir).await;
    }

    /// Post a JSON body over plain HTTP and return the parsed response.
    async fn post_json(server: &TestServer, path: &str, body: Value) -> Value {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let mut stream = tokio::net::TcpStream::connect(("127.0.0.1", server.port))
            .await
            .unwrap();
        let payload = body.to_string();
        let auth = server
            .token
            .as_deref()
            .map(|token| format!("Authorization: Basic {token}\r\n"))
            .unwrap_or_default();
        let request = format!(
            "POST {path} HTTP/1.1\r\nHost: 127.0.0.1\r\n{auth}Content-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{payload}",
            payload.len()
        );
        stream.write_all(request.as_bytes()).await.unwrap();
        let mut response = String::new();
        stream.read_to_string(&mut response).await.unwrap();
        let body = response.split("\r\n\r\n").nth(1).unwrap_or("{}");
        serde_json::from_str(body).unwrap_or(Value::Null)
    }

    /// The LSP workspace root resolves against the project the request names,
    /// and the ready frame reports that project's root — not the server-wide
    /// file root.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn the_workspace_root_follows_the_named_project() {
        let dir = temp_dir("project").await;
        let root = dir.join("workspace");
        tokio::fs::create_dir_all(root.join("crate/src"))
            .await
            .unwrap();
        tokio::fs::write(root.join("crate/Cargo.toml"), "marker")
            .await
            .unwrap();
        let second = dir.join("second");
        tokio::fs::create_dir_all(second.join("crate/src"))
            .await
            .unwrap();
        tokio::fs::write(second.join("crate/Cargo.toml"), "marker")
            .await
            .unwrap();
        let relay = FakeRelay::start().await;
        let server =
            start_server(dir, json!({}), running(Some(relay.address.clone()), &root)).await;

        // Register the second project.
        let body = post_json(
            &server,
            "/api/projects",
            json!({ "path": second.to_string_lossy() }),
        )
        .await;
        let project = body["id"].as_str().expect("a project id").to_string();

        // The same relative path resolves inside the named project.
        let mut client = connect(
            &server,
            &format!("/ws/lsp?preset=vscode&path=crate/src/lib.rs&project={project}"),
        )
        .await;
        let ready = expect_ready(&mut client).await;
        assert_eq!(ready["root"], canonical(second.join("crate")).await);
        assert_eq!(ready["fileRoot"], canonical(second.clone()).await);
        drop(client);

        // Without a project it resolves inside the default project.
        let mut client = connect(&server, "/ws/lsp?preset=vscode&path=crate/src/lib.rs").await;
        let ready = expect_ready(&mut client).await;
        assert_eq!(ready["root"], canonical(root.join("crate")).await);
        assert_eq!(ready["fileRoot"], canonical(root.clone()).await);
        drop(client);

        // A path that leaves the project is refused before the relay is
        // contacted.
        let mut client = connect(
            &server,
            &format!("/ws/lsp?preset=vscode&path=../outside.rs&project={project}"),
        )
        .await;
        expect_error(&mut client, "invalid_path").await;
        expect_closed(&mut client).await;
        drop(client);

        let _ = tokio::fs::remove_dir_all(&server.dir).await;
    }

    /// Task 5.1: an empty, absolute, or escaping path is rejected before the
    /// relay is contacted at all.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn invalid_paths_are_rejected_without_reaching_the_relay() {
        let dir = temp_dir("invalid").await;
        let relay = FakeRelay::start().await;
        let status = running(Some(relay.address.clone()), &dir);
        let server = start_server(dir, json!({}), status).await;

        for query in [
            "/ws/lsp?preset=vscode&path=..%2Foutside.rs",
            "/ws/lsp?preset=vscode&path=%2Fetc%2Fpasswd",
            "/ws/lsp?preset=vscode&path=",
            "/ws/lsp?preset=vscode",
        ] {
            let mut client = connect(&server, query).await;
            expect_error(&mut client, "invalid_path").await;
            expect_closed(&mut client).await;
        }

        assert!(relay.claims().is_empty(), "no session may be claimed");
        let _ = tokio::fs::remove_dir_all(&server.dir).await;
    }

    /// Task 5.1: a running backend whose relay cannot be reached answers an
    /// error frame after `ready` and never falls back to a registry preset.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn an_unreachable_relay_answers_an_error_frame() {
        let dir = temp_dir("unreachable").await;
        let script = dir.join("probe.js");
        tokio::fs::write(&script, PROBE_STUB).await.unwrap();
        let probe = dir.join("probe.json");
        // A port nothing listens on: reserve it, then release it.
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap().to_string();
        drop(listener);
        let status = running(Some(address), &dir);
        let server = start_server(dir, reserved_preset(&script, &probe), status).await;

        let mut client = connect(&server, "/ws/lsp?preset=vscode&path=src/main.rs").await;
        expect_ready(&mut client).await;
        let error = expect_error(&mut client, "spawn_failed").await;
        assert!(
            error["message"].as_str().unwrap().contains("relay"),
            "{error}"
        );
        expect_closed(&mut client).await;

        tokio::time::sleep(Duration::from_millis(300)).await;
        assert!(!probe.exists(), "no registry child may be spawned");

        let _ = tokio::fs::remove_dir_all(&server.dir).await;
    }

    /// Task 5.1: while the backend is not running the reserved id is refused
    /// outright — no `ready`, no relay connection, no registry child.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn a_backend_that_is_not_running_never_spawns_a_registry_child() {
        let dir = temp_dir("not-running").await;
        let script = dir.join("probe.js");
        tokio::fs::write(&script, PROBE_STUB).await.unwrap();
        let probe = dir.join("probe.json");
        let status = not_running(&dir);
        let server = start_server(dir, reserved_preset(&script, &probe), status).await;

        let mut client = connect(&server, "/ws/lsp?preset=vscode&path=src/main.rs").await;
        let error = expect_error(&mut client, "spawn_failed").await;
        assert!(
            error["message"].as_str().unwrap().contains("not running"),
            "{error}"
        );
        expect_closed(&mut client).await;

        tokio::time::sleep(Duration::from_millis(300)).await;
        assert!(!probe.exists(), "no registry child may be spawned");

        let _ = tokio::fs::remove_dir_all(&server.dir).await;
    }

    /// Task 5.1: an editor that goes away ends the relay session, so the
    /// extension host does not outlive the connection that claimed it.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn closing_the_socket_ends_the_relay_session() {
        let dir = temp_dir("cleanup").await;
        let relay = FakeRelay::start().await;
        let status = running(Some(relay.address.clone()), &dir);
        let server = start_server(dir, json!({}), status).await;

        let mut client = connect(&server, "/ws/lsp?preset=vscode&path=src/main.rs").await;
        expect_ready(&mut client).await;
        drop(client);

        tokio::time::timeout(READ_TIMEOUT, async {
            while !relay.closed() {
                tokio::time::sleep(Duration::from_millis(20)).await;
            }
        })
        .await
        .expect("the relay connection is closed");

        let _ = tokio::fs::remove_dir_all(&server.dir).await;
    }
}
