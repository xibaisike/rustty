use crate::AppState;
use axum::{
    extract::State,
    http::StatusCode,
    response::{IntoResponse, Response},
    routing::{get, post},
    Json, Router,
};
use serde_json::json;

pub(crate) fn router() -> Router<AppState> {
    Router::new()
        .route("/status", get(status))
        .route("/extensions", get(extensions))
        .route("/extensions/sync", post(sync))
        .route("/restart", post(restart))
}

async fn status(State(state): State<AppState>) -> Response {
    Json(state.vscode.status()).into_response()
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

async fn restart(State(state): State<AppState>) -> Response {
    match state.vscode.restart().await {
        Ok(status) => Json(status).into_response(),
        Err(message) => error(message),
    }
}
