//! Server-side agent-run channel (add-agent-notebook-mvp, design D3–D5).
//!
//! Runs are spawned from named engine templates ([`crate::config::EngineRegistry`])
//! as piped child processes — never a PTY — so stdout stays a clean byte
//! stream. Stdout bytes are appended verbatim to a durable per-run log file
//! as they are produced; the log is the single source of truth for byte-offset
//! reconnect replay. Stderr travels on a separate live-only channel, and the
//! child's exit is reported with its code/signal.
//!
//! Module map:
//! - [`engines`]: validated editing of the `--engines-config` document.
//! - [`skills`]: read-only skill discovery and the bounded run index.
//! - [`spawn`]: run registry, piped spawn, append-only log, supervisor tasks.
//! - [`routes`]: `/api/agent/*` HTTP lifecycle behind the shared auth middleware.
//! - [`ws`]: `/ws/agent` attach → replay → live frames → exit frame.
//!
//! The client-facing wire protocol is documented in `PROTOCOL.md` next door.

pub mod engines;
pub mod routes;
pub mod skills;
pub mod spawn;
pub mod ws;

pub use skills::SkillService;
pub use spawn::AgentManager;
