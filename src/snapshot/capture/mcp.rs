//! Streamable-HTTP MCP endpoint for the capture agent: JSON-RPC 2.0 with
//! plain JSON responses, authorized by the per-capture Bearer token. The
//! token fixes the target session — no tool input can redirect a call.

use axum::extract::State;
use axum::http::{header, HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde_json::{json, Value};

use crate::snapshot::{capture_visible, SnapshotStore};
use crate::AppState;

use super::super::deep;
use super::finalize::{self, EndKind};
use super::keys::KEY_NAMES;
use super::screen_text;
use super::state::{CaptureEntry, ToolError};
use super::{MAX_PAGES, OVERALL_TIMEOUT};

/// GET is not part of the streamable-HTTP surface we serve (no SSE stream).
pub async fn method_not_allowed() -> Response {
    (
        StatusCode::METHOD_NOT_ALLOWED,
        [(header::ALLOW, "POST")],
        Json(json!({"error": "method not allowed"})),
    )
        .into_response()
}

pub async fn post_handler(
    State(state): State<AppState>,
    headers: HeaderMap,
    body: String,
) -> Response {
    let Some(entry) = bearer_token(&headers).and_then(|token| state.captures.by_token(token))
    else {
        return (
            StatusCode::UNAUTHORIZED,
            Json(json!({"error": "invalid capture token"})),
        )
            .into_response();
    };

    let Ok(request) = serde_json::from_str::<Value>(&body) else {
        return (
            StatusCode::BAD_REQUEST,
            Json(rpc_error(Value::Null, -32700, "parse error")),
        )
            .into_response();
    };
    let id = request.get("id").cloned().unwrap_or(Value::Null);
    let method = request.get("method").and_then(Value::as_str).unwrap_or("");
    let params = request.get("params").cloned().unwrap_or(json!({}));

    // Notifications (no id) get an empty 202; only `initialized` is expected.
    if request.get("id").is_none() {
        return StatusCode::ACCEPTED.into_response();
    }

    let result = match method {
        "initialize" => json!({
            "protocolVersion": params
                .get("protocolVersion")
                .and_then(Value::as_str)
                .unwrap_or("2025-03-26"),
            "capabilities": {"tools": {"listChanged": false}},
            "serverInfo": {"name": "ttyx-capture", "version": env!("CARGO_PKG_VERSION")},
        }),
        "ping" => json!({}),
        "tools/list" => json!({ "tools": tool_schemas() }),
        "tools/call" => {
            let name = params.get("name").and_then(Value::as_str).unwrap_or("");
            let args = params.get("arguments").cloned().unwrap_or(json!({}));
            match call_tool(&state, &entry, name, &args).await {
                Ok(payload) => json!({
                    "content": [{"type": "text", "text": payload.to_string()}],
                    "isError": false,
                }),
                Err(message) => json!({
                    "content": [{"type": "text", "text": message}],
                    "isError": true,
                }),
            }
        }
        _ => {
            return Json(rpc_error(id, -32601, "method not found")).into_response();
        }
    };
    Json(json!({"jsonrpc": "2.0", "id": id, "result": result})).into_response()
}

fn bearer_token(headers: &HeaderMap) -> Option<&str> {
    let value = headers.get(header::AUTHORIZATION)?.to_str().ok()?;
    let (scheme, token) = value.split_once(' ')?;
    if scheme.eq_ignore_ascii_case("bearer") && !token.is_empty() {
        Some(token)
    } else {
        None
    }
}

fn rpc_error(id: Value, code: i64, message: &str) -> Value {
    json!({"jsonrpc": "2.0", "id": id, "error": {"code": code, "message": message}})
}

fn key_array_schema() -> Value {
    json!({
        "type": "array",
        "items": {"type": "string", "enum": KEY_NAMES},
        "description": "Named keys, sent in order. Raw bytes are not expressible.",
    })
}

fn tool_schemas() -> Value {
    let empty = json!({"type": "object", "properties": {}, "additionalProperties": false});
    json!([
        {
            "name": "capture_context",
            "description": "Inspect the session: foreground app, command line, cwd, terminal size, and the current visible screen text. Writes nothing.",
            "inputSchema": empty,
        },
        {
            "name": "send_keys",
            "description": "Send named keys to the session's foreground app, wait for the screen to settle, and return the new screen text plus capture budget. Requires set_restore first. Refused when the foreground app has changed or exited.",
            "inputSchema": {
                "type": "object",
                "properties": {"keys": key_array_schema()},
                "required": ["keys"],
                "additionalProperties": false,
            },
        },
        {
            "name": "search",
            "description": "Run the pager's search command with plain text (control characters rejected). Behaves like send_keys: settles, accumulates the frame, returns the new screen.",
            "inputSchema": {
                "type": "object",
                "properties": {"text": {"type": "string"}},
                "required": ["text"],
                "additionalProperties": false,
            },
        },
        {
            "name": "set_restore",
            "description": "Register (or replace) the named keys that return the app to its original view. Required before any send_keys/search; executed by the server on every capture exit path while the original app is still foreground.",
            "inputSchema": {
                "type": "object",
                "properties": {"keys": key_array_schema()},
                "required": ["keys"],
                "additionalProperties": false,
            },
        },
        {
            "name": "finish",
            "description": "Complete the capture: the server stitches its accumulated frames into a deep HTML snapshot, runs the registered restore, and releases the session. Captured content never passes through your output.",
            "inputSchema": empty,
        },
        {
            "name": "abort",
            "description": "Abandon the capture with a reason: no snapshot is created, the registered restore runs, and the session is released.",
            "inputSchema": {
                "type": "object",
                "properties": {"reason": {"type": "string"}},
                "required": ["reason"],
                "additionalProperties": false,
            },
        },
    ])
}

fn tool_error_message(err: ToolError) -> String {
    match err {
        ToolError::NotRegistered => {
            "register restore keys with set_restore before sending keys".to_string()
        }
        ToolError::UnknownKey => format!(
            "unknown key name; allowed vocabulary: {}",
            KEY_NAMES.join(" ")
        ),
        ToolError::BadSearch => {
            "search text must be non-empty plain text without control characters".to_string()
        }
        ToolError::AppGone => {
            "the foreground app changed or exited; nothing was written — call finish or abort"
                .to_string()
        }
        ToolError::Bounds => "capture bounds exceeded".to_string(),
        ToolError::Finished => "capture already finished".to_string(),
        ToolError::SessionGone => "session no longer exists".to_string(),
    }
}

fn key_names(args: &Value) -> Result<Vec<String>, String> {
    let array = args
        .get("keys")
        .and_then(Value::as_array)
        .ok_or_else(|| "keys must be an array of named keys".to_string())?;
    array
        .iter()
        .map(|item| {
            item.as_str()
                .map(str::to_string)
                .ok_or_else(|| "keys must be an array of named keys".to_string())
        })
        .collect()
}

fn budget(entry: &CaptureEntry) -> (usize, usize, u64) {
    let inner = entry.inner.lock().expect("capture state poisoned");
    let pages = inner.frames.len();
    (
        pages,
        MAX_PAGES.saturating_sub(pages),
        OVERALL_TIMEOUT
            .saturating_sub(inner.started.elapsed())
            .as_millis() as u64,
    )
}

fn send_payload(report: super::state::SendReport) -> Value {
    json!({
        "screen": report.screen,
        "pages": report.pages,
        "pagesLeft": report.pages_left,
        "timeLeftMs": report.time_left_ms,
    })
}

async fn call_tool(
    state: &AppState,
    entry: &CaptureEntry,
    name: &str,
    args: &Value,
) -> Result<Value, String> {
    state.captures.touch(entry);
    match name {
        "capture_context" => {
            let frame = capture_visible(&state.sessions, &entry.session)
                .ok_or_else(|| tool_error_message(ToolError::SessionGone))?;
            let identity = deep::app_identity(&state.sessions, &entry.session);
            let cwd = state
                .sessions
                .with(&entry.session, |s| s.session_metadata.cwd.clone())
                .flatten();
            let (pages, pages_left, time_left) = budget(entry);
            Ok(json!({
                "app": identity.as_ref().and_then(|id| id.comm.clone()),
                "commandLine": identity.as_ref().and_then(|id| read_cmdline(id.pid)),
                "cwd": cwd,
                "columns": frame.columns,
                "rows": frame.screen_rows,
                "screen": screen_text(&frame),
                "pages": pages,
                "pagesLeft": pages_left,
                "timeLeftMs": time_left,
            }))
        }
        "send_keys" | "search" => {
            let result = if name == "send_keys" {
                let names = key_names(args)?;
                state.captures.send_keys(entry, &names).await
            } else {
                let text = args
                    .get("text")
                    .and_then(Value::as_str)
                    .ok_or_else(|| "text must be a string".to_string())?;
                state.captures.search(entry, text).await
            };
            match result {
                Ok(report) => Ok(send_payload(report)),
                Err(ToolError::Bounds) => {
                    // A bound terminates the capture server-side: restore
                    // runs and the lock is released without the agent.
                    let store = SnapshotStore::new(state.snapshot_dir.clone());
                    let outcome = finalize::finalize(
                        &state.captures,
                        entry,
                        &store,
                        EndKind::Fail {
                            reason: "capture bounds exceeded".to_string(),
                        },
                    )
                    .await;
                    Err(format!(
                        "capture bounds exceeded; capture failed (restore: {:?})",
                        outcome.restore
                    ))
                }
                Err(err) => Err(tool_error_message(err)),
            }
        }
        "set_restore" => {
            let names = key_names(args)?;
            state
                .captures
                .register_restore(entry, &names)
                .map_err(tool_error_message)?;
            Ok(json!({"ok": true, "restoreKeys": names}))
        }
        "finish" => {
            let store = SnapshotStore::new(state.snapshot_dir.clone());
            let outcome = finalize::finalize(&state.captures, entry, &store, EndKind::Finish).await;
            Ok(json!(outcome))
        }
        "abort" => {
            let reason = args
                .get("reason")
                .and_then(Value::as_str)
                .unwrap_or("aborted by agent")
                .to_string();
            let store = SnapshotStore::new(state.snapshot_dir.clone());
            let outcome =
                finalize::finalize(&state.captures, entry, &store, EndKind::Abort { reason }).await;
            Ok(json!(outcome))
        }
        _ => Err(format!("unknown tool: {name}")),
    }
}

#[cfg(unix)]
fn read_cmdline(pid: i32) -> Option<String> {
    let raw = std::fs::read(format!("/proc/{pid}/cmdline")).ok()?;
    let parts: Vec<String> = raw
        .split(|byte| *byte == 0)
        .filter(|part| !part.is_empty())
        .map(|part| String::from_utf8_lossy(part).into_owned())
        .collect();
    if parts.is_empty() {
        None
    } else {
        Some(parts.join(" "))
    }
}

#[cfg(not(unix))]
fn read_cmdline(_pid: i32) -> Option<String> {
    None
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::config::{Config, EngineRegistry};
    use crate::session::SessionManager;
    use crate::{agent::AgentManager, lsp::LspRegistry, WatchRegistry};
    use axum::body::Body;
    use axum::http::Request;
    use axum::Router;
    use std::sync::Arc;
    use tower::util::ServiceExt;

    fn fixture() -> (Router, AppState, std::path::PathBuf) {
        let root = std::env::temp_dir().join(format!(
            "ttyx-mcp-test-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        let mut config = Config::test_default();
        config.writable = true;
        let sessions = SessionManager::new(100, None, None);
        let state = AppState {
            snapshot_dir: root.clone(),
            config: Arc::new(config),
            captures: Arc::new(super::super::state::CaptureManager::new(sessions.clone())),
            sessions,
            hostname: "test".to_string(),
            file_service: None,
            git_service: None,
            theme_catalog: None,
            agents: Arc::new(AgentManager::new(
                EngineRegistry::default(),
                root.join("agent-runs"),
            )),
            lsp: Arc::new(LspRegistry::default()),
            vscode: Arc::new(crate::vscode::Manager::new(&Config::test_default())),
            watch_registry: Arc::new(WatchRegistry::new()),
        };
        let app = Router::new()
            .route(
                "/api/capture/mcp",
                axum::routing::post(post_handler).get(method_not_allowed),
            )
            .with_state(state.clone());
        (app, state, root)
    }

    async fn rpc(app: &Router, token: Option<&str>, body: Value) -> (StatusCode, Value) {
        let mut builder = Request::builder()
            .method("POST")
            .uri("/api/capture/mcp")
            .header("content-type", "application/json");
        if let Some(token) = token {
            builder = builder.header("authorization", format!("Bearer {token}"));
        }
        let response = app
            .clone()
            .oneshot(builder.body(Body::from(body.to_string())).unwrap())
            .await
            .unwrap();
        let status = response.status();
        let bytes = axum::body::to_bytes(response.into_body(), usize::MAX)
            .await
            .unwrap();
        let json = serde_json::from_slice(&bytes).unwrap_or(Value::Null);
        (status, json)
    }

    fn call(id: u64, tool: &str, args: Value) -> Value {
        json!({"jsonrpc": "2.0", "id": id, "method": "tools/call",
               "params": {"name": tool, "arguments": args}})
    }

    fn tool_payload(response: &Value) -> Value {
        let text = response["result"]["content"][0]["text"]
            .as_str()
            .expect("tool text");
        serde_json::from_str(text).unwrap_or(Value::String(text.to_string()))
    }

    #[tokio::test]
    async fn missing_or_wrong_token_is_rejected_and_get_is_not_served() {
        let (app, state, root) = fixture();
        assert!(state.sessions.create("cap", 80, 24));

        // No token / wrong token: rejected before any session access.
        let (status, _) = rpc(
            &app,
            None,
            json!({"jsonrpc":"2.0","id":1,"method":"initialize"}),
        )
        .await;
        assert_eq!(status, StatusCode::UNAUTHORIZED);
        let (status, _) = rpc(
            &app,
            Some("wrong"),
            json!({"jsonrpc":"2.0","id":1,"method":"tools/list"}),
        )
        .await;
        assert_eq!(status, StatusCode::UNAUTHORIZED);

        // GET is not served.
        let response = app
            .clone()
            .oneshot(
                Request::builder()
                    .uri("/api/capture/mcp")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::METHOD_NOT_ALLOWED);

        // Tokens only come from begin(); a PTY-less session cannot start a
        // capture, so no token exists to leak.
        assert!(matches!(
            state.captures.begin("cap", None, true).await,
            Err(super::super::state::BeginError::NotEligible)
        ));

        let _ = std::fs::remove_dir_all(&root);
    }

    #[cfg(target_os = "linux")]
    mod linux {
        use super::*;
        use crate::pty;
        use crate::snapshot::capture::state::BeginError;
        use std::time::Duration;

        fn spawn_session(sessions: &Arc<SessionManager>, name: &str, argv: Vec<String>) {
            assert!(sessions.create(name, 80, 24));
            let handle = pty::spawn(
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
        }

        async fn wait_for_app(sessions: &Arc<SessionManager>, name: &str, expected: &str) {
            tokio::time::timeout(Duration::from_secs(5), async {
                loop {
                    let identity = deep::app_identity(sessions, name);
                    if identity.as_ref().and_then(|id| id.comm.as_deref()) == Some(expected) {
                        break;
                    }
                    tokio::time::sleep(Duration::from_millis(20)).await;
                }
            })
            .await
            .expect("expected foreground app within 5s");
        }

        fn command_exists(program: &str) -> bool {
            std::process::Command::new("/bin/sh")
                .arg("-c")
                .arg(format!("command -v {program}"))
                .output()
                .map(|output| output.status.success())
                .unwrap_or(false)
        }

        #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
        async fn handshake_lists_tools_and_binds_the_token_to_its_session() {
            let (app, state, root) = fixture();
            spawn_session(
                &state.sessions,
                "a",
                vec!["/bin/sh".into(), "-mc".into(), "sleep 30".into()],
            );
            spawn_session(
                &state.sessions,
                "b",
                vec!["/bin/sh".into(), "-mc".into(), "sleep 30".into()],
            );
            wait_for_app(&state.sessions, "a", "sleep").await;
            wait_for_app(&state.sessions, "b", "sleep").await;
            let entry_a = state
                .captures
                .begin("a", None, true)
                .await
                .expect("begin a");
            let entry_b = state
                .captures
                .begin("b", None, true)
                .await
                .expect("begin b");

            let (status, response) = rpc(
                &app,
                Some(&entry_a.token),
                json!({"jsonrpc":"2.0","id":1,"method":"initialize",
                       "params":{"protocolVersion":"2025-06-18"}}),
            )
            .await;
            assert_eq!(status, StatusCode::OK);
            assert_eq!(response["result"]["protocolVersion"], "2025-06-18");

            // Notification: empty 202.
            let (status, _) = rpc(
                &app,
                Some(&entry_a.token),
                json!({"jsonrpc":"2.0","method":"notifications/initialized"}),
            )
            .await;
            assert_eq!(status, StatusCode::ACCEPTED);

            let (_, response) = rpc(
                &app,
                Some(&entry_a.token),
                json!({"jsonrpc":"2.0","id":2,"method":"tools/list"}),
            )
            .await;
            let names: Vec<&str> = response["result"]["tools"]
                .as_array()
                .unwrap()
                .iter()
                .map(|tool| tool["name"].as_str().unwrap())
                .collect();
            assert_eq!(
                names,
                vec![
                    "capture_context",
                    "send_keys",
                    "search",
                    "set_restore",
                    "finish",
                    "abort"
                ]
            );

            // Context reports session A; a `session` argument cannot
            // redirect the call to B.
            let (_, response) = rpc(
                &app,
                Some(&entry_a.token),
                call(3, "capture_context", json!({"session": "b"})),
            )
            .await;
            let context = tool_payload(&response);
            assert_eq!(context["app"], "sleep");
            assert_eq!(context["columns"], 80);
            assert_eq!(context["rows"], 24);

            // A key send with A's token advances A's frames, never B's.
            let (_, response) = rpc(
                &app,
                Some(&entry_a.token),
                call(4, "set_restore", json!({"keys": ["g"]})),
            )
            .await;
            assert_eq!(response["result"]["isError"], false);
            let (_, response) = rpc(
                &app,
                Some(&entry_a.token),
                call(5, "send_keys", json!({"keys": ["space"], "session": "b"})),
            )
            .await;
            assert_eq!(response["result"]["isError"], false);
            assert_eq!(entry_a.inner.lock().unwrap().frames.len(), 2);
            assert_eq!(entry_b.inner.lock().unwrap().frames.len(), 1);

            // B's token still works independently; A's token dies at finish.
            let (_, response) = rpc(
                &app,
                Some(&entry_a.token),
                call(6, "abort", json!({"reason": "test done"})),
            )
            .await;
            assert_eq!(response["result"]["isError"], false);
            let (status, _) = rpc(
                &app,
                Some(&entry_a.token),
                json!({"jsonrpc":"2.0","id":7,"method":"tools/list"}),
            )
            .await;
            assert_eq!(status, StatusCode::UNAUTHORIZED);
            let (status, _) = rpc(
                &app,
                Some(&entry_b.token),
                json!({"jsonrpc":"2.0","id":8,"method":"ping"}),
            )
            .await;
            assert_eq!(status, StatusCode::OK);

            state.captures.release_lock("b");
            let _ = std::fs::remove_dir_all(&root);
        }

        /// Over-paging hits the server page cap: the send is refused, the
        /// capture fails server-side, restore executes, the lock is released.
        #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
        async fn page_bound_fails_the_capture_server_side() {
            let (app, state, root) = fixture();
            spawn_session(
                &state.sessions,
                "app",
                vec!["/bin/sh".into(), "-mc".into(), "sleep 30".into()],
            );
            wait_for_app(&state.sessions, "app", "sleep").await;
            let entry = state
                .captures
                .begin("app", None, true)
                .await
                .expect("begin");
            let token = entry.token.clone();
            let (_, response) = rpc(
                &app,
                Some(&token),
                call(1, "set_restore", json!({"keys": ["g"]})),
            )
            .await;
            assert_eq!(response["result"]["isError"], false);

            // Simulate a runaway agent that already accumulated the cap.
            {
                let mut inner = entry.inner.lock().unwrap();
                let frame = inner.frames[0].clone();
                while inner.frames.len() < super::super::MAX_PAGES {
                    inner.frames.push(frame.clone());
                }
            }
            let (_, response) = rpc(
                &app,
                Some(&token),
                call(2, "send_keys", json!({"keys": ["space"]})),
            )
            .await;
            assert_eq!(response["result"]["isError"], true);
            let text = response["result"]["content"][0]["text"].as_str().unwrap();
            assert!(text.contains("bounds"), "{text}");
            assert!(text.contains("Executed"), "restore reported: {text}");

            let inner = entry.inner.lock().unwrap();
            assert_eq!(
                inner.phase,
                crate::snapshot::capture::state::CapturePhase::Failed
            );
            assert_eq!(
                inner.outcome.as_ref().unwrap().reason.as_deref(),
                Some("capture bounds exceeded")
            );
            drop(inner);
            assert!(state.captures.by_token(&token).is_none());
            assert!(!state
                .sessions
                .with("app", |s| s
                    .capture_in_progress
                    .load(std::sync::atomic::Ordering::SeqCst))
                .unwrap());
            let _ = std::fs::remove_dir_all(&root);
        }

        /// Full HTTP drive of a real `more` session: context → set_restore →
        /// pages until the app exits → finish; the stored deep snapshot
        /// covers multi-screen content and injection attempts are refused.
        #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
        async fn tools_drive_a_real_pager_to_a_deep_snapshot() {
            if !command_exists("more") {
                eprintln!("skipping: `more` not installed");
                return;
            }
            let (app, state, root) = fixture();
            let file = root.join("long.txt");
            std::fs::create_dir_all(&root).unwrap();
            std::fs::write(
                &file,
                (1..=300)
                    .map(|i| format!("content line {i}\n"))
                    .collect::<String>(),
            )
            .unwrap();
            spawn_session(
                &state.sessions,
                "pager",
                vec![
                    "/bin/sh".into(),
                    "-mc".into(),
                    format!("more {}; echo MCP_DONE_MARKER", file.display()),
                ],
            );
            wait_for_app(&state.sessions, "pager", "more").await;
            let entry = state
                .captures
                .begin("pager", None, true)
                .await
                .expect("begin");
            let token = entry.token.clone();

            // Context sees the pager and its first page.
            let (_, response) =
                rpc(&app, Some(&token), call(1, "capture_context", json!({}))).await;
            let context = tool_payload(&response);
            assert_eq!(context["app"], "more");
            assert!(context["screen"]
                .as_str()
                .unwrap()
                .contains("content line 1"));
            assert!(context["commandLine"].as_str().unwrap().contains("more"));

            // Fail-closed: keys before set_restore are refused.
            let (_, response) = rpc(
                &app,
                Some(&token),
                call(2, "send_keys", json!({"keys": ["space"]})),
            )
            .await;
            assert_eq!(response["result"]["isError"], true);

            // Injection attempts: raw escape bytes and control-char search.
            let (_, response) = rpc(
                &app,
                Some(&token),
                call(3, "send_keys", json!({"keys": ["\u{001b}[6~"]})),
            )
            .await;
            assert_eq!(response["result"]["isError"], true);
            let (_, response) = rpc(
                &app,
                Some(&token),
                call(4, "search", json!({"text": "a\rb"})),
            )
            .await;
            assert_eq!(response["result"]["isError"], true);
            assert_eq!(entry.inner.lock().unwrap().frames.len(), 1);

            let (_, response) = rpc(
                &app,
                Some(&token),
                call(5, "set_restore", json!({"keys": ["q"]})),
            )
            .await;
            assert_eq!(response["result"]["isError"], false);

            // Page until `more` exits at content end; the gate then refuses
            // further keys instead of typing into the shell.
            let mut pages = 1;
            loop {
                let (_, response) = rpc(
                    &app,
                    Some(&token),
                    call(10 + pages as u64, "send_keys", json!({"keys": ["space"]})),
                )
                .await;
                if response["result"]["isError"] == true {
                    let text = response["result"]["content"][0]["text"].as_str().unwrap();
                    assert!(text.contains("foreground app changed"), "{text}");
                    break;
                }
                let payload = tool_payload(&response);
                pages = payload["pages"].as_u64().unwrap() as usize;
                assert!(payload["pagesLeft"].as_u64().unwrap() > 0);
                assert!(pages < 60, "runaway pager loop");
            }
            assert!(pages >= 4, "pages: {pages}");

            // Finish stitches the server-side frames into a deep snapshot.
            let (_, response) = rpc(&app, Some(&token), call(99, "finish", json!({}))).await;
            let outcome = tool_payload(&response);
            assert_eq!(outcome["restore"], "skipped_app_gone");
            let name = outcome["snapshot"].as_str().expect("snapshot name");
            let html = std::fs::read_to_string(root.join("pager").join(format!("{name}.html")))
                .expect("snapshot written");
            assert!(html.contains(r#"<meta name="ttyx-snapshot:type" content="deep">"#));
            assert!(html.contains("content line 1"));
            assert!(html.contains("content line 300"));

            // The shell moved on without injected keys.
            let settled = deep::settle(&state.sessions, "pager", Duration::from_secs(5))
                .await
                .expect("session alive");
            assert!(screen_text(&settled).contains("MCP_DONE_MARKER"));

            let _ = std::fs::remove_dir_all(&root);
        }
    }
}
