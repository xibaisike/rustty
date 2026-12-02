use axum::extract::ws::{Message, WebSocket};
use serde::Deserialize;
use std::sync::Arc;
use std::vec;
use tokio::sync::{mpsc, Notify};
use tracing::{info, warn};

use crate::config::Config;
use crate::pty;
use crate::session::{ServerMsg, SessionManager, SessionMetadata};
use crate::term::{
    ClientMode, HistoryMetadata, HistoryPage, HistoryRequest, ScreenDiff, ScreenSnapshot,
    SearchRequest,
};
use crate::term_state::{MIN_COLUMNS, MIN_ROWS};

#[repr(u8)]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum ClientOpcode {
    Input = b'0',
    Resize = b'1',
    Pause = b'2',
    Resume = b'3',
    History = b'4',
    Snapshot = b'5',
    /// Client idle heartbeat (terminal-keepalive): keep-warm traffic only.
    Ping = b'6',
    /// Find-in-history request (terminal-history-search): JSON `SearchRequestData`.
    Search = b'7',
    Json = b'{',
}

impl TryFrom<u8> for ClientOpcode {
    type Error = ();

    fn try_from(value: u8) -> Result<Self, Self::Error> {
        match value {
            b'0' => Ok(Self::Input),
            b'1' => Ok(Self::Resize),
            b'2' => Ok(Self::Pause),
            b'3' => Ok(Self::Resume),
            b'4' => Ok(Self::History),
            b'5' => Ok(Self::Snapshot),
            b'6' => Ok(Self::Ping),
            b'7' => Ok(Self::Search),
            b'{' => Ok(Self::Json),
            _ => Err(()),
        }
    }
}

#[repr(u8)]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum ServerOpcode {
    Output = b'0',
    WindowTitle = b'1',
    Preferences = b'2',
    SetTerminalSize = b'3',
    SetReplayMeta = b'4',
    HistoryMeta = b'5',
    HistoryPage = b'6',
    HistoryError = b'7',
    HistoryReset = b'8',
    ScreenDiff = b'9',
    ScreenSnapshot = b':',
    SessionMeta = b';',
    Clipboard = b'c',
    ColorQuery = b'q',
    /// Find-in-history results (terminal-history-search): JSON `SearchResults`.
    SearchResults = b'r',
    /// Find-in-history error (terminal-history-search): JSON `SearchError`.
    SearchError = b'e',
}

const REPLAY_CHUNK_SIZE: usize = 32 * 1024;

#[derive(Deserialize)]
struct JsonData {
    columns: Option<u16>,
    rows: Option<u16>,
    #[serde(rename = "AuthToken")]
    auth_token: Option<String>,
    pid: Option<String>,
    lazy_history: Option<bool>,
    cell_diff: Option<bool>,
}

#[derive(Deserialize)]
struct ResizeData {
    columns: u16,
    rows: u16,
}

#[derive(Deserialize)]
struct HistoryRequestData {
    generation: u64,
    before: u64,
    limit: usize,
}

#[derive(serde::Deserialize)]
struct SearchRequestData {
    id: u64,
    generation: u64,
    query: String,
    #[serde(default)]
    case_sensitive: bool,
    #[serde(default)]
    whole_word: bool,
    #[serde(default)]
    regex: bool,
}

pub struct WsContext {
    pub config: Arc<Config>,
    pub sessions: Arc<SessionManager>,
    pub hostname: String,
    pub pid_param: Option<String>,
    pub peer_addr: String,
}

struct AttachedSession {
    conn_id: u64,
    columns: u16,
    rows: u16,
    metadata: HistoryMetadata,
    session_metadata: SessionMetadata,
    current_screen: Vec<u8>,
    dump: Vec<u8>,
    snapshot: Option<ScreenSnapshot>,
}

pub async fn handle(mut socket: WebSocket, ctx: WsContext) {
    let config = &ctx.config;

    let title = format!(
        "{}{} ({})",
        ServerOpcode::WindowTitle as u8 as char,
        config.command.join(" "),
        ctx.hostname
    );
    if socket
        .send(Message::Binary(title.into_bytes()))
        .await
        .is_err()
    {
        return;
    }
    let prefs = preferences_payload(config);
    if socket.send(Message::Binary(prefs)).await.is_err() {
        return;
    }

    let mut columns: u16 = 80;
    let mut rows: u16 = 24;
    let mut session_name = String::new();
    let mut lazy_history = false;
    let mut cell_diff = false;

    loop {
        let raw = match socket.recv().await {
            Some(Ok(Message::Binary(b))) => b,
            Some(Ok(Message::Text(t))) => t.into_bytes(),
            Some(Ok(Message::Close(_))) | None => return,
            _ => continue,
        };
        if raw.is_empty() {
            continue;
        }
        if raw[0] == ClientOpcode::Json as u8 {
            if let Ok(jd) = serde_json::from_slice::<JsonData>(&raw) {
                if let Some(ref cred) = config.encoded_credential() {
                    let ok = jd.auth_token.as_deref() == Some(cred.as_str());
                    if !ok {
                        warn!("WS auth failed from {}", ctx.peer_addr);
                        let _ = socket.close().await;
                        return;
                    }
                }
                columns = jd.columns.unwrap_or(80).max(MIN_COLUMNS);
                rows = jd.rows.unwrap_or(24).max(MIN_ROWS);
                session_name = ctx
                    .pid_param
                    .clone()
                    .or(jd.pid)
                    .unwrap_or_else(|| format!("session-{}", ctx.sessions.list_info().len()));
                lazy_history = jd.lazy_history.unwrap_or(false);
                cell_diff = jd.cell_diff.unwrap_or(false);
            }
            break;
        }
    }

    if session_name.is_empty() {
        return;
    }

    let mode = if cell_diff {
        ClientMode::CellDiff
    } else if lazy_history {
        ClientMode::Lazy
    } else {
        ClientMode::Legacy
    };

    if !ctx.sessions.exists(&session_name) {
        ctx.sessions.create(&session_name, columns, rows);
    }
    if !ensure_pty(&session_name, &ctx, columns, rows) {
        let _ = socket.close().await;
        return;
    }

    ctx.sessions.with(&session_name, |s| {
        if s.pty_columns != columns || s.pty_rows != rows {
            s.resize(columns, rows);
            if let Some(ref pty) = s.pty {
                let _ = pty.resize(columns, rows);
            }
        }
    });

    let notify = Arc::new(Notify::new());
    let attached = ctx.sessions.with(&session_name, |s| {
        let conn_id = s.attach(notify.clone(), mode);
        AttachedSession {
            conn_id,
            columns: s.pty_columns,
            rows: s.pty_rows,
            metadata: s.term.metadata(),
            session_metadata: s.session_metadata.clone(),
            current_screen: if mode == ClientMode::Lazy {
                s.term.current_screen()
            } else {
                Vec::new()
            },
            dump: if mode == ClientMode::Legacy {
                s.replay_screen_dump()
            } else {
                Vec::new()
            },
            snapshot: if mode == ClientMode::CellDiff {
                Some(s.term.screen_snapshot())
            } else {
                None
            },
        }
    });
    let attached = match attached {
        Some(attached) => attached,
        None => return,
    };

    // Session context (cwd + Git state) is delivered to every client mode,
    // ahead of any live output, like the history metadata handshake.
    if !send_json_frame(
        &mut socket,
        ServerOpcode::SessionMeta,
        &attached.session_metadata,
    )
    .await
    {
        ctx.sessions
            .with(&session_name, |s| s.detach(attached.conn_id));
        return;
    }

    match mode {
        ClientMode::CellDiff => {
            if !send_history_metadata(&mut socket, attached.metadata).await {
                ctx.sessions
                    .with(&session_name, |s| s.detach(attached.conn_id));
                return;
            }
            if let Some(snapshot) = &attached.snapshot {
                if !send_screen_snapshot(&mut socket, snapshot).await {
                    ctx.sessions
                        .with(&session_name, |s| s.detach(attached.conn_id));
                    return;
                }
            }
        }
        ClientMode::Lazy => {
            if !send_history_metadata(&mut socket, attached.metadata).await
                || !send_output(&mut socket, &attached.current_screen).await
            {
                ctx.sessions
                    .with(&session_name, |s| s.detach(attached.conn_id));
                return;
            }
        }
        ClientMode::Legacy => {
            if !attached.dump.is_empty() {
                let size_msg = format!(
                    "{}{}",
                    ServerOpcode::SetTerminalSize as u8 as char,
                    serde_json::json!({"columns": &attached.columns, "rows": attached.rows})
                );
                if socket
                    .send(Message::Binary(size_msg.into_bytes()))
                    .await
                    .is_err()
                {
                    ctx.sessions
                        .with(&session_name, |s| s.detach(attached.conn_id));
                    return;
                }

                if !send_replay(&mut socket, &attached.dump).await {
                    ctx.sessions
                        .with(&session_name, |s| s.detach(attached.conn_id));
                    return;
                }
            }
        }
    }

    info!(
        "WS connected: session={} peer={} mode={mode:?}",
        session_name, ctx.peer_addr
    );

    let sname = session_name.clone();
    let sessions = ctx.sessions.clone();
    let writable = config.writable;
    let conn_id = attached.conn_id;

    loop {
        tokio::select! {
            _ = notify.notified() => {
                let messages = sessions.with(&sname, |s| s.drain(conn_id)).unwrap_or_default();
                for msg in messages {
                    let ok = match msg {
                        ServerMsg::Output(data) => {
                            let mut frame = vec![ServerOpcode::Output as u8];
                            frame.extend_from_slice(&data);
                            socket.send(Message::Binary(frame)).await.is_ok()
                        }
                        ServerMsg::HistoryMetadata(metadata) => {
                            send_history_metadata(&mut socket, metadata).await
                        }
                        ServerMsg::HistoryPage(page) => {
                            send_history_page(&mut socket, &page).await
                        }
                        ServerMsg::HistoryError(error) => {
                            send_json_frame(&mut socket, ServerOpcode::HistoryError, &error).await
                        }
                        ServerMsg::HistoryReset(generation) => {
                            send_json_frame(&mut socket, ServerOpcode::HistoryReset, &generation).await
                        }
                        ServerMsg::SearchResults(results) => {
                            send_json_frame(&mut socket, ServerOpcode::SearchResults, &results).await
                        }
                        ServerMsg::SearchError(error) => {
                            send_json_frame(&mut socket, ServerOpcode::SearchError, &error).await
                        }
                        ServerMsg::ScreenDiff(diff) => {
                            send_screen_diff(&mut socket, &diff).await
                        }
                        ServerMsg::ScreenSnapshot(snapshot) => {
                            send_screen_snapshot(&mut socket, &snapshot).await
                        }
                        ServerMsg::SessionMetadata(metadata) => {
                            send_json_frame(&mut socket, ServerOpcode::SessionMeta, &metadata).await
                        }
                        ServerMsg::Clipboard(request) => {
                            send_json_frame(&mut socket, ServerOpcode::Clipboard, &request).await
                        }
                        ServerMsg::ColorQuery(query) => {
                            send_json_frame(&mut socket, ServerOpcode::ColorQuery, &query).await
                        }
                        ServerMsg::Close(_code) => {
                            let _ = socket.send(Message::Close(None)).await;
                            sessions.with(&sname, |s| s.detach(conn_id));
                            info!("WS closed: session={} peer={}", sname, ctx.peer_addr);
                            return;
                        }
                    };
                    if !ok {
                        sessions.with(&sname, |s| s.detach(conn_id));
                        info!("WS closed: session={} peer={}", sname, ctx.peer_addr);
                        return;
                    }
                }
            }
            ws_msg = socket.recv() => {
                match ws_msg {
                    Some(Ok(Message::Binary(data))) if !data.is_empty() => {
                        handle_client_msg(&data, &sname, &sessions, writable, conn_id);
                    }
                    Some(Ok(Message::Text(t))) if !t.is_empty() => {
                        handle_client_msg(t.as_bytes(), &sname, &sessions, writable, conn_id);
                    }
                    Some(Ok(Message::Close(_))) | None => break,
                    _ => {}
                }
            }
        }
    }

    sessions.with(&session_name, |s| s.detach(conn_id));
    info!("WS closed: session={} peer={}", session_name, ctx.peer_addr);
}

/// Build the OUT_PREFERENCES frame: the `--client-option` map plus the
/// server-driven keepalive interval. `pingInterval` is embedded only when
/// nonzero, so a client that never sees the field stays silent and old
/// clients ignore the unknown key (terminal-keepalive spec).
fn preferences_payload(config: &Config) -> Vec<u8> {
    preferences_payload_with(&config.prefs_json(), config.ping_interval)
}

fn preferences_payload_with(prefs_json: &str, ping_interval: u64) -> Vec<u8> {
    let mut prefs: serde_json::Map<String, serde_json::Value> =
        serde_json::from_str(prefs_json).unwrap_or_default();
    if ping_interval != 0 {
        prefs.insert(
            "pingInterval".into(),
            serde_json::Value::from(ping_interval),
        );
    }
    let mut frame = vec![ServerOpcode::Preferences as u8];
    frame.extend_from_slice(serde_json::Value::Object(prefs).to_string().as_bytes());
    frame
}

async fn send_screen_diff(socket: &mut WebSocket, diff: &ScreenDiff) -> bool {
    let mut frame = vec![ServerOpcode::ScreenDiff as u8];
    frame.extend_from_slice(&diff.to_binary());
    socket.send(Message::Binary(frame)).await.is_ok()
}

async fn send_screen_snapshot(socket: &mut WebSocket, snapshot: &ScreenSnapshot) -> bool {
    let mut frame = vec![ServerOpcode::ScreenSnapshot as u8];
    frame.extend_from_slice(&snapshot.to_binary());
    socket.send(Message::Binary(frame)).await.is_ok()
}

async fn send_replay(socket: &mut WebSocket, dump: &[u8]) -> bool {
    if dump.len() <= REPLAY_CHUNK_SIZE {
        let mut frame = vec![ServerOpcode::Output as u8];
        frame.extend_from_slice(dump);
        return socket.send(Message::Binary(frame)).await.is_ok();
    }

    let meta = format!(
        "{}{}",
        ServerOpcode::SetReplayMeta as u8 as char,
        serde_json::json!({ "total": dump.len(), "chunk": REPLAY_CHUNK_SIZE })
    );
    if socket
        .send(Message::Binary(meta.into_bytes()))
        .await
        .is_err()
    {
        return false;
    }

    for chunk in dump.chunks(REPLAY_CHUNK_SIZE) {
        let mut frame = vec![ServerOpcode::Output as u8];
        frame.extend_from_slice(chunk);
        if socket.send(Message::Binary(frame)).await.is_err() {
            return false;
        }
    }
    true
}

async fn send_output(socket: &mut WebSocket, data: &[u8]) -> bool {
    let mut frame = vec![ServerOpcode::Output as u8];
    frame.extend_from_slice(data);
    socket.send(Message::Binary(frame)).await.is_ok()
}

async fn send_json_frame<T: serde::Serialize>(
    socket: &mut WebSocket,
    command: ServerOpcode,
    value: &T,
) -> bool {
    let mut frame = vec![command as u8];
    match serde_json::to_vec(value) {
        Ok(data) => {
            frame.extend_from_slice(&data);
            socket.send(Message::Binary(frame)).await.is_ok()
        }
        Err(_) => false,
    }
}

async fn send_history_metadata(socket: &mut WebSocket, metadata: HistoryMetadata) -> bool {
    send_json_frame(socket, ServerOpcode::HistoryMeta, &metadata).await
}

async fn send_history_page(socket: &mut WebSocket, page: &HistoryPage) -> bool {
    let mut frame = vec![ServerOpcode::HistoryPage as u8];
    frame.extend_from_slice(&page.to_binary());
    socket.send(Message::Binary(frame)).await.is_ok()
}

fn ensure_pty(session_name: &str, ctx: &WsContext, columns: u16, rows: u16) -> bool {
    let has_pty = ctx
        .sessions
        .with(session_name, |s| s.pty.is_some())
        .unwrap_or(false);
    if has_pty {
        return true;
    }
    let config = &ctx.config;
    // A vim file session owns its argv; everything else runs the configured
    // default command. Either way the spawn stays lazy (first WS attach).
    let argv = ctx
        .sessions
        .with(session_name, |s| s.spawn_argv.clone())
        .flatten()
        .unwrap_or_else(|| config.command.clone());
    // The session's own cwd wins: `POST /api/sessions { cwd }` seeds it from
    // a validated workspace directory, and plain sessions are seeded by the
    // manager from the same configured spawn directory the PTY used before,
    // so their behavior is unchanged. The spawn happens once per session,
    // before any OSC 7 update can rewrite the tracked cwd.
    let cwd = ctx
        .sessions
        .with(session_name, |s| s.session_metadata.cwd.clone())
        .flatten()
        .or_else(|| config.cwd.clone());
    match pty::spawn(
        session_name.to_string(),
        argv,
        cwd,
        config.terminal_type.clone(),
        columns,
        rows,
        ctx.sessions.clone(),
        config.signal,
    ) {
        Ok(handle) => {
            ctx.sessions
                .with(session_name, |s| s.pty = Some(Arc::new(handle)));
            true
        }
        Err(e) => {
            warn!("pty spawn failed: {}", e);
            false
        }
    }
}

fn handle_client_msg(
    data: &[u8],
    session_name: &str,
    sessions: &Arc<SessionManager>,
    writable: bool,
    conn_id: u64,
) {
    match ClientOpcode::try_from(data[0]) {
        Ok(ClientOpcode::Input) if writable => {
            sessions.with(session_name, |s| {
                if let Some(ref pty) = s.pty {
                    let _ = pty.write(&data[1..]);
                }
            });
        }
        Ok(ClientOpcode::Input) => {}
        Ok(ClientOpcode::Resize) => {
            if let Ok(rd) = serde_json::from_slice::<ResizeData>(&data[1..]) {
                let columns = rd.columns.max(MIN_COLUMNS);
                let rows = rd.rows.max(MIN_ROWS);
                sessions.with(session_name, |s| {
                    s.resize(columns, rows);
                    if let Some(ref pty) = s.pty {
                        let _ = pty.resize(columns, rows);
                    }
                });
            }
        }
        Ok(ClientOpcode::History) => {
            if let Ok(request) = serde_json::from_slice::<HistoryRequestData>(&data[1..]) {
                sessions.with(session_name, |s| {
                    let request = HistoryRequest {
                        generation: request.generation,
                        before: request.before,
                        limit: request.limit,
                    }
                    .normalized(256);
                    let message = match s.history_page(request) {
                        Ok(page) => ServerMsg::HistoryPage(page),
                        Err(error) => ServerMsg::HistoryError(error),
                    };
                    s.send_to(conn_id, message);
                });
            }
        }
        Ok(ClientOpcode::Snapshot) => {
            sessions.with(session_name, |s| {
                s.send_to(conn_id, ServerMsg::ScreenSnapshot(s.term.screen_snapshot()));
            });
        }
        Ok(ClientOpcode::Search) => {
            if let Ok(data) = serde_json::from_slice::<SearchRequestData>(&data[1..]) {
                sessions.with(session_name, |s| {
                    let request = SearchRequest {
                        id: data.id,
                        generation: data.generation,
                        query: data.query,
                        case_sensitive: data.case_sensitive,
                        whole_word: data.whole_word,
                        regex: data.regex,
                    };
                    let message = match s.search(&request) {
                        Ok(results) => ServerMsg::SearchResults(results),
                        Err(error) => ServerMsg::SearchError(error),
                    };
                    s.send_to(conn_id, message);
                });
            }
        }
        Ok(ClientOpcode::Pause) => {
            sessions.with(session_name, |s| s.set_paused(true));
        }
        Ok(ClientOpcode::Resume) => {
            sessions.with(session_name, |s| s.set_paused(false));
        }
        // The idle heartbeat is keep-warm traffic: no reply, no PTY input,
        // and intentionally not gated on `writable` (read-only clients may
        // still keep their connection warm).
        Ok(ClientOpcode::Ping) => {}
        Ok(ClientOpcode::Json) | Err(()) => {}
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn session_meta_wire_prefix_is_distinct() {
        assert_eq!(ServerOpcode::SessionMeta as u8, b';');
        let prefixes = [
            ServerOpcode::Output,
            ServerOpcode::WindowTitle,
            ServerOpcode::Preferences,
            ServerOpcode::SetTerminalSize,
            ServerOpcode::SetReplayMeta,
            ServerOpcode::HistoryMeta,
            ServerOpcode::HistoryPage,
            ServerOpcode::HistoryError,
            ServerOpcode::HistoryReset,
            ServerOpcode::ScreenDiff,
            ServerOpcode::ScreenSnapshot,
            ServerOpcode::SessionMeta,
            ServerOpcode::Clipboard,
            ServerOpcode::ColorQuery,
            ServerOpcode::SearchResults,
            ServerOpcode::SearchError,
        ];
        let mut unique = prefixes.map(|opcode| opcode as u8).to_vec();
        unique.sort_unstable();
        unique.dedup();
        assert_eq!(unique.len(), prefixes.len());
    }

    #[test]
    fn client_opcodes_are_unique_within_direction() {
        // Client and server prefixes share the byte namespace (each direction
        // interprets its own), so uniqueness is asserted per direction.
        let client = [
            ClientOpcode::Input,
            ClientOpcode::Resize,
            ClientOpcode::Pause,
            ClientOpcode::Resume,
            ClientOpcode::History,
            ClientOpcode::Snapshot,
            ClientOpcode::Ping,
            ClientOpcode::Search,
            ClientOpcode::Json,
        ];
        let mut unique = client.map(|opcode| opcode as u8).to_vec();
        unique.sort_unstable();
        unique.dedup();
        assert_eq!(unique.len(), client.len(), "client opcodes must be unique");
    }

    #[test]
    fn preferences_payload_embeds_nonzero_ping_interval() {
        let frame = preferences_payload_with(r#"{"rendererType":"dom"}"#, 5);
        assert_eq!(frame[0], ServerOpcode::Preferences as u8);
        let json: serde_json::Value =
            serde_json::from_slice(&frame[1..]).expect("frame payload is JSON");
        assert_eq!(json["pingInterval"], 5);
        // --client-option entries ride along untouched.
        assert_eq!(json["rendererType"], "dom");
    }

    #[test]
    fn preferences_payload_omits_zero_ping_interval() {
        let frame = preferences_payload_with("{}", 0);
        let json: serde_json::Value =
            serde_json::from_slice(&frame[1..]).expect("frame payload is JSON");
        assert!(json.get("pingInterval").is_none());
    }

    #[test]
    fn clipboard_request_serializes_snake_case_json() {
        let copy = crate::term::ClipboardRequest {
            selector: "c".to_string(),
            data: Some("aGVsbG8=".to_string()),
        };
        let json = serde_json::to_string(&copy).unwrap();
        assert_eq!(json, r#"{"selector":"c","data":"aGVsbG8="}"#);

        let query = crate::term::ClipboardRequest {
            selector: "c".to_string(),
            data: None,
        };
        let json = serde_json::to_string(&query).unwrap();
        assert_eq!(json, r#"{"selector":"c","data":null}"#);
    }

    fn pty_test_context(command: Vec<String>) -> (Arc<Config>, Arc<SessionManager>) {
        let mut config = Config::test_default();
        config.command = command;
        config.scrollback_lines = 1000;
        (Arc::new(config), SessionManager::new(1000, None, None))
    }

    fn test_ws_context(config: Arc<Config>, sessions: Arc<SessionManager>) -> WsContext {
        WsContext {
            config,
            sessions,
            hostname: "test".to_string(),
            pid_param: None,
            peer_addr: "127.0.0.1:0".to_string(),
        }
    }

    /// Poll the session's accumulated output until it contains `needle`.
    async fn wait_for_output(sessions: &SessionManager, name: &str, needle: &str) -> bool {
        tokio::time::timeout(std::time::Duration::from_secs(10), async {
            loop {
                let seen = sessions
                    .with(name, |s| {
                        String::from_utf8_lossy(&s.replay_screen_dump()).into_owned()
                    })
                    .unwrap_or_default();
                if seen.contains(needle) {
                    return true;
                }
                tokio::time::sleep(std::time::Duration::from_millis(20)).await;
            }
        })
        .await
        .unwrap_or(false)
    }

    #[tokio::test]
    async fn ensure_pty_spawns_the_sessions_own_argv() {
        let (config, sessions) = pty_test_context(vec![
            "/bin/sh".into(),
            "-c".into(),
            "printf 'DEFAULT\\n'".into(),
        ]);
        assert!(sessions.create_with_argv(
            "vim-file",
            80,
            24,
            Some(vec![
                "/bin/sh".into(),
                "-c".into(),
                "printf 'CUSTOM-ARGV\\n'".into()
            ])
        ));
        let ctx = test_ws_context(config, sessions.clone());

        assert!(ensure_pty("vim-file", &ctx, 80, 24));
        assert!(wait_for_output(&sessions, "vim-file", "CUSTOM-ARGV").await);

        sessions.with("vim-file", |s| s.close_all(1000));
    }

    #[tokio::test]
    async fn ensure_pty_falls_back_to_the_configured_command() {
        let (config, sessions) = pty_test_context(vec![
            "/bin/sh".into(),
            "-c".into(),
            "printf 'CONFIG-COMMAND\\n'".into(),
        ]);
        assert!(sessions.create("plain", 80, 24));
        let ctx = test_ws_context(config, sessions.clone());

        assert!(ensure_pty("plain", &ctx, 80, 24));
        assert!(wait_for_output(&sessions, "plain", "CONFIG-COMMAND").await);

        sessions.with("plain", |s| s.close_all(1000));
    }

    /// A session created with an explicit per-session cwd runs its shell in
    /// that directory (spec: terminals spawn in a chosen workspace
    /// directory); the manager-seeded cwd is what the PTY spawn honors.
    #[tokio::test]
    async fn ensure_pty_spawns_in_the_sessions_seeded_cwd() {
        let dir = std::env::temp_dir().join(format!(
            "ttyx-ensure-pty-cwd-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        let _ = tokio::fs::remove_dir_all(&dir).await;
        tokio::fs::create_dir_all(&dir).await.unwrap();
        // The PTY reports the canonicalized working directory.
        let canonical = std::fs::canonicalize(&dir).unwrap();

        let (config, sessions) = pty_test_context(vec![
            "/bin/sh".into(),
            "-c".into(),
            "printf 'IGNORED\\n'".into(),
        ]);
        assert!(sessions.create_with_argv_and_cwd(
            "cwd-session",
            80,
            24,
            Some(vec!["/bin/sh".into(), "-c".into(), "pwd".into()]),
            Some(canonical.to_string_lossy().into_owned())
        ));
        let ctx = test_ws_context(config, sessions.clone());

        assert!(ensure_pty("cwd-session", &ctx, 80, 24));
        assert!(wait_for_output(&sessions, "cwd-session", canonical.to_str().unwrap()).await);

        sessions.with("cwd-session", |s| s.close_all(1000));
        let _ = tokio::fs::remove_dir_all(&dir).await;
    }

    #[test]
    fn color_query_serializes_tagged_json() {
        let foreground = crate::term::ColorQuery::Foreground;
        assert_eq!(
            serde_json::to_string(&foreground).unwrap(),
            r#"{"kind":"foreground"}"#
        );
        let palette = crate::term::ColorQuery::Palette { index: 7 };
        assert_eq!(
            serde_json::to_string(&palette).unwrap(),
            r#"{"kind":"palette","index":7}"#
        );
    }

    #[test]
    fn session_metadata_serializes_snake_case_json() {
        let metadata = SessionMetadata {
            cwd: Some("/workspace/project".to_string()),
            git_branch: Some("main".to_string()),
            git_commit: Some("abc123".to_string()),
            shell: Some("/bin/zsh".to_string()),
        };
        let json = serde_json::to_string(&metadata).unwrap();
        assert_eq!(
            json,
            r#"{"cwd":"/workspace/project","git_branch":"main","git_commit":"abc123","shell":"/bin/zsh"}"#
        );
        // Round-trips so late-attaching clients parse the same shape.
        let back: SessionMetadata = serde_json::from_str(&json).unwrap();
        assert_eq!(back, metadata);
    }

    #[test]
    fn session_metadata_serializes_null_for_unknown_fields() {
        let metadata = SessionMetadata::default();
        let json = serde_json::to_string(&metadata).unwrap();
        assert_eq!(
            json,
            r#"{"cwd":null,"git_branch":null,"git_commit":null,"shell":null}"#
        );
    }

    #[test]
    fn search_results_serialize_compact_json() {
        use crate::term::{SearchError, SearchErrorKind, SearchMatch, SearchResults};

        // Matches cross the wire as [row, col, len] arrays to keep payloads
        // small (the find-in-history spec caps at 10k entries).
        let results = SearchResults {
            id: 7,
            generation: 3,
            total: 10_001,
            truncated: true,
            matches: vec![SearchMatch {
                row: 1_234_567,
                col: 12,
                len: 5,
            }],
        };
        let json = serde_json::to_string(&results).unwrap();
        assert_eq!(
            json,
            r#"{"id":7,"generation":3,"total":10001,"truncated":true,"matches":[[1234567,12,5]]}"#
        );
        let back: SearchResults = serde_json::from_str(&json).unwrap();
        assert_eq!(back, results);

        let error = SearchError {
            id: 7,
            generation: 4,
            kind: SearchErrorKind::StaleGeneration,
            message: "history generation is stale".to_string(),
        };
        let json = serde_json::to_string(&error).unwrap();
        assert_eq!(
            json,
            r#"{"id":7,"generation":4,"kind":"stale-generation","message":"history generation is stale"}"#
        );
    }

    #[test]
    fn search_request_data_defaults_omitted_flags() {
        // Older/minimal clients may send only id+generation+query.
        let data: SearchRequestData =
            serde_json::from_str(r#"{"id":1,"generation":2,"query":"needle"}"#).unwrap();
        assert!(!data.case_sensitive);
        assert!(!data.whole_word);
        assert!(!data.regex);
    }

    #[tokio::test(flavor = "current_thread")]
    async fn malformed_search_message_is_tolerated() {
        // An unknown-to-old-servers or corrupt '7' payload must not disturb
        // the connection; it is dropped like any other unknown opcode.
        let sessions = SessionManager::new(1024, None, None);
        handle_client_msg(b"7{\"id\":1,garbage", "s1", &sessions, true, 42);
        handle_client_msg(b"7", "s1", &sessions, true, 42);
        // A structurally valid request for a missing session is also a no-op.
        handle_client_msg(
            br#"7{"id":1,"generation":0,"query":"x"}"#,
            "s1",
            &sessions,
            true,
            42,
        );
        assert!(sessions.with("s1", |s| s.drain(42)).is_none());
    }
}
