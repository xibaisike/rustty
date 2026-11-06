use serde::Serialize;
use std::io;

use axum::{http::StatusCode, response::IntoResponse, response::Response, Json};

#[derive(Debug)]
pub struct FileError {
    pub code: &'static str,
    pub message: &'static str,
    pub path: Option<String>,
}

impl FileError {
    pub fn new(code: &'static str, message: &'static str, path: Option<String>) -> Self {
        Self {
            code,
            message,
            path,
        }
    }

    pub fn invalid_path(path: &str) -> Self {
        Self::new(
            "bad_request",
            "The requested path is invalid.",
            Some(path.to_string()),
        )
    }

    /// HTTP status for this error. Shared by the file API and by the
    /// session route, which surfaces the same path errors.
    pub fn status(&self) -> StatusCode {
        match self.code {
            "bad_request" | "path_not_directory" | "path_not_file" | "unsupported_encoding" => {
                StatusCode::BAD_REQUEST
            }
            "unauthorized" => StatusCode::UNAUTHORIZED,
            "permission_denied" => StatusCode::FORBIDDEN,
            "not_found" => StatusCode::NOT_FOUND,
            "conflict" | "file_changed" => StatusCode::CONFLICT,
            "payload_too_large" => StatusCode::PAYLOAD_TOO_LARGE,
            "range_not_satisfiable" => StatusCode::RANGE_NOT_SATISFIABLE,
            _ => StatusCode::INTERNAL_SERVER_ERROR,
        }
    }

    pub fn io(error: io::Error, path: Option<String>) -> Self {
        let code = match error.kind() {
            io::ErrorKind::NotFound => "not_found",
            io::ErrorKind::PermissionDenied => "permission_denied",
            _ => "internal_error",
        };
        Self::new(code, "The file operation could not be completed.", path)
    }
}

#[derive(Debug, Serialize)]
pub struct ApiErrorBody {
    pub error: &'static str,
    pub message: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub path: Option<String>,
}

pub fn error_response(error: FileError) -> Response {
    let status = error.status();

    (
        status,
        Json(ApiErrorBody {
            error: error.code,
            message: error.message,
            path: error.path,
        }),
    )
        .into_response()
}
