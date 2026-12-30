use crate::AppState;
use axum::{
    body::Bytes,
    extract::{Path, Query, State},
    http::{header, StatusCode},
    response::{IntoResponse, Response},
    routing::{get, post},
    Json, Router,
};
use serde::Deserialize;
use serde_json::json;

#[derive(Deserialize)]
struct LogQuery {
    /// Only lines newer than this id are returned.
    after: Option<u64>,
}

#[derive(Deserialize)]
struct IconQuery {
    /// A path relative to the registry; the launcher refuses anything else.
    path: String,
}

#[derive(Deserialize)]
struct MutationBody {
    id: String,
    #[serde(default)]
    version: Option<String>,
}

#[derive(Deserialize)]
struct HostOptInBody {
    enabled: bool,
}

/// A request body a client sends to a mutation is bounded before it is read.
const BODY_LIMIT: usize = 64 * 1024;

pub(crate) fn router() -> Router<AppState> {
    Router::new()
        .route("/status", get(status))
        .route("/logs", get(logs))
        .route("/user-settings", get(user_settings).put(save_user_settings))
        .route("/user-settings/configure", post(configure_user_settings))
        .route("/extensions", get(extensions))
        .route("/extensions/sync", post(sync))
        .route("/scan-extensions", get(scan))
        .route("/gallery/search", get(gallery_search))
        .route("/gallery/extensions/:namespace/:name", get(gallery_detail))
        .route(
            "/gallery/extensions/:namespace/:name/:version",
            get(gallery_detail_version),
        )
        .route("/gallery/icon", get(gallery_icon))
        .route("/extensions/install", post(install))
        .route("/extensions/uninstall", post(uninstall))
        .route("/ext/*path", get(super::resources::extension_resource))
        .route(
            "/ext-host/extensionHostWorkerMain.js",
            get(super::resources::worker_bundle),
        )
        .route(
            "/ext-host/nls.messages.json",
            get(super::resources::nls_messages),
        )
        .route("/restart", post(restart))
        .route("/start", post(start))
        .route("/stop", post(stop))
        .route("/browser-extension-host", post(set_browser_extension_host))
}

async fn status(State(state): State<AppState>) -> Response {
    Json(state.vscode.status()).into_response()
}

async fn user_settings(State(state): State<AppState>) -> Response {
    super::user_settings::read(&state).await
}

async fn save_user_settings(
    State(state): State<AppState>,
    headers: axum::http::HeaderMap,
    body: Bytes,
) -> Response {
    super::user_settings::save(&state, headers, body).await
}

async fn configure_user_settings(State(state): State<AppState>, body: Bytes) -> Response {
    super::user_settings::configure(&state, body).await
}

/// The retained child output and supervisor notes. This is the one route that
/// carries the server's own output; status and install results never do.
async fn logs(State(state): State<AppState>, Query(query): Query<LogQuery>) -> Response {
    Json(json!({ "lines": state.vscode.logs(query.after.unwrap_or(0)) })).into_response()
}

fn error(message: String) -> Response {
    let code = if message == "vscode_not_configured" {
        "vscode_not_configured"
    } else {
        "vscode_operation_failed"
    };
    (
        StatusCode::SERVICE_UNAVAILABLE,
        Json(json!({ "error": code, "message": super::bounded(message) })),
    )
        .into_response()
}

async fn extensions(State(state): State<AppState>) -> Response {
    match state.vscode.inventory().await {
        Ok(extensions) => Json(json!({ "extensions": extensions })).into_response(),
        Err(message) => error(message),
    }
}

async fn sync(State(state): State<AppState>) -> Response {
    match state.vscode.sync().await {
        Ok(results) => Json(json!({ "results": results })).into_response(),
        Err(message) => error(message),
    }
}

/// The runtime's own extension scan, as the launcher reported it.
async fn scan(State(state): State<AppState>) -> Response {
    match super::scan::scan(&state).await {
        Ok(scan) => ([(header::CACHE_CONTROL, "no-store")], Json(scan)).into_response(),
        Err(message) => error(message),
    }
}

/// A gallery refusal in the shape every route answers with, message bounded.
fn refusal(failure: super::gallery::Failure) -> Response {
    (
        failure.status,
        Json(json!({ "error": failure.code, "message": super::bounded(failure.message) })),
    )
        .into_response()
}

fn json_response(value: serde_json::Value) -> Response {
    ([(header::CACHE_CONTROL, "no-store")], Json(value)).into_response()
}

async fn gallery_search(
    State(state): State<AppState>,
    Query(query): Query<super::gallery::SearchQuery>,
) -> Response {
    match super::gallery::search(&state, &query).await {
        Ok(value) => json_response(value),
        Err(failure) => refusal(failure),
    }
}

async fn gallery_detail(
    State(state): State<AppState>,
    Path((namespace, name)): Path<(String, String)>,
) -> Response {
    detail_response(&state, &namespace, &name, None).await
}

async fn gallery_detail_version(
    State(state): State<AppState>,
    Path((namespace, name, version)): Path<(String, String, String)>,
) -> Response {
    detail_response(&state, &namespace, &name, Some(&version)).await
}

async fn detail_response(
    state: &AppState,
    namespace: &str,
    name: &str,
    version: Option<&str>,
) -> Response {
    match super::gallery::detail(state, namespace, name, version).await {
        Ok(value) => json_response(value),
        Err(failure) => refusal(failure),
    }
}

async fn gallery_icon(State(state): State<AppState>, Query(query): Query<IconQuery>) -> Response {
    match super::gallery::icon(&state, &query.path).await {
        Ok(icon) => (
            [
                (header::CONTENT_TYPE, icon.content_type),
                (header::CACHE_CONTROL, icon.cache_control),
            ],
            icon.body,
        )
            .into_response(),
        Err(failure) => refusal(failure),
    }
}

fn mutation_body(body: &Bytes) -> Result<MutationBody, Response> {
    if body.len() > BODY_LIMIT {
        return Err(refusal(super::gallery::Failure::body_too_large()));
    }
    serde_json::from_slice(body).map_err(|error| {
        refusal(super::gallery::Failure::bad_request(format!(
            "a gallery request body must be a JSON object naming an extension: {error}"
        )))
    })
}

async fn install(State(state): State<AppState>, body: Bytes) -> Response {
    let parsed = match mutation_body(&body) {
        Ok(parsed) => parsed,
        Err(refused) => return refused,
    };
    match state.vscode.install(parsed.id, parsed.version).await {
        Ok(value) => json_response(value),
        Err(failure) => refusal(failure),
    }
}

async fn uninstall(State(state): State<AppState>, body: Bytes) -> Response {
    let parsed = match mutation_body(&body) {
        Ok(parsed) => parsed,
        Err(refused) => return refused,
    };
    match state.vscode.uninstall(parsed.id).await {
        Ok(value) => json_response(value),
        Err(failure) => refusal(failure),
    }
}

async fn restart(State(state): State<AppState>) -> Response {
    match state.vscode.restart().await {
        Ok(status) => Json(status).into_response(),
        Err(message) => error(message),
    }
}

async fn start(State(state): State<AppState>) -> Response {
    match state.vscode.start().await {
        Ok(status) => Json(status).into_response(),
        Err(message) => error(message),
    }
}

async fn stop(State(state): State<AppState>) -> Response {
    match state.vscode.stop_server().await {
        Ok(status) => Json(status).into_response(),
        Err(message) => error(message),
    }
}

fn bad_request(message: String) -> Response {
    (
        StatusCode::BAD_REQUEST,
        Json(json!({ "error": "bad_request", "message": super::bounded(message) })),
    )
        .into_response()
}

/// Turn ttyx's browser extension host on or off. The choice is stored before
/// it is applied, so a server that restarts keeps it, and the answer is the
/// status as it stands after the change.
async fn set_browser_extension_host(State(state): State<AppState>, body: Bytes) -> Response {
    if body.len() > BODY_LIMIT {
        return refusal(super::gallery::Failure::body_too_large());
    }
    let parsed: HostOptInBody = match serde_json::from_slice(&body) {
        Ok(parsed) => parsed,
        Err(error) => {
            return bad_request(format!(
                "the request must name `enabled` as a boolean: {error}"
            ))
        }
    };
    if let Err(message) = super::host_opt_in::write(&state.config, parsed.enabled).await {
        return (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({
                "error": "host_opt_in_not_stored",
                "message": super::bounded(message),
            })),
        )
            .into_response();
    }
    match state
        .vscode
        .set_browser_extension_host(parsed.enabled)
        .await
    {
        Ok(status) => Json(status).into_response(),
        Err(message) => error(message),
    }
}
