use std::{path::Path, sync::Arc};

use axum::{
    body::Body,
    extract::{Query, State},
    http::{header, HeaderMap, StatusCode},
    response::{IntoResponse, Response},
    Json,
};
use tokio::io::{AsyncRead, AsyncReadExt, AsyncSeekExt};
use tokio_util::io::ReaderStream;

use crate::{
    file_service::{
        error::{error_response, FileError},
        service::FileService,
        types::{FileQuery, FileRoot, NavigationQuery, ProjectQuery, RenameBody},
    },
    projects::error_response as project_error_response,
    AppState,
};

/// The file service of the project the request names. An absent project
/// names the default one; an unknown one is refused, never a fallback.
#[allow(clippy::result_large_err)]
pub(super) fn service(
    state: &AppState,
    project: Option<&str>,
) -> Result<Arc<FileService>, Response> {
    let registry = state.projects.clone().ok_or_else(|| {
        error_response(FileError::new(
            "not_found",
            "The file service is not enabled.",
            None,
        ))
    })?;
    registry
        .get(project)
        .map(|project| project.files.clone())
        .map_err(project_error_response)
}

pub async fn tree_handler(
    State(state): State<AppState>,
    Query(query): Query<FileQuery>,
) -> Response {
    let service = match service(&state, query.project.as_deref()) {
        Ok(value) => value,
        Err(response) => return response,
    };
    match service
        .list(
            query.path.as_deref().unwrap_or(""),
            query.limit.unwrap_or(100),
            query.cursor.as_deref(),
        )
        .await
    {
        Ok(page) => Json(page).into_response(),
        Err(error) => error_response(error),
    }
}

pub async fn navigation_handler(
    State(state): State<AppState>,
    Query(query): Query<NavigationQuery>,
) -> Response {
    let service = match service(&state, query.project.as_deref()) {
        Ok(value) => value,
        Err(response) => return response,
    };
    Json(service.resolve_navigation(Path::new(&query.cwd)).await).into_response()
}

/// The canonical root of the project the request names, as the browser
/// extension host authors the workspace folder it serves.
pub async fn root_handler(
    State(state): State<AppState>,
    Query(query): Query<ProjectQuery>,
) -> Response {
    let service = match service(&state, query.project.as_deref()) {
        Ok(value) => value,
        Err(response) => return response,
    };
    Json(FileRoot {
        path: service.root.to_string_lossy().into_owned(),
    })
    .into_response()
}

pub async fn text_get_handler(
    State(state): State<AppState>,
    Query(query): Query<FileQuery>,
) -> Response {
    let service = match service(&state, query.project.as_deref()) {
        Ok(value) => value,
        Err(response) => return response,
    };
    match query.path.as_deref() {
        Some(path) => match service.read_text(path).await {
            Ok(file) => Json(file).into_response(),
            Err(error) => error_response(error),
        },
        None => error_response(FileError::new(
            "bad_request",
            "A file path is required.",
            None,
        )),
    }
}

pub async fn text_put_handler(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(query): Query<FileQuery>,
    body: Body,
) -> Response {
    let service = match service(&state, query.project.as_deref()) {
        Ok(value) => value,
        Err(response) => return response,
    };
    let path = match query.path.as_deref() {
        Some(path) => path,
        None => {
            return error_response(FileError::new(
                "bad_request",
                "A file path is required.",
                None,
            ))
        }
    };
    let expected = match headers
        .get("if-match")
        .and_then(|value| value.to_str().ok())
    {
        Some(value) => value,
        None => {
            return error_response(FileError::new(
                "bad_request",
                "If-Match is required.",
                Some(path.to_string()),
            ))
        }
    };
    let body = match axum::body::to_bytes(body, service.text_limit() as usize + 1).await {
        Ok(body) => body,
        Err(_) => {
            return error_response(FileError::new(
                "internal_error",
                "The request body could not be read.",
                Some(path.to_string()),
            ))
        }
    };
    match service.save_text(path, expected, body).await {
        Ok(file) => Json(file).into_response(),
        Err(error) => error_response(error),
    }
}

pub async fn delete_handler(
    State(state): State<AppState>,
    Query(query): Query<FileQuery>,
) -> Response {
    let service = match service(&state, query.project.as_deref()) {
        Ok(value) => value,
        Err(response) => return response,
    };
    // Opt-in recursion (`?recursive=1`): default behavior is unchanged —
    // directories stay rejected and only regular files are deleted.
    let recursive = matches!(query.recursive.as_deref(), Some("1") | Some("true"));
    match query.path.as_deref() {
        Some(path) => match service.delete_file(path, recursive).await {
            Ok(deleted) => Json(deleted).into_response(),
            Err(error) => error_response(error),
        },
        None => error_response(FileError::new(
            "bad_request",
            "A file path is required.",
            None,
        )),
    }
}

pub async fn mkdir_handler(
    State(state): State<AppState>,
    Query(query): Query<FileQuery>,
) -> Response {
    let service = match service(&state, query.project.as_deref()) {
        Ok(value) => value,
        Err(response) => return response,
    };
    match query.path.as_deref() {
        Some(path) => match service.create_directory(path).await {
            Ok(created) => Json(created).into_response(),
            Err(error) => error_response(error),
        },
        None => error_response(FileError::new(
            "bad_request",
            "A file path is required.",
            None,
        )),
    }
}

pub async fn rename_handler(
    State(state): State<AppState>,
    Json(body): Json<RenameBody>,
) -> Response {
    let service = match service(&state, body.project.as_deref()) {
        Ok(value) => value,
        Err(response) => return response,
    };
    match service.rename(&body.path, &body.new_path).await {
        Ok(renamed) => Json(renamed).into_response(),
        Err(error) => error_response(error),
    }
}

pub async fn upload_handler(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(query): Query<FileQuery>,
    body: Body,
) -> Response {
    let service = match service(&state, query.project.as_deref()) {
        Ok(value) => value,
        Err(response) => return response,
    };
    let path = match query.path.as_deref() {
        Some(path) => path,
        None => {
            return error_response(FileError::new(
                "bad_request",
                "A file path is required.",
                None,
            ))
        }
    };
    let body = match axum::body::to_bytes(body, service.upload_limit() as usize + 1).await {
        Ok(body) => body,
        Err(_) => {
            return error_response(FileError::new(
                "internal_error",
                "The request body could not be read.",
                Some(path.to_string()),
            ))
        }
    };
    let create_only = headers
        .get("if-none-match")
        .and_then(|value| value.to_str().ok())
        == Some("*");
    // Opt-in directory creation (`?mkdir=1`): default behavior is unchanged.
    let mkdir_parents = matches!(query.mkdir.as_deref(), Some("1") | Some("true"));
    match service
        .write_upload(path, body, create_only, mkdir_parents)
        .await
    {
        Ok(file) => Json(file).into_response(),
        Err(error) => error_response(error),
    }
}

pub async fn download_handler(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(query): Query<FileQuery>,
) -> Response {
    let service = match service(&state, query.project.as_deref()) {
        Ok(value) => value,
        Err(response) => return response,
    };
    let path = match query.path.as_deref() {
        Some(path) => path,
        None => {
            return error_response(FileError::new(
                "bad_request",
                "A file path is required.",
                None,
            ))
        }
    };
    let (full, metadata) = match service.file_path(path).await {
        Ok(value) => value,
        Err(error) => return error_response(error),
    };
    let range_value = headers
        .get(header::RANGE)
        .and_then(|value| value.to_str().ok())
        .or(query.range.as_deref());
    let range = match range_value
        .map(|value| FileService::parse_range(value, metadata.size))
        .transpose()
    {
        Ok(range) => range,
        Err(error) => return error_response(error),
    };
    let mut file = match tokio::fs::File::open(&full).await {
        Ok(file) => file,
        Err(error) => return error_response(FileError::io(error, Some(path.to_string()))),
    };
    let (status, content_length, content_range) = if let Some(range) = range {
        if let Err(error) = file.seek(std::io::SeekFrom::Start(range.start)).await {
            return error_response(FileError::io(error, Some(path.to_string())));
        }
        (
            StatusCode::PARTIAL_CONTENT,
            range.end - range.start + 1,
            Some(format!(
                "bytes {}-{}/{}",
                range.start, range.end, metadata.size
            )),
        )
    } else {
        (StatusCode::OK, metadata.size, None)
    };
    let reader: std::pin::Pin<Box<dyn AsyncRead + Send + Unpin>> = match range {
        Some(range) => Box::pin(file.take(range.end - range.start + 1)),
        None => Box::pin(file),
    };
    let stream = ReaderStream::new(reader);
    let filename = full
        .file_name()
        .and_then(|name| name.to_str())
        .unwrap_or("download")
        .replace(['"', '\r', '\n'], "_");
    let mut response = (status, Body::from_stream(stream)).into_response();
    let response_headers = response.headers_mut();
    response_headers.insert(
        header::CONTENT_TYPE,
        mime_guess::from_path(path)
            .first_or_octet_stream()
            .to_string()
            .parse()
            .unwrap(),
    );
    response_headers.insert(
        header::CONTENT_LENGTH,
        content_length.to_string().parse().unwrap(),
    );
    response_headers.insert(header::ETAG, metadata.etag.parse().unwrap());
    response_headers.insert(
        header::CONTENT_DISPOSITION,
        format!("attachment; filename=\"{}\"", filename)
            .parse()
            .unwrap(),
    );
    if let Some(content_range) = content_range {
        response_headers.insert(header::CONTENT_RANGE, content_range.parse().unwrap());
    }
    response
}
