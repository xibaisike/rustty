use axum::{
    extract::{Path, Query, State},
    http::{header, HeaderMap, HeaderValue, StatusCode},
    response::Json,
};
use serde::{Deserialize, Serialize};

use crate::{snapshot, AppState};

use super::{capture_visible, render_snapshot, SnapshotKind, SnapshotStore, StoreError};

type ApiError = (StatusCode, Json<ErrorBody>);

#[derive(Serialize)]
pub(crate) struct ErrorBody {
    error: &'static str,
}

fn api_err(status: StatusCode, error: &'static str) -> ApiError {
    (status, Json(ErrorBody { error }))
}

fn store_err(err: StoreError) -> ApiError {
    match err {
        StoreError::InvalidName => {
            api_err(StatusCode::UNPROCESSABLE_ENTITY, "invalid snapshot name")
        }
        StoreError::DuplicateName => {
            api_err(StatusCode::UNPROCESSABLE_ENTITY, "duplicate snapshot name")
        }
        StoreError::NotFound => api_err(StatusCode::NOT_FOUND, "snapshot not found"),
        StoreError::Io(err) => {
            tracing::warn!("snapshot store error: {err}");
            api_err(StatusCode::INTERNAL_SERVER_ERROR, "snapshot store error")
        }
    }
}

impl From<super::SnapshotMeta> for SnapshotEntryBody {
    fn from(meta: super::SnapshotMeta) -> Self {
        Self {
            name: meta.name,
            kind: meta.kind.as_str(),
            size: meta.size_kb,
            created_at: meta.created_at,
        }
    }
}

#[derive(Serialize)]
pub struct SnapshotEntryBody {
    name: String,
    #[serde(rename = "type")]
    kind: &'static str,
    size: u64,
    #[serde(rename = "createdAt")]
    created_at: u64,
}

#[derive(Serialize)]
pub struct SnapshotListBody {
    snapshots: Vec<SnapshotEntryBody>,
    deep: snapshot::deep::DeepEligibility,
}

#[derive(Deserialize)]
pub struct SnapshotCreateQuery {
    pub deep: Option<String>,
    pub name: Option<String>,
}

#[derive(Deserialize)]
pub struct SnapshotOpenQuery {
    pub download: Option<String>,
}

#[derive(Deserialize)]
pub struct SnapshotRenameBody {
    pub name: String,
}

fn truthy(value: Option<&str>) -> bool {
    matches!(value, Some("1") | Some("true"))
}

fn snapshot_store(state: &AppState) -> SnapshotStore {
    SnapshotStore::new(state.snapshot_dir.clone())
}

/// Snapshot existence follows the filesystem: a live session counts, and so
/// does a leftover snapshot directory, because snapshots outlive the
/// in-memory session and the server process itself (restart persistence).
fn snapshot_session_exists(state: &AppState, name: &str) -> bool {
    state.sessions.exists(name) || snapshot_store(state).session_dir_exists(name)
}

/// Create a snapshot of the session's visible grid (`full`, the default) or
/// a pager scroll-through (`deep=1`, gated on the pager allowlist).
pub async fn create_snapshot(
    State(state): State<AppState>,
    Path(name): Path<String>,
    Query(q): Query<SnapshotCreateQuery>,
) -> Result<(StatusCode, Json<SnapshotEntryBody>), ApiError> {
    if !state.sessions.exists(&name) {
        return Err(api_err(StatusCode::NOT_FOUND, "session not found"));
    }
    if let Some(custom) = q.name.as_deref() {
        if snapshot::store::validate_name(custom).is_err() {
            return Err(api_err(
                StatusCode::UNPROCESSABLE_ENTITY,
                "invalid snapshot name",
            ));
        }
    }

    if truthy(q.deep.as_deref()) {
        let capture =
            match snapshot::deep::capture_deep(&state.sessions, &name, state.config.writable).await
            {
                Ok(capture) => capture,
                Err(snapshot::deep::CaptureError::NotEligible) => {
                    return Err(api_err(StatusCode::CONFLICT, "deep not eligible"))
                }
                Err(snapshot::deep::CaptureError::InProgress) => {
                    return Err(api_err(
                        StatusCode::SERVICE_UNAVAILABLE,
                        "capture in progress",
                    ))
                }
                Err(snapshot::deep::CaptureError::SessionGone) => {
                    return Err(api_err(StatusCode::NOT_FOUND, "session not found"))
                }
                Err(snapshot::deep::CaptureError::BoundsExceeded) => {
                    return Err(api_err(
                        StatusCode::INTERNAL_SERVER_ERROR,
                        "capture exceeded bounds",
                    ))
                }
            };
        tracing::info!(session = %name, pages = capture.pages, "deep capture completed");
        let html = snapshot::html::render_document(
            &capture.rows,
            &name,
            capture.title.as_deref(),
            SnapshotKind::Deep,
        );
        return match snapshot_store(&state).create(
            &name,
            q.name.as_deref(),
            &html,
            SnapshotKind::Deep,
        ) {
            Ok(meta) => Ok((StatusCode::CREATED, Json(meta.into()))),
            Err(err) => Err(store_err(err)),
        };
    }

    let frame = capture_visible(&state.sessions, &name)
        .ok_or_else(|| api_err(StatusCode::NOT_FOUND, "session not found"))?;
    let html = render_snapshot(&frame, &name, SnapshotKind::Full);
    match snapshot_store(&state).create(&name, q.name.as_deref(), &html, SnapshotKind::Full) {
        Ok(meta) => Ok((StatusCode::CREATED, Json(meta.into()))),
        Err(err) => Err(store_err(err)),
    }
}

/// List a session's snapshots; the volatile deep-capture eligibility rides
/// the same response so the polling UI always sees the current foreground.
/// Works for sessions whose only trace is the snapshot directory (e.g.
/// after a server restart), where deep capture is naturally ineligible.
pub async fn list_snapshots(
    State(state): State<AppState>,
    Path(name): Path<String>,
) -> Result<Json<SnapshotListBody>, ApiError> {
    if !snapshot_session_exists(&state, &name) {
        return Err(api_err(StatusCode::NOT_FOUND, "session not found"));
    }
    let snapshots = snapshot_store(&state)
        .list(&name)
        .map_err(store_err)?
        .into_iter()
        .map(Into::into)
        .collect();
    Ok(Json(SnapshotListBody {
        snapshots,
        deep: snapshot::deep::eligibility(&state.sessions, &name, state.config.writable),
    }))
}

/// Serve the stored HTML inline, or as a file attachment with
/// `?download=1`.
pub async fn get_snapshot(
    State(state): State<AppState>,
    Path((name, snap)): Path<(String, String)>,
    Query(q): Query<SnapshotOpenQuery>,
) -> Result<(StatusCode, HeaderMap, String), ApiError> {
    if !snapshot_session_exists(&state, &name) {
        return Err(api_err(StatusCode::NOT_FOUND, "session not found"));
    }
    // A name that fails validation can never exist on disk: not-found.
    let html = match snapshot_store(&state).read(&name, &snap) {
        Ok(html) => html,
        Err(StoreError::InvalidName) | Err(StoreError::NotFound) => {
            return Err(api_err(StatusCode::NOT_FOUND, "snapshot not found"))
        }
        Err(err) => return Err(store_err(err)),
    };

    let mut headers = HeaderMap::new();
    headers.insert(
        header::CONTENT_TYPE,
        HeaderValue::from_static("text/html; charset=utf-8"),
    );
    if truthy(q.download.as_deref()) {
        let disposition = format!("attachment; filename=\"{snap}.html\"");
        headers.insert(
            header::CONTENT_DISPOSITION,
            HeaderValue::from_str(&disposition)
                .map_err(|_| api_err(StatusCode::BAD_REQUEST, "bad download name"))?,
        );
    }
    Ok((StatusCode::OK, headers, html))
}

pub async fn rename_snapshot(
    State(state): State<AppState>,
    Path((name, snap)): Path<(String, String)>,
    Json(body): Json<SnapshotRenameBody>,
) -> Result<Json<SnapshotEntryBody>, ApiError> {
    if !snapshot_session_exists(&state, &name) {
        return Err(api_err(StatusCode::NOT_FOUND, "session not found"));
    }
    if snapshot::store::validate_name(&body.name).is_err() {
        return Err(api_err(
            StatusCode::UNPROCESSABLE_ENTITY,
            "invalid snapshot name",
        ));
    }
    match snapshot_store(&state).rename(&name, &snap, &body.name) {
        Ok(meta) => Ok(Json(meta.into())),
        // A source name that fails validation can never exist on disk.
        Err(StoreError::NotFound) | Err(StoreError::InvalidName) => {
            Err(api_err(StatusCode::NOT_FOUND, "snapshot not found"))
        }
        Err(err) => Err(store_err(err)),
    }
}

pub async fn delete_snapshot(
    State(state): State<AppState>,
    Path((name, snap)): Path<(String, String)>,
) -> Result<StatusCode, ApiError> {
    if !snapshot_session_exists(&state, &name) {
        return Err(api_err(StatusCode::NOT_FOUND, "session not found"));
    }
    match snapshot_store(&state).delete(&name, &snap) {
        Ok(()) => Ok(StatusCode::NO_CONTENT),
        Err(StoreError::NotFound) | Err(StoreError::InvalidName) => {
            Err(api_err(StatusCode::NOT_FOUND, "snapshot not found"))
        }
        Err(err) => Err(store_err(err)),
    }
}
