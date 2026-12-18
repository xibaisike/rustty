use crate::AppState;
use axum::{
    extract::{Query, State},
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

pub(crate) fn router() -> Router<AppState> {
    Router::new()
        .route("/status", get(status))
        .route("/logs", get(logs))
        .route("/extensions", get(extensions))
        .route("/extensions/sync", post(sync))
        .route("/scan-extensions", get(scan))
        .route("/ext/*path", get(super::resources::extension_resource))
        .route(
            "/ext-host/extensionHostWorkerMain.js",
            get(super::resources::worker_bundle),
        )
        .route("/restart", post(restart))
        .route("/start", post(start))
        .route("/stop", post(stop))
}

async fn status(State(state): State<AppState>) -> Response {
    Json(state.vscode.status()).into_response()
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
