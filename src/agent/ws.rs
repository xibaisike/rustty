//! `/ws/agent` — the dedicated byte-pipe WebSocket for agent runs
//! (add-agent-notebook-mvp task 6.4; design D3 Option 2, D5 replay).
//!
//! # Wire protocol (client-facing description: `PROTOCOL.md` next door)
//!
//! Binary frames whose FIRST BYTE is a tag, the same 1-byte-tagged framing
//! convention as the main terminal WebSocket (`src/ws.rs`). The agent channel
//! uses its own tag namespace:
//!
//! ```text
//! client → server  (exactly one JSON attach message, Text or Binary):
//!   {"runId": "...", "since_bytes": <u64>, "AuthToken": "..."}
//!     - runId        : id from POST /api/agent/runs
//!     - since_bytes  : count of log bytes the client has ALREADY PERSISTED
//!                      (its sidecar byte length; 0 = full replay).
//!     - AuthToken    : base64 credential, required when the server runs with
//!                      --credential (mirrors the main WS handshake; the
//!                      route is additionally behind the shared auth
//!                      middleware, so unauthenticated upgrades never reach
//!                      this handler).
//!
//! server → client  (Binary, tag byte + payload):
//!   'A' ack      : JSON {"runId","logLen","state","replayBytes"} — always
//!                  the first frame; logLen is the attach-time log length and
//!                  replayBytes = logLen - since_bytes.
//!   'O' stdout   : raw stdout bytes, verbatim and in order. Replay and live
//!                  bytes are indistinguishable on purpose — both come from
//!                  the same append-only log, exactly once.
//!   'E' stderr   : raw stderr bytes, live-only (stderr is diagnostics and is
//!                  NOT persisted; history before attach is unavailable).
//!   'X' exit     : JSON {"code":<i32|null>,"signal":<i32|null>} — final
//!                  frame; the server closes the socket right after. Signal
//!                  death (incl. DELETE kills) leaves "code" null.
//!   '!' error    : JSON {"error":"bad_attach"|"auth_failed"|"unknown_run"|
//!                  "invalid_offset"|"log_error","message":"..."} — final
//!                  frame; the server closes with WS code 1008.
//! ```
//!
//! # Exactly-once replay
//!
//! The log FILE is the only byte source; progress notifications merely say
//! "the log grew to N". The handler subscribes to progress BEFORE snapshotting
//! the log length, replays `[since_bytes, log_len)`, then re-reads the file
//! from its own `delivered` watermark whenever the published length advances.
//! Combined with the pump's append-then-notify ordering (`spawn.rs`), a
//! reconnecting client that passes its persisted byte count receives every
//! byte exactly once — no gaps, no duplicates, no server-side framing.
//! An offset EQUAL to the log length attaches live-only; an offset BEYOND it
//! is rejected with `invalid_offset` (spec "Reconnect replay from byte
//! offset").
//!
//! Runs are watcher-independent: detaching (or never attaching) never pauses
//! or kills a run (spec "Log outlives disconnection").

use axum::extract::ws::{CloseFrame, Message, WebSocket};
use serde::Deserialize;
use std::io::SeekFrom;
use std::sync::Arc;
use tokio::io::{AsyncReadExt, AsyncSeekExt};
use tokio::sync::broadcast;

use crate::agent::spawn::AgentManager;
use crate::config::Config;

/// WS close codes used by this protocol (axum 0.7 carries raw u16 codes):
/// 1000 after a delivered exit frame, 1008 (policy violation) after an
/// error frame.
const CLOSE_NORMAL: u16 = 1000;
const CLOSE_POLICY_VIOLATION: u16 = 1008;

/// Attach acknowledgement: replay metadata the client validates against its
/// persisted sidecar before consuming bytes.
pub const OUT_ACK: u8 = b'A';
/// Raw stdout bytes (replay + live, verbatim, in order).
pub const OUT_STDOUT: u8 = b'O';
/// Raw stderr bytes (live-only, separate channel — stdout stays parseable).
pub const OUT_STDERR: u8 = b'E';
/// Exit report `{"code","signal"}`; always the final data frame.
pub const OUT_EXIT: u8 = b'X';
/// Attach/protocol error; always followed by a WS close (code 1008).
pub const OUT_ERROR: u8 = b'!';

/// Frame size for log reads, matching the main WS replay chunking.
const SEND_CHUNK_SIZE: usize = 32 * 1024;

/// The one message a client sends on this socket (see module docs).
/// Primary field spellings follow the spec's attach shape
/// `{runId, since_bytes}` plus the main WS's `AuthToken`; aliases tolerate
/// the other common casings so client authors can't trip on them.
#[derive(Debug, Deserialize)]
struct AttachMessage {
    #[serde(rename = "runId", alias = "run_id")]
    run_id: String,
    /// Bytes the client has already persisted; omitted = 0 (full replay).
    #[serde(default, alias = "sinceBytes")]
    since_bytes: u64,
    #[serde(
        default,
        rename = "AuthToken",
        alias = "auth_token",
        alias = "authToken"
    )]
    auth_token: Option<String>,
}

pub async fn handle(mut socket: WebSocket, config: Arc<Config>, agents: Arc<AgentManager>) {
    // 1. Wait for the single attach message. Protocol pings are answered by
    //    axum itself; everything non-attach is ignored, closes end the socket.
    let attach = loop {
        match socket.recv().await {
            Some(Ok(Message::Text(text))) => match serde_json::from_str::<AttachMessage>(&text) {
                Ok(attach) => break attach,
                Err(e) => {
                    send_error(
                        &mut socket,
                        "bad_attach",
                        &format!("invalid attach JSON: {e}"),
                    )
                    .await;
                    return;
                }
            },
            Some(Ok(Message::Binary(bytes))) => {
                match serde_json::from_slice::<AttachMessage>(&bytes) {
                    Ok(attach) => break attach,
                    Err(e) => {
                        send_error(
                            &mut socket,
                            "bad_attach",
                            &format!("invalid attach JSON: {e}"),
                        )
                        .await;
                        return;
                    }
                }
            }
            Some(Ok(Message::Ping(_))) | Some(Ok(Message::Pong(_))) => continue,
            // Close or transport error before attach: leave silently.
            _ => return,
        }
    };

    // 2. Message-level credential check, following the main WS AuthToken
    //    pattern. The route-level auth middleware already rejected
    //    unauthenticated UPGRADE requests; this is defense in depth for
    //    token-carrying clients (spec "Authenticated agent-run access").
    if let Some(expected) = config.encoded_credential() {
        if attach.auth_token.as_deref() != Some(expected.as_str()) {
            send_error(
                &mut socket,
                "auth_failed",
                "attach AuthToken does not match the server credential",
            )
            .await;
            return;
        }
    }

    // 3. Run lookup. Unknown ids (including every id from before a server
    //    restart — the registry starts empty) are rejected, never attached.
    let Some(run) = agents.get(&attach.run_id) else {
        send_error(
            &mut socket,
            "unknown_run",
            &format!("run `{}` is unknown", attach.run_id),
        )
        .await;
        return;
    };

    // 4. Subscribe BEFORE snapshotting the log length, so every byte written
    //    after the snapshot also produces a progress notification: nothing
    //    can slip between the replay read and the live tail.
    let mut progress_rx = run.subscribe_progress();
    let mut stderr_rx = run.subscribe_stderr();
    let mut stderr_open = true;

    let snapshot = run.progress();
    if attach.since_bytes > snapshot.log_len {
        // Spec "Invalid offset rejected": beyond the log = client is confused
        // (or the registry restarted); refuse instead of inventing bytes.
        send_error(
            &mut socket,
            "invalid_offset",
            &format!(
                "since_bytes {} exceeds log length {}",
                attach.since_bytes, snapshot.log_len
            ),
        )
        .await;
        return;
    }

    // 5. Ack: replay metadata first, so the client can sanity-check its
    //    persisted offset against the server's log before any bytes flow.
    let ack = serde_json::json!({
        "runId": run.id,
        "logLen": snapshot.log_len,
        "state": if snapshot.exit.is_some() { "exited" } else { "running" },
        "replayBytes": snapshot.log_len - attach.since_bytes,
    });
    if !send_json_frame(&mut socket, OUT_ACK, &ack).await {
        return;
    }

    // 6. Replay `log[since_bytes..log_len)`, then tail the file live.
    let mut file = match tokio::fs::File::open(&run.log_path).await {
        Ok(file) => file,
        Err(e) => {
            send_error(&mut socket, "log_error", &e.to_string()).await;
            return;
        }
    };
    let mut delivered = attach.since_bytes;
    if !send_log_bytes(&mut socket, &mut file, delivered, snapshot.log_len).await {
        return;
    }
    delivered = snapshot.log_len;

    loop {
        // Drain everything the publisher has already announced...
        let progress = *progress_rx.borrow_and_update();
        if progress.log_len > delivered {
            if !send_log_bytes(&mut socket, &mut file, delivered, progress.log_len).await {
                return;
            }
            delivered = progress.log_len;
        }
        // ...then report exit ONLY after the final bytes: the supervisor
        // publishes exit strictly after the last log_len update.
        if let Some(exit) = progress.exit {
            let payload = serde_json::json!({ "code": exit.code, "signal": exit.signal });
            if !send_json_frame(&mut socket, OUT_EXIT, &payload).await {
                return;
            }
            let _ = socket
                .send(Message::Close(Some(CloseFrame {
                    code: CLOSE_NORMAL,
                    reason: "run exited".into(),
                })))
                .await;
            return;
        }

        tokio::select! {
            changed = progress_rx.changed() => {
                // Sender dropped = the registry went away (server shutdown).
                if changed.is_err() {
                    return;
                }
            }
            chunk = stderr_rx.recv(), if stderr_open => {
                match chunk {
                    Ok(bytes) => {
                        let mut frame = Vec::with_capacity(bytes.len() + 1);
                        frame.push(OUT_STDERR);
                        frame.extend_from_slice(&bytes);
                        if socket.send(Message::Binary(frame)).await.is_err() {
                            return;
                        }
                    }
                    // A lagging watcher loses stderr chunks only; stdout
                    // bytes are safe in the log and still replayable.
                    Err(broadcast::error::RecvError::Lagged(_)) => {}
                    // Stderr pump finished (child closed its stderr).
                    Err(broadcast::error::RecvError::Closed) => stderr_open = false,
                }
            }
            incoming = socket.recv() => {
                match incoming {
                    Some(Ok(Message::Close(_))) | None => return,
                    Some(Err(_)) => return,
                    // Post-attach client traffic is ignored by protocol.
                    _ => {}
                }
            }
        }
    }
}

/// Send `log[from..to]` as stdout frames of at most [`SEND_CHUNK_SIZE`].
/// Returns false when the socket or the log read failed (attach aborted).
async fn send_log_bytes(
    socket: &mut WebSocket,
    file: &mut tokio::fs::File,
    from: u64,
    to: u64,
) -> bool {
    if from >= to {
        return true;
    }
    if file.seek(SeekFrom::Start(from)).await.is_err() {
        return false;
    }
    let mut buffer = vec![0u8; SEND_CHUNK_SIZE];
    let mut remaining = to - from;
    while remaining > 0 {
        let want = (remaining as usize).min(buffer.len());
        match file.read(&mut buffer[..want]).await {
            // The log is append-only and `to` is a published watermark, so a
            // short read is impossible unless the file was tampered with.
            Ok(0) => return false,
            Ok(n) => {
                let mut frame = Vec::with_capacity(n + 1);
                frame.push(OUT_STDOUT);
                frame.extend_from_slice(&buffer[..n]);
                if socket.send(Message::Binary(frame)).await.is_err() {
                    return false;
                }
                remaining -= n as u64;
            }
            Err(_) => return false,
        }
    }
    true
}

async fn send_json_frame(socket: &mut WebSocket, tag: u8, value: &serde_json::Value) -> bool {
    let mut frame = vec![tag];
    frame.extend_from_slice(value.to_string().as_bytes());
    socket.send(Message::Binary(frame)).await.is_ok()
}

/// Error frame + policy-violation close: the documented rejection path.
async fn send_error(socket: &mut WebSocket, code: &str, message: &str) {
    let payload = serde_json::json!({ "error": code, "message": message });
    let _ = send_json_frame(socket, OUT_ERROR, &payload).await;
    let _ = socket
        .send(Message::Close(Some(CloseFrame {
            code: CLOSE_POLICY_VIOLATION,
            reason: code.to_string().into(),
        })))
        .await;
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::build_app;
    use crate::config::Config;
    use axum::Router;
    use futures_util::{SinkExt, StreamExt};
    use serde_json::{json, Value};
    use std::net::SocketAddr;
    use std::path::PathBuf;
    use std::time::{Duration, SystemTime, UNIX_EPOCH};
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio_tungstenite::connect_async;
    use tokio_tungstenite::tungstenite::client::IntoClientRequest;
    use tokio_tungstenite::tungstenite::Message as WsMessage;
    use tokio_tungstenite::MaybeTlsStream;
    use tokio_tungstenite::WebSocketStream;

    type Client = WebSocketStream<MaybeTlsStream<tokio::net::TcpStream>>;

    async fn temp_dir(tag: &str) -> PathBuf {
        let unique = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!(
            "ttyx-agent-ws-{tag}-{}-{unique}",
            std::process::id()
        ));
        let _ = tokio::fs::remove_dir_all(&dir).await;
        tokio::fs::create_dir_all(&dir).await.unwrap();
        dir
    }

    /// Boot a REAL server on an ephemeral port (spec rule: never a fixed
    /// port) and return the port plus the agent log dir.
    async fn start_server(engines: Value, credential: Option<&str>) -> (u16, PathBuf) {
        let dir = temp_dir("server").await;
        let engines_path = dir.join("engines.json");
        tokio::fs::write(&engines_path, json!({ "engines": engines }).to_string())
            .await
            .unwrap();
        let mut config = Config::test_default();
        config.engines_config = Some(engines_path);
        config.agent_log_dir = Some(dir.join("logs"));
        config.credential = credential.map(str::to_string);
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
        (port, dir)
    }

    /// Minimal HTTP/1.1 JSON call over a raw socket (no extra dev-deps):
    /// enough for the run lifecycle around the WS assertions.
    async fn http_json(
        port: u16,
        method: &str,
        path: &str,
        body: Option<&str>,
        token: Option<&str>,
    ) -> (u16, Value) {
        let mut stream = tokio::net::TcpStream::connect(("127.0.0.1", port))
            .await
            .unwrap();
        let body = body.unwrap_or("");
        let mut head = format!(
            "{method} {path} HTTP/1.1\r\n\
             host: 127.0.0.1:{port}\r\n\
             content-type: application/json\r\n\
             content-length: {}\r\n\
             connection: close\r\n",
            body.len()
        );
        if let Some(token) = token {
            head.push_str(&format!("authorization: Basic {token}\r\n"));
        }
        head.push_str("\r\n");
        stream.write_all(head.as_bytes()).await.unwrap();
        stream.write_all(body.as_bytes()).await.unwrap();
        let mut raw = Vec::new();
        stream.read_to_end(&mut raw).await.unwrap();
        let text = String::from_utf8_lossy(&raw).into_owned();
        let (head, rest) = text.split_once("\r\n\r\n").expect("header terminator");
        let status: u16 = head
            .split_whitespace()
            .nth(1)
            .expect("status code")
            .parse()
            .expect("numeric status");
        (
            status,
            serde_json::from_str(rest.trim()).unwrap_or(Value::Null),
        )
    }

    async fn create_run(port: u16, token: Option<&str>, engine: &str, prompt: &str) -> String {
        let body = json!({ "engine": engine, "cwd": "/tmp", "prompt": prompt }).to_string();
        let (status, json) = http_json(port, "POST", "/api/agent/runs", Some(&body), token).await;
        assert_eq!(status, 201, "create run: {json}");
        json["id"].as_str().unwrap().to_string()
    }

    /// One parsed server frame.
    #[derive(Debug)]
    enum Frame {
        Ack(Value),
        Stdout(Vec<u8>),
        Stderr(Vec<u8>),
        Exit(Value),
        Error(Value),
        UnknownTag(u8),
    }

    fn parse_frame(bytes: &[u8]) -> Frame {
        let (tag, payload) = bytes.split_first().expect("non-empty frame");
        match *tag {
            OUT_ACK => Frame::Ack(serde_json::from_slice(payload).unwrap()),
            OUT_STDOUT => Frame::Stdout(payload.to_vec()),
            OUT_STDERR => Frame::Stderr(payload.to_vec()),
            OUT_EXIT => Frame::Exit(serde_json::from_slice(payload).unwrap()),
            OUT_ERROR => Frame::Error(serde_json::from_slice(payload).unwrap()),
            other => Frame::UnknownTag(other),
        }
    }

    /// Next data frame; protocol noise is skipped, socket end yields None.
    async fn next_frame(client: &mut Client) -> Option<Frame> {
        loop {
            match client.next().await {
                Some(Ok(WsMessage::Binary(bytes))) if !bytes.is_empty() => {
                    return Some(parse_frame(&bytes))
                }
                Some(Ok(WsMessage::Close(_))) | None => return None,
                Some(Err(_)) => return None,
                // Text frames / pings / empty binaries: not part of the
                // server→client protocol; skip.
                _ => continue,
            }
        }
    }

    async fn attach(port: u16, attach: Value, token: Option<&str>) -> Client {
        let mut request = format!("ws://127.0.0.1:{port}/ws/agent")
            .into_client_request()
            .unwrap();
        if let Some(token) = token {
            request
                .headers_mut()
                .insert("authorization", format!("Basic {token}").parse().unwrap());
        }
        let (mut client, response) = connect_async(request).await.expect("ws handshake");
        assert_eq!(response.status(), 101);
        client
            .send(WsMessage::Text(attach.to_string()))
            .await
            .unwrap();
        client
    }

    /// Expect the ack frame first and return it.
    async fn expect_ack(client: &mut Client) -> Value {
        match tokio::time::timeout(Duration::from_secs(10), next_frame(client))
            .await
            .expect("ack frame within 10s")
        {
            Some(Frame::Ack(ack)) => ack,
            other => panic!("expected ack frame, got {other:?}"),
        }
    }

    async fn expect_error(client: &mut Client) -> Value {
        match tokio::time::timeout(Duration::from_secs(10), next_frame(client))
            .await
            .expect("error frame within 10s")
        {
            Some(Frame::Error(error)) => error,
            other => panic!("expected error frame, got {other:?}"),
        }
    }

    /// Task 6.4 headline: disconnect mid-run, reattach with the persisted
    /// byte count — the union of first-attach bytes and replayed bytes
    /// equals the full log EXACTLY ONCE, and the run kept executing with
    /// zero watchers in between.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn midrun_disconnect_and_reattach_is_exactly_once() {
        // 5 bytes every 0.6s: 20 bytes total, deterministic chunk rhythm.
        let (port, dir) = start_server(
            json!({
                "chunky": {
                    "cmd": "/bin/sh",
                    "args": ["-c", "printf 'AAAA\\n'; sleep 0.6; printf 'BBBB\\n'; sleep 0.6; printf 'CCCC\\n'; sleep 0.6; printf 'DDDD\\n'"]
                }
            }),
            None,
        )
        .await;
        let run_id = create_run(port, None, "chunky", "").await;

        // First attach: persist stdout bytes, drop the socket mid-run.
        let mut client = attach(port, json!({ "runId": run_id, "since_bytes": 0 }), None).await;
        let ack = expect_ack(&mut client).await;
        assert_eq!(ack["runId"], run_id);
        let mut persisted: Vec<u8> = Vec::new();
        while persisted.len() < 10 {
            match tokio::time::timeout(Duration::from_secs(10), next_frame(&mut client))
                .await
                .expect("stdout frames keep arriving")
            {
                Some(Frame::Stdout(bytes)) => persisted.extend_from_slice(&bytes),
                Some(Frame::Exit(_)) => break, // run finished first (slow CI)
                other => panic!("expected stdout, got {other:?}"),
            }
        }
        let first_attach_len = persisted.len();
        assert!(first_attach_len >= 10, "watched at least two chunks");
        drop(client); // unclean mid-run disconnect

        // Zero watchers: the run keeps executing and the log keeps growing.
        tokio::time::sleep(Duration::from_millis(700)).await;
        let (status, detail) = http_json(
            port,
            "GET",
            &format!("/api/agent/runs/{run_id}"),
            None,
            None,
        )
        .await;
        assert_eq!(status, 200);
        assert_eq!(detail["state"], "running");
        assert!(
            detail["logLen"].as_u64().unwrap() > first_attach_len as u64,
            "log grew without watchers: {detail}"
        );

        // Reattach with the PERSISTED count as resume point (design D5).
        let mut client = attach(
            port,
            json!({ "runId": run_id, "since_bytes": first_attach_len }),
            None,
        )
        .await;
        let ack = expect_ack(&mut client).await;
        assert!(ack["logLen"].as_u64().unwrap() >= first_attach_len as u64);
        assert_eq!(
            ack["replayBytes"].as_u64().unwrap(),
            ack["logLen"].as_u64().unwrap() - first_attach_len as u64
        );

        let mut tail: Vec<u8> = Vec::new();
        let exit = loop {
            match tokio::time::timeout(Duration::from_secs(15), next_frame(&mut client))
                .await
                .expect("frames until exit")
            {
                Some(Frame::Stdout(bytes)) => tail.extend_from_slice(&bytes),
                Some(Frame::Exit(exit)) => break exit,
                Some(Frame::Stderr(_)) => continue,
                other => panic!("expected stdout/exit, got {other:?}"),
            }
        };
        assert_eq!(exit["code"], 0);
        assert!(exit["signal"].is_null());

        // Union == full log, exactly once: first attach owns [0, N) and the
        // reattach replay+live owns [N, end) with no gap and no duplication.
        let log = tokio::fs::read(dir.join("logs").join(format!("{run_id}.log")))
            .await
            .unwrap();
        assert_eq!(log.len(), 20);
        assert_eq!(persisted, log[..first_attach_len]);
        assert_eq!(tail, log[first_attach_len..]);
        let mut union = persisted.clone();
        union.extend_from_slice(&tail);
        assert_eq!(union, log);

        let _ = tokio::fs::remove_dir_all(&dir).await;
    }

    /// Offset rules: `since_bytes == logLen` attaches live-only (here: an
    /// immediate exit frame on a finished run), `since_bytes > logLen` and
    /// unknown runs are rejected with an error frame + close, and a
    /// malformed attach message never reaches the run.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn offsets_beyond_log_length_and_unknown_runs_are_rejected() {
        let (port, dir) = start_server(
            json!({
                "quick": { "cmd": "/bin/sh", "args": ["-c", "printf 'done\\n'"] }
            }),
            None,
        )
        .await;
        let run_id = create_run(port, None, "quick", "").await;
        // Let the run finish so logLen is final (5 bytes).
        let detail = loop {
            let (_, detail) = http_json(
                port,
                "GET",
                &format!("/api/agent/runs/{run_id}"),
                None,
                None,
            )
            .await;
            if detail["state"] == "exited" {
                break detail;
            }
            tokio::time::sleep(Duration::from_millis(25)).await;
        };
        let log_len = detail["logLen"].as_u64().unwrap();
        assert_eq!(log_len, 5);

        // Equal offset = live-only attach: no stdout replay, just the exit.
        let mut client = attach(
            port,
            json!({ "runId": run_id, "since_bytes": log_len }),
            None,
        )
        .await;
        let ack = expect_ack(&mut client).await;
        assert_eq!(ack["replayBytes"], 0);
        assert_eq!(ack["state"], "exited");
        match next_frame(&mut client).await {
            Some(Frame::Exit(exit)) => assert_eq!(exit["code"], 0),
            other => panic!("expected exit frame, got {other:?}"),
        }

        // Over-length offset: rejected.
        let mut client = attach(
            port,
            json!({ "runId": run_id, "since_bytes": log_len + 100 }),
            None,
        )
        .await;
        let error = expect_error(&mut client).await;
        assert_eq!(error["error"], "invalid_offset");
        assert!(
            client
                .next()
                .await
                .map(|m| matches!(m, Ok(WsMessage::Close(_)) | Err(_)))
                .unwrap_or(true),
            "socket closed after error"
        );

        // Unknown run (e.g. an id from before a server restart).
        let mut client = attach(
            port,
            json!({ "runId": "run-from-a-past-life", "since_bytes": 0 }),
            None,
        )
        .await;
        let error = expect_error(&mut client).await;
        assert_eq!(error["error"], "unknown_run");

        // Malformed attach JSON.
        let mut client = attach(port, json!({ "since_bytes": 0 }), None).await; // no runId
        let error = expect_error(&mut client).await;
        assert_eq!(error["error"], "bad_attach");

        // Full replay still works for a finished run (since_bytes 0).
        let mut client = attach(port, json!({ "runId": run_id, "since_bytes": 0 }), None).await;
        let ack = expect_ack(&mut client).await;
        assert_eq!(ack["replayBytes"], log_len);
        let mut replayed = Vec::new();
        loop {
            match next_frame(&mut client).await {
                Some(Frame::Stdout(bytes)) => replayed.extend_from_slice(&bytes),
                Some(Frame::Exit(_)) => break,
                other => panic!("expected replay+exit, got {other:?}"),
            }
        }
        assert_eq!(replayed, b"done\n");

        let _ = tokio::fs::remove_dir_all(&dir).await;
    }

    /// Spec "Stderr separated": diagnostics arrive on their own tag while
    /// the stdout channel stays a clean byte stream.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn stderr_arrives_on_a_separate_tag() {
        let (port, dir) = start_server(
            json!({
                "noisy": {
                    // 1s head start so the attach precedes any output:
                    // stderr is live-only and cannot be replayed.
                    "cmd": "/bin/sh",
                    "args": ["-c", "sleep 1; printf 'out1\\n'; printf 'err1\\n' >&2; sleep 0.3; printf 'out2\\n'; printf 'err2\\n' >&2"]
                }
            }),
            None,
        )
        .await;
        let run_id = create_run(port, None, "noisy", "").await;
        let mut client = attach(port, json!({ "runId": run_id, "since_bytes": 0 }), None).await;
        expect_ack(&mut client).await;

        let mut stdout = Vec::new();
        let mut stderr = Vec::new();
        loop {
            match tokio::time::timeout(Duration::from_secs(15), next_frame(&mut client))
                .await
                .expect("frames until exit")
            {
                Some(Frame::Stdout(bytes)) => stdout.extend_from_slice(&bytes),
                Some(Frame::Stderr(bytes)) => stderr.extend_from_slice(&bytes),
                Some(Frame::Exit(exit)) => {
                    assert_eq!(exit["code"], 0);
                    break;
                }
                other => panic!("unexpected frame {other:?}"),
            }
        }
        assert_eq!(stdout, b"out1\nout2\n", "stdout stays clean");
        assert_eq!(stderr, b"err1\nerr2\n", "stderr on its own channel");

        // The persisted log holds stdout ONLY — exactly the 'O' channel.
        let log = tokio::fs::read(dir.join("logs").join(format!("{run_id}.log")))
            .await
            .unwrap();
        assert_eq!(log, stdout);

        let _ = tokio::fs::remove_dir_all(&dir).await;
    }

    /// Spec "Killing a run": DELETE while a watcher is attached pushes the
    /// exit frame (signal death: code null, signal 9) down the live socket.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn delete_pushes_exit_frame_to_attached_watcher() {
        let (port, dir) = start_server(
            json!({
                "sleeper": { "cmd": "/bin/sh", "args": ["-c", "exec sleep 30"] }
            }),
            None,
        )
        .await;
        let run_id = create_run(port, None, "sleeper", "").await;
        let mut client = attach(port, json!({ "runId": run_id, "since_bytes": 0 }), None).await;
        let ack = expect_ack(&mut client).await;
        assert_eq!(ack["state"], "running");

        let (status, report) = http_json(
            port,
            "DELETE",
            &format!("/api/agent/runs/{run_id}"),
            None,
            None,
        )
        .await;
        assert_eq!(status, 200);
        assert_eq!(report["state"], "exited");

        match tokio::time::timeout(Duration::from_secs(10), next_frame(&mut client))
            .await
            .expect("exit frame after kill")
        {
            Some(Frame::Exit(exit)) => {
                assert!(exit["code"].is_null());
                #[cfg(unix)]
                assert_eq!(exit["signal"], 9);
            }
            other => panic!("expected exit frame, got {other:?}"),
        }

        let _ = tokio::fs::remove_dir_all(&dir).await;
    }

    /// Spec "Authenticated agent-run access" on the WS: the shared auth
    /// middleware rejects the UPGRADE itself (401, no socket), and with a
    /// valid upgrade a wrong attach AuthToken is refused before any run
    /// lookup — nothing is attached in either case.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn ws_requires_authentication_at_both_layers() {
        let (port, dir) = start_server(
            json!({
                "quick": { "cmd": "/bin/sh", "args": ["-c", "printf 'x'"] }
            }),
            Some("user:pass"),
        )
        .await;
        let token = base64_credential("user:pass");
        let run_id = create_run(port, Some(&token), "quick", "").await;

        // Layer 1: no Authorization header on the upgrade → HTTP 401.
        let attempt = connect_async(format!("ws://127.0.0.1:{port}/ws/agent")).await;
        match attempt {
            Err(tokio_tungstenite::tungstenite::Error::Http(response)) => {
                assert_eq!(response.status(), 401);
            }
            other => panic!("expected HTTP rejection, got {other:?}"),
        }

        // Layer 2: valid upgrade, wrong attach token → auth_failed + close.
        let mut client = attach(
            port,
            json!({ "runId": run_id, "since_bytes": 0, "AuthToken": "dXNlcjp3cm9uZw==" }),
            Some(&token),
        )
        .await;
        let error = expect_error(&mut client).await;
        assert_eq!(error["error"], "auth_failed");

        // Correct token on both layers: the attach succeeds.
        let mut client = attach(
            port,
            json!({ "runId": run_id, "since_bytes": 0, "AuthToken": token }),
            Some(&token),
        )
        .await;
        let ack = expect_ack(&mut client).await;
        assert_eq!(ack["runId"], run_id);

        let _ = tokio::fs::remove_dir_all(&dir).await;
    }

    fn base64_credential(credential: &str) -> String {
        use base64::{engine::general_purpose::STANDARD, Engine};
        STANDARD.encode(credential.as_bytes())
    }

    /// Frame tags are unique within the server→client direction (the
    /// invariant the TS client's demux relies on).
    #[test]
    fn agent_ws_tags_are_unique() {
        let tags = [OUT_ACK, OUT_STDOUT, OUT_STDERR, OUT_EXIT, OUT_ERROR];
        let mut unique = tags.to_vec();
        unique.sort_unstable();
        unique.dedup();
        assert_eq!(unique.len(), tags.len());
    }

    /// The attach parser accepts the documented field spellings.
    #[test]
    fn attach_message_accepts_documented_spellings() {
        let canonical: AttachMessage =
            serde_json::from_str(r#"{"runId":"r1","since_bytes":7}"#).unwrap();
        assert_eq!(canonical.run_id, "r1");
        assert_eq!(canonical.since_bytes, 7);
        assert!(canonical.auth_token.is_none());

        let aliases: AttachMessage =
            serde_json::from_str(r#"{"run_id":"r2","sinceBytes":0,"AuthToken":"tok"}"#).unwrap();
        assert_eq!(aliases.run_id, "r2");
        assert_eq!(aliases.auth_token.as_deref(), Some("tok"));

        // since_bytes is optional and defaults to a full replay.
        let defaulted: AttachMessage = serde_json::from_str(r#"{"runId":"r3"}"#).unwrap();
        assert_eq!(defaulted.since_bytes, 0);

        // No runId → rejected by the parser (→ bad_attach on the wire).
        assert!(serde_json::from_str::<AttachMessage>(r#"{"since_bytes":3}"#).is_err());
    }
}
