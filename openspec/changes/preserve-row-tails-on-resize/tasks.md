# Tasks

## 1. Cell stale flag (deps/vt100-rust)

- [x] 1.1 Add `IS_STALE` bit 5 to the `len` byte with `is_stale`/`set_stale` accessors, include it in `PartialEq`, and reset it in `set`/`set_contents`/`clear` (preserve in `append`); verify with unit tests covering flag lifecycle, equality (stale cell != same-content fresh cell), and the 32-byte size assertion (`cargo test -p vt100` cell tests).

## 2. Resize semantics (deps/vt100-rust)

- [x] 2.1 Change `Grid::set_size` shrink to keep drawing-row cells (no truncate) while clearing `wrapped`, and widen to mark re-exposed cells in `[old_cols, new_cols)` stale; verify with grid tests: shrink-then-restore recovers full content, re-exposed range is stale, rewritten cells are fresh, multiple shrink/restore cycles with intermediate writes mark per-cell correctly (specs: narrowing preserves content, re-exposed marked stale, write-between-cycles).
- [x] 2.2 Verify stale rows keep content and marks through `scroll_up` into scrollback and `trim`, and that pulled-back scrollback rows retain marks; add grid tests for stale-tail scrollback round-trip (spec: staleness survives scrollback).

## 3. Logical-width audit (deps/vt100-rust)

- [x] 3.1 Thread logical screen width through `Row::erase` last-column detection and the wrap decisions in `write_contents_formatted`/`write_contents_diff` (replace `self.cols()` uses); verify with row tests on rows wider than the logical width covering erase-at-last-column wrapped clearing and formatted output clipping.
- [x] 3.2 Bound `Row::insert`/`remove` (ICH/DCH) shifts to the logical width, dropping cells shifted past it and leaving the hidden tail frozen; audit `perform.rs` erase/scroll call sites for `cells.len() == cols` assumptions; verify with parser-level tests feeding ICH/DCH/EL/ECH sequences while narrow then restoring, asserting hidden tails unchanged and visible edits correct. Run `cargo fmt` and the full `cargo test -p vt100` suite.

## 4. Cell protocol (src)

- [x] 4.1 Add `stale: bool` to `HistoryCell`, populate it in `history_cell` from the engine cell, and extend `encode_cell`/`decode_cell` with the flag; bump `HISTORY_PAGE_VERSION` and screen-frame versions; verify with encode/decode round-trip tests including stale cells and version-mismatch rejection (spec: cell protocol carries stale state).
- [x] 4.2 Emit consecutive stale cells as distinct `ScreenCellRun` blocks in diff/snapshot construction and confirm diffs re-emit cells that became stale on restore; verify with `term_state` tests: resize-restore produces a diff containing the stale tail runs, and `history_page` at restored width returns full-width rows with stale flags (specs: diff emits newly stale cells, history page carries stale flags). Run `cargo fmt` and `cargo test` for the affected modules.

## 5. Frontend stale rendering

- [x] 5.1 Recognize stale blocks in live-screen frames and loaded history rows and render them with the theme's secondary/muted color without altering text, selection, copy, or search behavior; verify with frontend component tests (vitest) covering stale-block styling, mixed live/stale copy text, and history-row stale rendering (spec: stale blocks render in a secondary color).

## 6. Integration verification

- [x] 6.1 End-to-end check against a running session: print wide content, shrink columns via a dock/panel layout change, restore, and confirm the tail reappears dimmed in the live screen; scroll it into history and confirm the dimmed tail persists in paged history and is found by find-in-history; verify search/copy include stale text unchanged (specs: all scenarios; manual or ws-level integration test).