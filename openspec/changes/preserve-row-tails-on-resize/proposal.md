# Proposal

## Why

Shrinking the terminal's column count physically truncates the on-screen rows in the vendored vt100-rust grid (`Grid::set_size` -> `Row::truncate`), permanently discarding cells beyond the new width. When the width is later restored, those rows — now in scrollback — show clipped content. Dock/panel layout changes make column resizes frequent in this app, so history loss happens in normal use, not just on window resize.

## What Changes

- Vendored `deps/vt100-rust`: narrowing columns no longer truncates drawing rows. Cells beyond the logical screen width are retained but hidden, and hidden active-screen content is marked **stale**; widening re-exposes it with the mark. Rows already in scrollback are never marked.
- `Cell` gains a stale flag in a spare bit of the existing `len` byte (struct stays 32 bytes). Writing or erasing a cell clears its stale flag; the flag participates in cell equality so diffs re-emit newly stale cells.
- Row operations that assumed row width equals screen width (last-column erase detection, wrap decisions in formatted output, ICH/DCH shifts) are audited and switched to the logical screen width.
- Wire protocol: `HistoryCell` carries a `stale` flag across `ScreenSnapshot`, `ScreenDiff`, and `HistoryPage`; binary cell encoding gains a flag bit and protocol versions are bumped. Consecutive stale cells are delivered as distinct blocks.
- Frontend renders stale blocks in a secondary (dimmed) color, visually separating restored-but-not-rewritten content from live content.
- Known limitation (accepted): session persistence dumps/rebuilds via escape-byte replay at the current width, so hidden tails and stale marks are not preserved across persistence. Preserving them would require a cell-level snapshot mechanism and is deferred to a separate change.
- Non-goals: xterm.js-style reflow (re-wrapping lines on resize); the Lazy-mode escape-byte path (`current_screen()`), which no client uses.

## Capabilities

### New Capabilities

- `terminal-resize-preservation`: Terminal content preservation across column-width changes — hidden tails retained on narrow, re-exposed as stale on restore, stale lifecycle (cleared by writes/erases), stale transport in the cell protocol, and secondary-color rendering of stale blocks.

### Modified Capabilities

<!-- No existing spec-level requirements change: generation invalidation on resize (terminal-history-search) and wrapped-state rendering (terminal-runtime) already cover their sides; this change adds behavior they do not own. -->

## Impact

- `deps/vt100-rust/src/`: `grid.rs` (`set_size`), `row.rs` (width-dependent operations), `cell.rs` (stale bit), `perform.rs` (erase/insert/delete call sites audit).
- `src/term/state.rs`, `src/history.rs`: `HistoryCell` stale flag, binary encoding, `HISTORY_PAGE_VERSION` and screen-frame version bumps.
- `src/term_state.rs`: history page export reads full restored width (already width-driven; verify).
- Frontend terminal surface (cell-protocol frame application and history rendering): stale block recognition and secondary-color styling.
- Client/server protocol lockstep: version bump means old clients reject new frames (existing version-check behavior).