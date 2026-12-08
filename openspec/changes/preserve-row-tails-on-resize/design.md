# Design

## Context

See proposal.md - Why. Current mechanics in the vendored engine:

- `Grid::set_size` (deps/vt100-rust/src/grid.rs) resizes only drawing rows via `Row::resize`, which truncates cells on shrink. Scrollback rows are never narrowed; `grow_visible_scrollback` only widens them when they become visible. Rendering/export already clip wide rows to the current width.
- `Row::cols()` returns `cells.len()` and is used as the logical screen width in `Row::erase` (last-column detection), the wrap decisions in `write_contents_formatted`/`write_contents_diff`, and the slice bounds of `Row::insert`/`remove` (ICH/DCH).
- `Cell` is exactly 32 bytes; the `len` byte uses bits 7 (wide), 6 (wide continuation), 0-4 (length, max 22). Bit 5 is free.
- The frontend consumes cell-based frames (`ScreenSnapshot`/`ScreenDiff`/`HistoryPage`, all built from `HistoryCell`); the escape-byte `current_screen()` path serves only the unused Lazy client mode.
- Session persistence rebuilds state by replaying escape bytes into a fresh parser (`TermState::rebuild`), which cannot represent wide rows or stale marks.

## Goals / Non-Goals

**Goals:**

- Hidden tails behave exactly like today's wide scrollback rows: retained, clipped while narrow, fully visible after restore.
- Stale state is per-cell, survives scrollback, and rides the existing cell protocol with minimal wire overhead.
- No behavior change for sessions that never resize.

**Non-Goals:**

- Reflow (re-wrapping) on resize; cursor repositioning beyond existing clamping.
- Stale support in the Lazy/escape-byte path; removing Lazy mode dead code.
- Preserving tails/stale through persistence dump/rebuild (accepted limitation, separate change if ever needed).

## Decisions

### D1: Delayed truncation, not reflow

Shrink keeps drawing rows at their current physical width and only reduces the logical width; restore grows rows and marks the re-exposed range stale. Alternative (xterm.js-style reflow) was rejected: it requires rebuilding wrapped chains, relocating the cursor, and moving rows between grid and scrollback in both directions. Delayed truncation instead aligns drawing rows with the semantics scrollback rows already have in this codebase, and the "stale tail" UX turns the main drawback (exposed content may be outdated) into an explicit visual state.

### D2: Stale lives in Cell bit 5, participates in equality

`IS_STALE = 0b0010_0000` in the `len` byte; `Cell` stays 32 bytes. `PartialEq` includes the flag so a cell becoming stale is a diff-visible change and run boundaries fall at stale transitions naturally. `Cell::set`/`set_contents`/`clear` reset the flag; `append` (combining marks) preserves it. Alternatives rejected: a per-row bitmap (extra allocation and bookkeeping for a state that is naturally per-cell) and a new struct field (breaks the 32-byte invariant).

Hidden state needs no flag: a cell is hidden iff its column >= current screen width. While narrow, the cursor is clamped so writes cannot reach hidden cells; the tail is frozen at shrink time.

### D3: Mark stale at shrink, on active-screen rows only

When `set_size` narrows, mark non-default drawing-row cells at columns >= new width stale and clear `wrapped` (as `set_truncated` does today) without dropping cells. Hidden cells cannot be written (cursor clamped), so the marks stay frozen; rows scrolling into scrollback carry them, and a later widen makes them visible. Scrollback rows are never marked: their content is immutable history, not screen remnants that a narrow-width redraw may have outdated, so marking them would dim essentially all history after any shrink/restore cycle. Widening only grows rows (new cells fresh); pulled-back scrollback rows keep the marks they carried. Restored tails never re-join as wrapped continuations — they render as standalone stale blocks. Alternative (mark every re-exposed cell including old scrollback) rejected for that UX reason.

### D4: Logical width threaded through row operations

All width-dependent row logic takes the screen's logical width instead of `cells.len()`:

- `Row::erase`: last-column detection compares against logical width.
- `write_contents_formatted`/`write_contents_diff`: wrap decisions use logical width (they already receive a `width` parameter; replace `self.cols()` uses).
- `Row::insert`/`remove` (ICH/DCH): shifts operate within `[0, logical_width)` only; cells shifted past the logical boundary are dropped, and the hidden tail stays frozen. Alternative (rotate the full physical row) rejected: it would drag hidden content into view and violate the frozen-tail model.
- `Row::trim` (on scroll into scrollback) is unchanged: stale cells differ from `DEFAULT`, so tails survive trimming automatically.

`perform.rs` erase/scroll call sites are audited for the same assumption.

### D5: Protocol carries a per-cell flag; backend splits stale runs

`HistoryCell` gains `stale: bool`; `encode_cell` uses a spare flag bit (or an added byte if none is free) and `HISTORY_PAGE_VERSION` plus the screen-frame versions bump. Because stale participates in cell equality, diff/run construction already breaks at stale transitions; the frame builder additionally emits consecutive stale cells as their own `ScreenCellRun` blocks so the client recognizes them without regrouping. History rows carry per-cell flags; the frontend aggregates consecutive stale cells into blocks.

### D6: Frontend rendering

Stale blocks render with the theme's secondary/muted foreground color; other attributes and the underlying text are untouched, so selection, copy, and search behave identically for stale and live content. Applies to both live-screen frames and loaded history rows.

## Risks / Trade-offs

- [Wide drawing rows break unnoticed `cells.len() == cols` assumptions] → D4 audit list plus regression tests that exercise erase/ICH/DCH/wrap paths on rows wider than the screen.
- [Restore re-emits the whole re-exposed range as a diff burst] → bounded by rows x cols, one-time per resize; acceptable.
- [Stale blank cells with non-default attrs survive `trim`, slightly growing scrollback memory] → bounded by scrollback capacity; accepted.
- [Protocol version bump breaks old clients against new servers] → existing version-check rejection; ship client and server together.
- [Stale tail shows outdated content after restore] → this is the designed UX: secondary color marks it as not-current; any rewrite clears it.

## Migration Plan

No data migration. Persistence dumps remain escape-byte replays at current width; sessions rebuilt from dumps simply have no hidden tails (documented limitation). Deploy client and server in lockstep due to the frame/history version bump; rollback is reverting both.

## Open Questions

- Exact secondary-color token mapping in the frontend theme (visual detail, does not affect specs or task breakdown).