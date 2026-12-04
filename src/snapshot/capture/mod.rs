//! Agent-driven deep capture: an MCP-scoped capture state machine whose
//! tools let a CLI agent page through a session while the server owns every
//! guarantee — named keys, foreground gating, registered restore, bounds.

pub mod finalize;
pub mod keys;
pub mod mcp;
pub mod orchestrator;
pub mod state;

use std::time::Duration;

use crate::term::{HistoryRow, ScreenSnapshot};

/// Hard page cap, enforced server-side regardless of agent behavior.
pub const MAX_PAGES: usize = 512;
/// Overall capture deadline (agent turns are slower than a poll loop).
pub const OVERALL_TIMEOUT: Duration = Duration::from_secs(120);
/// Maximum gap between agent tool calls before the capture is failed.
pub const IDLE_TIMEOUT: Duration = Duration::from_secs(60);

/// Plain text of a frame for the agent: one line per row, trailing blank
/// rows trimmed. Full attributes stay server-side for the stitched document.
pub fn screen_text(frame: &ScreenSnapshot) -> String {
    let mut lines: Vec<String> = frame
        .screen
        .iter()
        .map(|row| row.cells.iter().map(|cell| cell.text.as_str()).collect())
        .collect();
    while lines.last().is_some_and(|line| line.trim().is_empty()) {
        lines.pop();
    }
    lines.join("\n")
}

/// Plain text of accumulated rows (tests and diagnostics).
pub fn rows_text(rows: &[HistoryRow]) -> String {
    rows.iter()
        .map(|row| row.cells.iter().map(|cell| cell.text.as_str()).collect())
        .collect::<Vec<String>>()
        .join("\n")
}
