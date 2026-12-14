//! Server-side LSP runtime (add-lsp-editor-integration, design D2–D8).
//!
//! The server owns every language-server preset and every spawned child: the
//! browser selects a preset by id over the shared auth middleware and never
//! contributes argv or environment. The registry lives in the `lsp` key of
//! the shared JSON document named by `--lsp-config` (the sibling of the
//! `--engines-config` engine registry in `crate::config`); the catalog
//! endpoint publishes a secret-free projection with PATH detection, and
//! `/ws/lsp` bridges one preset's stdio to one editor socket.
//!
//! Module map:
//! - [`registry`]: `LspRegistry` model, validation, client-safe projections.
//! - [`root`]: workspace-root resolution from `--file-root` + root markers.
//! - [`routes`]: `GET /api/lsp/servers` (catalog + batched PATH detection).
//! - [`bridge`]: `Content-Length` codec, registry-only child spawn, stdio
//!   pumps, exit reporting.
//! - [`ws`]: `/ws/lsp` upgrade handler and the session event loop.
//! - [`relay`]: the reserved `vscode` session, served by the extension host
//!   behind ttyx's relay in the VS Code server.
//! - [`toolchain`]: the toolchain directories appended to the `PATH` used
//!   for detection and for the spawned child.
//!
//! Without `--lsp-config` the registry is empty and every LSP route stays
//! mounted: the catalog answers `{"servers":[]}` and every spawn is rejected
//! (design Migration Plan).

mod bridge;
mod registry;
pub(crate) mod relay;
mod root;
pub(crate) mod routes;
pub(crate) mod toolchain;
pub(crate) mod ws;

pub(crate) use registry::LspRegistry;
pub(crate) use ws::LspWsQuery;
