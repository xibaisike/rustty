use std::borrow::Cow;

use axum::{
    http::StatusCode,
    response::{IntoResponse, Response},
    Json,
};
use serde::Serialize;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum GitErrorCode {
    BadRequest,
    PermissionDenied,
    NotFound,
    NotARepository,
    CapabilityUnavailable,
    PayloadTooLarge,
    ProcessFailed,
    ProcessTimedOut,
    InternalError,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct GitError {
    pub(crate) code: GitErrorCode,
    // Static messages everywhere except bounded process output: the git
    // executable's own refusal (e.g. a dirty-tree switch refusal) is part of
    // the operation's result and reaches the client verbatim.
    pub(crate) message: Cow<'static, str>,
    pub(crate) path: Option<String>,
}

impl GitError {
    pub(crate) fn new(
        code: GitErrorCode,
        message: impl Into<Cow<'static, str>>,
        path: Option<String>,
    ) -> Self {
        Self {
            code,
            message: message.into(),
            path,
        }
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct GitErrorBody {
    pub(crate) error: GitErrorCode,
    pub(crate) message: Cow<'static, str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) path: Option<String>,
}

impl From<GitError> for GitErrorBody {
    fn from(error: GitError) -> Self {
        Self {
            error: error.code,
            message: error.message,
            path: error.path,
        }
    }
}

pub(crate) fn error_response(error: GitError) -> Response {
    let status = match error.code {
        GitErrorCode::BadRequest => StatusCode::BAD_REQUEST,
        GitErrorCode::PermissionDenied => StatusCode::FORBIDDEN,
        GitErrorCode::NotFound | GitErrorCode::NotARepository => StatusCode::NOT_FOUND,
        GitErrorCode::PayloadTooLarge => StatusCode::PAYLOAD_TOO_LARGE,
        GitErrorCode::CapabilityUnavailable => StatusCode::NOT_IMPLEMENTED,
        GitErrorCode::ProcessFailed => StatusCode::BAD_GATEWAY,
        GitErrorCode::ProcessTimedOut => StatusCode::GATEWAY_TIMEOUT,
        GitErrorCode::InternalError => StatusCode::INTERNAL_SERVER_ERROR,
    };
    (status, Json(GitErrorBody::from(error))).into_response()
}
