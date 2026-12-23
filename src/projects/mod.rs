//! Project registry — the workspace roots a client can select.
//!
//! A project pairs one absolute path with the services rooted at it: the
//! workspace file service and the Git service. The registry holds them by an
//! opaque identifier; the configured file root is the default project, and a
//! client may register more when their path resolves inside the permitted
//! parent.

mod error;
mod registry;
mod routes;

pub(crate) use error::{error_response, ProjectError};
pub(crate) use registry::{Project, ProjectInfo, ProjectRegistry};
pub(crate) use routes::{list_handler, register_handler, remove_handler};
