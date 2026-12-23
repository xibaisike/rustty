use serde::Serialize;

use axum::{http::StatusCode, response::IntoResponse, response::Response, Json};

/// A project operation that could not be carried out.
#[derive(Debug)]
pub(crate) struct ProjectError {
    pub code: &'static str,
    pub message: String,
    pub path: Option<String>,
}

impl ProjectError {
    pub(crate) fn new(
        code: &'static str,
        message: impl Into<String>,
        path: Option<String>,
    ) -> Self {
        Self {
            code,
            message: message.into(),
            path,
        }
    }

    /// HTTP status for this error.
    pub(crate) fn status(&self) -> StatusCode {
        match self.code {
            "bad_request" => StatusCode::BAD_REQUEST,
            "not_found" | "unknown_project" => StatusCode::NOT_FOUND,
            "permission_denied" => StatusCode::FORBIDDEN,
            "conflict" => StatusCode::CONFLICT,
            _ => StatusCode::INTERNAL_SERVER_ERROR,
        }
    }
}

impl std::fmt::Display for ProjectError {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(formatter, "{}: {}", self.code, self.message)
    }
}

impl std::error::Error for ProjectError {}

#[derive(Debug, Serialize)]
struct ProjectErrorBody {
    error: &'static str,
    message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    path: Option<String>,
}

pub(crate) fn error_response(error: ProjectError) -> Response {
    let status = error.status();
    (
        status,
        Json(ProjectErrorBody {
            error: error.code,
            message: error.message,
            path: error.path,
        }),
    )
        .into_response()
}
