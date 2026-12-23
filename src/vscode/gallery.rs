//! The launcher's own gallery routes, proxied under ttyx's API namespace.
//! Reads answer from the registry the launcher was configured with; the two
//! mutations run through the supervisor, so they cannot race a re-sync or a
//! restart. A refusal the launcher already shaped keeps its own status and
//! code, so a client can tell an unreachable registry from a missing
//! extension.

use super::{loopback, ServerState, Status};
use crate::AppState;
use axum::http::StatusCode;
use serde::Deserialize;
use serde_json::{json, Value};
use std::time::Duration;

/// A read waits a little longer than the launcher's own registry timeout.
const READ_TIMEOUT: Duration = Duration::from_secs(60);

/// A mutation downloads archives before the runtime installs them — the
/// launcher bounds one download at four minutes — so it waits longer than a
/// read does.
const MUTATION_TIMEOUT: Duration = Duration::from_secs(600);

const JSON_LIMIT: u64 = 16 * 1024 * 1024;
const ICON_LIMIT: u64 = 4 * 1024 * 1024;
const BODY_LIMIT: usize = 64 * 1024;
const SORTS: [&str; 4] = ["relevance", "downloadCount", "rating", "timestamp"];

/// Why a gallery route refused, in the shape the client reads: a status, the
/// `{ error, message }` code and a message bounded by the route.
#[derive(Debug, Clone)]
pub(crate) struct Failure {
    pub status: StatusCode,
    pub code: String,
    pub message: String,
}

impl Failure {
    pub(crate) fn not_configured() -> Self {
        Self {
            status: StatusCode::SERVICE_UNAVAILABLE,
            code: "vscode_not_configured".into(),
            message: "vscode_not_configured".into(),
        }
    }

    pub(crate) fn operation(message: impl Into<String>) -> Self {
        Self {
            status: StatusCode::SERVICE_UNAVAILABLE,
            code: "vscode_operation_failed".into(),
            message: message.into(),
        }
    }

    pub(crate) fn bad_request(message: impl Into<String>) -> Self {
        Self {
            status: StatusCode::BAD_REQUEST,
            code: "gallery_bad_request".into(),
            message: message.into(),
        }
    }

    pub(crate) fn body_too_large() -> Self {
        Self {
            status: StatusCode::PAYLOAD_TOO_LARGE,
            code: "gallery_body_too_large".into(),
            message: format!("a gallery request body is at most {BODY_LIMIT} bytes"),
        }
    }

    /// A refusal the launcher already shaped, passed through with its own
    /// status and code. A status the launcher's routes never answer becomes a
    /// bad gateway rather than being echoed to the client.
    fn upstream(reply: &loopback::Reply) -> Self {
        let parsed: Option<Value> = serde_json::from_slice(&reply.body).ok();
        let field = |name: &str| {
            parsed
                .as_ref()
                .and_then(|value| value.get(name))
                .and_then(Value::as_str)
                .map(str::to_string)
        };
        let status = match StatusCode::from_u16(reply.status) {
            Ok(
                status @ (StatusCode::BAD_REQUEST
                | StatusCode::NOT_FOUND
                | StatusCode::PAYLOAD_TOO_LARGE
                | StatusCode::SERVICE_UNAVAILABLE),
            ) => status,
            _ => StatusCode::BAD_GATEWAY,
        };
        Self {
            status,
            code: field("error").unwrap_or_else(|| "vscode_operation_failed".into()),
            message: field("message")
                .unwrap_or_else(|| format!("the VS Code server answered {}", reply.status)),
        }
    }
}

#[derive(Debug, Default, Deserialize)]
pub(crate) struct SearchQuery {
    pub query: Option<String>,
    pub offset: Option<u32>,
    pub size: Option<u32>,
    #[serde(rename = "sortBy")]
    pub sort_by: Option<String>,
}

/// An icon's bytes and the headers the launcher answered them with.
pub(crate) struct Icon {
    pub content_type: String,
    pub cache_control: String,
    pub body: Vec<u8>,
}

/// Percent-encoding for a value the launcher reads back out of a query or a
/// path segment. The proxy builds every target itself, so a client's own text
/// never reaches the request line unencoded.
fn encode(value: &str) -> String {
    let mut encoded = String::with_capacity(value.len());
    for byte in value.as_bytes() {
        match byte {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'.' | b'_' | b'~' => {
                encoded.push(*byte as char)
            }
            other => encoded.push_str(&format!("%{other:02X}")),
        }
    }
    encoded
}

/// Only a running server is asked, and only for the launcher's own routes.
pub(crate) fn running_base_url(status: &Status) -> Result<String, Failure> {
    match status.state {
        ServerState::Running => {}
        ServerState::NotConfigured => return Err(Failure::not_configured()),
        other => {
            return Err(Failure::operation(format!(
                "the VS Code server is not running ({other:?})"
            )))
        }
    }
    status
        .base_url
        .clone()
        .ok_or_else(|| Failure::operation("the VS Code server reports no address"))
}

fn json_reply(reply: loopback::Reply) -> Result<Value, Failure> {
    if reply.status != 200 {
        return Err(Failure::upstream(&reply));
    }
    serde_json::from_slice(&reply.body).map_err(|error| {
        Failure::operation(format!(
            "the VS Code server answered unreadable JSON: {error}"
        ))
    })
}

async fn read(state: &AppState, target: &str) -> Result<Value, Failure> {
    let base_url = running_base_url(&state.vscode.status())?;
    let reply = loopback::request(&base_url, "GET", target, None, JSON_LIMIT, READ_TIMEOUT)
        .await
        .map_err(Failure::operation)?;
    json_reply(reply)
}

pub(crate) async fn search(state: &AppState, query: &SearchQuery) -> Result<Value, Failure> {
    let offset = query.offset.unwrap_or(0);
    let size = query.size.unwrap_or(25);
    if offset > 10000 || size == 0 || size > 50 {
        return Err(Failure::bad_request("offset must be 0-10000 and size 1-50"));
    }
    let sort = query.sort_by.as_deref().filter(|sort| !sort.is_empty());
    if let Some(sort) = sort {
        if !SORTS.contains(&sort) {
            return Err(Failure::bad_request(format!("unknown sort: {sort}")));
        }
    }
    let mut target = format!(
        "/gallery/search?query={}&offset={offset}&size={size}",
        encode(query.query.as_deref().unwrap_or(""))
    );
    if let Some(sort) = sort {
        target.push_str(&format!("&sortBy={}", encode(sort)));
    }
    read(state, &target).await
}

pub(crate) async fn detail(
    state: &AppState,
    namespace: &str,
    name: &str,
    version: Option<&str>,
) -> Result<Value, Failure> {
    let mut target = format!("/gallery/extensions/{}/{}", encode(namespace), encode(name));
    if let Some(version) = version {
        target.push('/');
        target.push_str(&encode(version));
    }
    read(state, &target).await
}

pub(crate) async fn icon(state: &AppState, path: &str) -> Result<Icon, Failure> {
    if !path.starts_with('/')
        || path.starts_with("//")
        || path.len() > 2048
        || path.chars().any(char::is_control)
    {
        return Err(Failure::bad_request(
            "an icon path must be relative to the registry",
        ));
    }
    let base_url = running_base_url(&state.vscode.status())?;
    let reply = loopback::request(
        &base_url,
        "GET",
        &format!("/gallery/icon?path={}", encode(path)),
        None,
        ICON_LIMIT,
        READ_TIMEOUT,
    )
    .await
    .map_err(Failure::operation)?;
    if reply.status != 200 {
        return Err(Failure::upstream(&reply));
    }
    Ok(Icon {
        content_type: reply
            .content_type
            .unwrap_or_else(|| "application/octet-stream".into()),
        cache_control: reply.cache_control.unwrap_or_else(|| "private".into()),
        body: reply.body,
    })
}

async fn mutate(base_url: &str, target: &str, body: &Value) -> Result<Value, Failure> {
    let payload = serde_json::to_vec(body)
        .map_err(|error| Failure::operation(format!("cannot encode the request: {error}")))?;
    if payload.len() > BODY_LIMIT {
        return Err(Failure::bad_request("a gallery request body is too large"));
    }
    let reply = loopback::request(
        base_url,
        "POST",
        target,
        Some(&payload),
        JSON_LIMIT,
        MUTATION_TIMEOUT,
    )
    .await
    .map_err(Failure::operation)?;
    json_reply(reply)
}

/// Installs an extension, and the dependencies it declares, by identifier.
pub(crate) async fn install(
    base_url: &str,
    id: &str,
    version: Option<&str>,
) -> Result<Value, Failure> {
    mutate(
        base_url,
        "/gallery/install",
        &json!({ "id": id, "version": version }),
    )
    .await
}

/// Removes an installed extension by identifier, keeping its stored data.
pub(crate) async fn uninstall(base_url: &str, id: &str) -> Result<Value, Failure> {
    mutate(base_url, "/gallery/uninstall", &json!({ "id": id })).await
}
