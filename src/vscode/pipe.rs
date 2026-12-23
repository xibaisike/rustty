//! `/ws/ext-host` — one browser socket ↔ one node extension-host session
//! (add-browser-extension-host task 5.2; spec "Node-kind attachment keeps the
//! server-side handshake").
//!
//! The route carries no protocol of its own. It upgrades one authenticated
//! WebSocket, opens one loopback connection to the pipe listener inside
//! ttyx's VS Code server, and from then on forwards the extension-host leg's
//! binary frames byte for byte in both directions. The pipe owns the runtime's
//! management connection, control handshake and extension scan; the browser
//! host owns the initialization data and every call.
//!
//! Closing either side ends the other: the pipe ends only that session, and the
//! socket closes with a bounded reason.

use std::sync::Arc;

use axum::extract::ws::{CloseFrame, Message, WebSocket};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::tcp::OwnedReadHalf;
use tokio::net::TcpStream;
use tokio::sync::mpsc;

use crate::vscode::{Manager, ServerState};

/// WS close code for a session that cannot start (axum 0.7 carries raw u16
/// codes): 1011 is "internal error", the closest fit for an unavailable
/// backend.
const CLOSE_UNAVAILABLE: u16 = 1011;

/// WS close code after a session that ran and ended.
const CLOSE_NORMAL: u16 = 1000;

/// Read chunk size for the pipe pump.
const READ_BUFFER_BYTES: usize = 16 * 1024;

/// Bounded queue between the pipe pump and the socket: backpressure instead of
/// unbounded buffering when the browser is slow.
const CHANNEL_CAPACITY: usize = 64;

/// Serve one browser socket from the pipe's extension-host leg.
pub(crate) async fn handle(mut socket: WebSocket, vscode: Arc<Manager>) {
    let status = vscode.status();
    let address = match status.state {
        ServerState::Running => status.pipe_address.clone(),
        _ => None,
    };
    let Some(address) = address else {
        close(&mut socket, "the node extension host is not running").await;
        return;
    };
    let stream = match TcpStream::connect(address.as_str()).await {
        Ok(stream) => stream,
        Err(error) => {
            close(
                &mut socket,
                &format!("cannot reach the node extension host: {error}"),
            )
            .await;
            return;
        }
    };
    let (read_half, mut write_half) = stream.into_split();
    let (chunk_tx, mut chunk_rx) = mpsc::channel::<Vec<u8>>(CHANNEL_CAPACITY);
    let read_task = tokio::spawn(pump(read_half, chunk_tx));
    // Set when the browser ended the socket; the transport has already
    // answered that close frame, so this side sends none of its own.
    let mut browser_closed = false;

    loop {
        tokio::select! {
            incoming = socket.recv() => {
                match incoming {
                    // One browser frame is one write towards the pipe; the leg
                    // is the runtime's own byte stream, never re-framed here.
                    Some(Ok(Message::Binary(bytes))) => {
                        if write_half.write_all(&bytes).await.is_err() {
                            break;
                        }
                    }
                    // The leg is binary only; protocol noise is not forwarded.
                    Some(Ok(Message::Text(_)))
                    | Some(Ok(Message::Ping(_)))
                    | Some(Ok(Message::Pong(_))) => {}
                    Some(Ok(Message::Close(_))) | None | Some(Err(_)) => {
                        browser_closed = true;
                        break;
                    }
                }
            }
            chunk = chunk_rx.recv() => {
                match chunk {
                    Some(bytes) => {
                        if socket.send(Message::Binary(bytes)).await.is_err() {
                            break;
                        }
                    }
                    None => break,
                }
            }
        }
    }

    // Teardown: whichever side ended first, the pipe connection ends too, so
    // the pipe disposes that session and leaves every other one running.
    let _ = write_half.shutdown().await;
    read_task.abort();
    let _ = read_task.await;
    if !browser_closed {
        let _ = socket
            .send(Message::Close(Some(CloseFrame {
                code: CLOSE_NORMAL,
                reason: "node extension-host session ended".into(),
            })))
            .await;
    }
}

async fn close(socket: &mut WebSocket, reason: &str) {
    let _ = socket
        .send(Message::Close(Some(CloseFrame {
            code: CLOSE_UNAVAILABLE,
            reason: reason.to_string().into(),
        })))
        .await;
}

/// Forward every chunk the pipe sends, in order, until it ends.
async fn pump(mut read: OwnedReadHalf, tx: mpsc::Sender<Vec<u8>>) {
    let mut buffer = vec![0u8; READ_BUFFER_BYTES];
    loop {
        let read_bytes = match read.read(&mut buffer).await {
            Ok(0) | Err(_) => return,
            Ok(read_bytes) => read_bytes,
        };
        if tx.send(buffer[..read_bytes].to_vec()).await.is_err() {
            return;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::vscode::Status;
    use crate::Config;
    use axum::Router;
    use futures_util::{SinkExt, StreamExt};
    use std::net::SocketAddr;
    use tokio::net::TcpListener;
    use tokio_tungstenite::connect_async;
    use tokio_tungstenite::tungstenite::client::IntoClientRequest;
    use tokio_tungstenite::tungstenite::Message as WsMessage;
    use tokio_tungstenite::{MaybeTlsStream, WebSocketStream};
    use tower::ServiceExt;

    type Client = WebSocketStream<MaybeTlsStream<tokio::net::TcpStream>>;

    const READ_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(15);

    /// A pipe listener that records what the browser sent and answers with
    /// bytes of its own, standing in for the runtime's extension-host leg.
    struct FakePipe {
        address: String,
        received: mpsc::Receiver<Vec<u8>>,
    }

    async fn fake_pipe(reply: Option<Vec<u8>>) -> FakePipe {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap().to_string();
        let (tx, received) = mpsc::channel(16);
        tokio::spawn(async move {
            let (mut stream, _) = listener.accept().await.unwrap();
            if let Some(bytes) = reply {
                if stream.write_all(&bytes).await.is_err() {
                    return;
                }
            }
            let mut buffer = vec![0u8; READ_BUFFER_BYTES];
            loop {
                match stream.read(&mut buffer).await {
                    Ok(0) | Err(_) => return,
                    Ok(read_bytes) => {
                        if tx.send(buffer[..read_bytes].to_vec()).await.is_err() {
                            return;
                        }
                    }
                }
            }
        });
        FakePipe { address, received }
    }

    async fn app(pipe_address: Option<String>, opt_in: bool) -> (Router, u16, String) {
        let mut config = Config::test_default();
        config.credential = Some("user:pass".into());
        config.browser_extension_host = opt_in;
        let token = config.encoded_credential().unwrap();
        let status = Status {
            configured: true,
            state: if pipe_address.is_some() {
                ServerState::Running
            } else {
                ServerState::Stopped
            },
            pid: Some(1),
            base_url: Some("http://127.0.0.1:1".into()),
            relay_address: Some("127.0.0.1:2".into()),
            pipe_address,
            restarts: 0,
            last_error: None,
            extensions_dir: std::env::temp_dir(),
            builtin_extensions_dir: None,
            vsix_dir: None,
            install_results: Vec::new(),
            browser_extension_host: opt_in,
            gallery_url: crate::config::DEFAULT_GALLERY_URL.to_string(),
        };
        let app = crate::build_app_with_manager(config, Arc::new(Manager::stub(status)))
            .await
            .expect("app builds");
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let served = app.clone();
        tokio::spawn(async move {
            axum::serve(
                listener,
                served.into_make_service_with_connect_info::<SocketAddr>(),
            )
            .await
            .expect("server runs");
        });
        (app, port, token)
    }

    async fn connect(port: u16, path: &str, token: Option<&str>) -> Client {
        let url = format!("ws://127.0.0.1:{port}{path}");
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

    #[tokio::test]
    async fn an_unauthenticated_upgrade_is_refused() {
        let mut pipe = fake_pipe(None).await;
        let (_, port, _) = app(Some(pipe.address), true).await;
        let url = format!("ws://127.0.0.1:{port}/ws/ext-host");
        match connect_async(url.clone().into_client_request().unwrap()).await {
            Err(_) => {}
            Ok((_, response)) => assert_eq!(response.status(), 401),
        }
        let mut request = url.into_client_request().unwrap();
        request
            .headers_mut()
            .insert("authorization", "Basic wrong".parse().unwrap());
        match connect_async(request).await {
            Err(_) => {}
            Ok((_, response)) => assert_eq!(response.status(), 401),
        }
        // No session started: the pipe listener never accepted a connection.
        assert!(
            tokio::time::timeout(READ_TIMEOUT, pipe.received.recv())
                .await
                .is_err(),
            "the pipe received bytes from an unauthenticated client"
        );
    }

    #[tokio::test]
    async fn binary_frames_are_forwarded_byte_for_byte() {
        let mut pipe = fake_pipe(None).await;
        let (_, port, token) = app(Some(pipe.address.clone()), true).await;
        let mut client = connect(port, "/ws/ext-host", Some(&token)).await;

        let to_pipe: [Vec<u8>; 3] = [
            vec![0, 1, 2, 255, 13, 10],
            vec![2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
            (0..=255u8).collect(),
        ];
        for frame in &to_pipe {
            client.send(WsMessage::Binary(frame.clone())).await.unwrap();
        }
        let expected = to_pipe.concat();
        let mut forwarded = Vec::new();
        while forwarded.len() < expected.len() {
            let chunk = tokio::time::timeout(READ_TIMEOUT, pipe.received.recv())
                .await
                .expect("a chunk from the browser")
                .expect("the pipe connection stays open");
            forwarded.extend_from_slice(&chunk);
        }
        assert_eq!(
            forwarded, expected,
            "the pipe received the browser's bytes unchanged and in order"
        );
    }

    #[tokio::test]
    async fn the_pipes_bytes_reach_the_browser_unchanged() {
        let expected: Vec<u8> = vec![1, 0, 0, 0, 7, 0, 0, 0, 0, 0, 0, 0, 3, 9, 9, 9];
        let pipe = fake_pipe(Some(expected.clone())).await;
        let (_, port, token) = app(Some(pipe.address.clone()), true).await;
        let mut client = connect(port, "/ws/ext-host", Some(&token)).await;

        let mut received = Vec::new();
        while received.len() < expected.len() {
            let frame = tokio::time::timeout(READ_TIMEOUT, client.next())
                .await
                .expect("a frame within the read timeout")
                .expect("a frame")
                .expect("no transport error");
            match frame {
                WsMessage::Binary(bytes) => received.extend_from_slice(&bytes),
                other => panic!("expected a binary frame, got {other:?}"),
            }
        }
        assert_eq!(received, expected);
    }

    #[tokio::test]
    async fn nothing_is_mounted_without_the_browser_extension_host_opt_in() {
        let pipe = fake_pipe(None).await;
        let (app, _, token) = app(Some(pipe.address), false).await;
        let response = app
            .oneshot(
                axum::http::Request::builder()
                    .uri("/ws/ext-host")
                    .header("host", "localhost:7681")
                    .header("authorization", format!("Basic {token}"))
                    .body(axum::body::Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(response.status(), 404);
    }
}
