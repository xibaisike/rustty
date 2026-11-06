use std::sync::Arc;

use axum::{
    extract::{Path as AxumPath, State},
    http::{header, StatusCode},
    response::{IntoResponse, Response},
    Json,
};
use serde::Serialize;

use crate::{theme_service::ThemeCatalog, AppState};

/// `503` body while no catalog is registered: a machine-readable code, so a
/// missing catalog is distinguishable from an empty one (spec: "Unavailable
/// catalog is distinguishable from an empty one").
#[derive(Serialize)]
struct UnavailableBody {
    code: &'static str,
}

fn unavailable() -> Response {
    (
        StatusCode::SERVICE_UNAVAILABLE,
        Json(UnavailableBody {
            code: "theme_catalog_unavailable",
        }),
    )
        .into_response()
}

#[allow(clippy::result_large_err)]
fn catalog(state: &AppState) -> Result<Arc<ThemeCatalog>, Response> {
    state.theme_catalog.clone().ok_or_else(unavailable)
}

/// `GET {base}/api/appearance/themes` — the loaded `themes.json` payload.
pub async fn themes_handler(State(state): State<AppState>) -> Response {
    match catalog(&state) {
        Ok(catalog) => Json(catalog.themes()).into_response(),
        Err(response) => response,
    }
}

/// `GET {base}/api/appearance/icon-themes` — the loaded `icon-themes.json`
/// payload.
pub async fn icon_themes_handler(State(state): State<AppState>) -> Response {
    match catalog(&state) {
        Ok(catalog) => Json(catalog.icon_themes()).into_response(),
        Err(response) => response,
    }
}

/// `GET {base}/api/appearance/icons/:theme/:glyph` — one glyph's artwork.
///
/// Only catalog-listed glyphs are served: both path segments resolve
/// through the catalog's validated glyph index, never by joining raw user
/// input to disk, so `..`/separator payloads are plain misses (404) and can
/// never escape `icons/<theme>/`. Assets are content-fixed per catalog
/// version, hence the immutable year-long cache header.
pub async fn icon_asset_handler(
    State(state): State<AppState>,
    AxumPath((theme, glyph)): AxumPath<(String, String)>,
) -> Response {
    let catalog = match catalog(&state) {
        Ok(catalog) => catalog,
        Err(response) => return response,
    };
    let Some(path) = catalog.asset_path(&theme, &glyph) else {
        return StatusCode::NOT_FOUND.into_response();
    };
    let content_type = match path.extension().and_then(|ext| ext.to_str()) {
        Some("svg") => "image/svg+xml",
        Some("png") => "image/png",
        _ => "application/octet-stream",
    };
    match tokio::fs::read(&path).await {
        Ok(bytes) => {
            let mut response = bytes.into_response();
            let headers = response.headers_mut();
            headers.insert(
                header::CONTENT_TYPE,
                content_type.parse().expect("static content type"),
            );
            headers.insert(
                header::CACHE_CONTROL,
                "public, max-age=31536000, immutable"
                    .parse()
                    .expect("static cache control"),
            );
            response
        }
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            StatusCode::NOT_FOUND.into_response()
        }
        Err(_) => StatusCode::INTERNAL_SERVER_ERROR.into_response(),
    }
}
