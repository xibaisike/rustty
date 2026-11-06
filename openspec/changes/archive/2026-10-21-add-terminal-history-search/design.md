# Design

## Context

See proposal.md - Why. Current-state constraints:

- Retained history is server-authoritative: `TermState` (src/term_state.rs) wraps a `vt100::Parser` and tracks display rows `oldest_row..end_row` with a `generation` that is invalidated on resize/reset (src/session.rs `history_page`). The client keeps only the current screen plus lazily paged rows (packages/app .../xterm/addons/lazyScrollback.ts).
- The WebSocket uses single-byte framed messages: client->server `MSG_*` (`'0'..'6'`, `'{'`) in src/ws.rs, server->client `OUT_*` (`'0'..'9'`, `':'`, `';'`, `'c'`, `'q'`). Unknown client opcodes fall through silently (`_ => {}`), so adding opcodes is backward compatible.
- The `regex` crate (v1) is already a dependency (Cargo.toml).
- The terminal surface already has overlay siblings in React (components/terminal/index.tsx) and an xterm marker/jump precedent (addons/osc777.ts + `scrollToNavigatorEntry` in xterm/index.ts). Ctrl+F is unclaimed; DockShell's global keydown (dock/DockShell.tsx) owns Ctrl+B/J/digits, and xterm's `attachCustomKeyEventHandler` already intercepts some chords.

## Goals / Non-Goals

**Goals:**
- Find any keyword in the full retained history without the user first scrolling through it.
- Reuse the existing paging, generation, and marker machinery rather than inventing parallel state.
- Keep search off the terminal hot path: no PTY input or output stalls beyond a bounded scan.

**Non-Goals:**
- Cross-session or persisted-on-disk search; alt-screen content; matches spanning wrapped display rows; file/editor pane search (each can be added later as its own capability surface).

## Decisions

### D1: Server-side scan over `TermState`, not client page-walking

`TermState::search(&SearchRequest) -> SearchResults` iterates retained display rows (`oldest_row..end_row`, current screen included), extracts each row's text, and collects matches as `{row, col, len}` where `row` is the absolute display-row id used by history pages and `col`/`len` are visible cell columns.
- Why: the full history only exists server-side; client page-walking to emulate a search would transfer MBs and serialize badly with lazy paging.
- Alternative considered: ship all history to the client once on first Ctrl+F and use `@xterm/addon-search`. Rejected: reintroduces the ~5 MB transfer problem that motivated `add-on-demand-terminal-history`, and addon-search has no hook for lazily inserted rows.

### D2: Literal engine hand-rolled; regex engine via the `regex` crate

- Literal mode (regex off): substring scan with `str::to_lowercase` folding when case-insensitive, and a Unicode-aware word-boundary check (neighbors via `char::is_alphanumeric`/`char::is_whitespace`) when whole-word is on.
- Regex mode: build with `RegexBuilder::case_insensitive(!caseSensitive)`; whole-word by wrapping the user pattern in `(?:\b...)`-equivalents only when safe; document that `\b` is byte-oriented and does not treat CJK as word characters, so whole-word + regex + CJK is best-effort.
- Why: literal options must behave like VS Code's non-regex mode (regex metacharacters are literal text) and must not reject patterns; hand-rolled literal keeps CJK/whole-word sane. Cell-column mapping: build the row string and a char->cell index table from the vt100 row's cells (wide cells yield one char entry mapping to one column advance), so returned `col`/`len` align with xterm decorations even with wide/combining characters.
- Alternative: always convert literal queries to `regex::escape(...)`. Kept as implementation simplification if the hand-rolled path proves fiddly, with the CJK word-boundary caveat noted in tests.

### D3: Two new WS message types, JSON payloads

- Client->server: `MSG_SEARCH = b'7'` (free) carrying `{ id, generation, query, mode: {caseSensitive, wholeWord, regex} }`.
- Server->client: `OUT_SEARCH_RESULTS = b'r'` and `OUT_SEARCH_ERROR = b'e'` carrying `{ id, generation, total, truncated, matches: [[row, col, len], ...] }` / `{ id, generation, kind: "invalid-regex" | "stale-generation" | ... }`.
- Why: matches the existing request/response pattern (`MSG_HISTORY` -> `HistoryPage`/`HistoryError`); the `id` lets the client correlate and drop stale replies. JSON is fine because match lists are bounded (D4); positions are small integers, not row content, so payloads stay tiny compared with history pages.
- Alternative: HTTP endpoint. Rejected: search must observe the live generation/lock state that WS already funnels through the session actor, and per-connection auth is already handled there.

### D4: Bound the result set

Cap returned matches (constant, e.g. 10 000, with a `truncated` flag surfaced in the find bar as "many matches"). Scan also yields if it exceeds a row budget... keep it simple first: single pass under the session lock; vt100 row text extraction for typical scrollback caps (default `scrollback_lines`) is fast. Revisit only if measurements show lock contention on very large sessions (risk R1).

### D5: Find bar lives in the terminal surface, controller owns search state

- `components/terminal/FindBar.tsx`: React overlay (ui-kit primitives) rendered next to the existing overlays in components/terminal/index.tsx; holds query text, option toggles, counter, error state.
- The `TtydTerminal` controller (xterm/index.ts) gets a `search` module: sends `MSG_SEARCH`, keeps `SearchResults { generation, matches, activeIndex }`, and does the buffer work:
  - Row->buffer-line mapping via the same `loadedStart` bookkeeping lazyScrollback uses.
  - Highlighting via xterm decorations over markers (`addons/overlay.ts` / osc777 precedent); active match uses a stronger decoration class.
  - Jump: if the match row is outside the loaded range, call a new `lazyScrollback.ensureRow(row)` that issues `HistoryRequest` pages until that row is loaded (reusing the existing single-active-request and generation-discard rules), then applies/refreshes decorations and scrolls via the `scrollToNavigatorEntry` path.
- Ctrl+F handled in xterm's `attachCustomKeyEventHandler` (surface-local, like Ctrl+Shift+Z), so focus/IME behavior stays with the terminal component and does not collide with DockShell's global map.

### D6: Generation invalidation drives refresh

The controller listens for the existing generation-change signals (new `HistoryMetadata`/`OUT_HISTORY_RESET`). On invalidation: clear results and decorations; if the find bar is open and the query is non-empty, re-send it against the new generation (debounced). This satisfies the spec without any new protocol.

## Risks / Trade-offs

- [R1] Session-lock contention: a full-history scan under the session mutex can delay live output on huge scrollbacks → Mitigations: result cap (D4), scan operates on cached row strings without allocation per cell; if profiling shows a problem, chunk the scan across `tokio::task::yield_now`/blocking pool later without protocol change.
- [R2] Matches inside the not-yet-loaded range cannot be decorated until pages load → accepted: spec requires decoration of loaded matches only; the jump path loads the page on demand so the user always sees the active match.
- [R3] Keyword split across a wrapped display row is missed → accepted limitation (matches xterm's own per-line find behavior); logical-line search is a possible future extension.
- [R4] `\b` in regex mode is byte/ASCII-oriented (Rust `regex` crate; no lookaround) → documented in D2; literal mode's hand-rolled boundaries cover the common CJK case.
- [R5] History eviction while the bar is open makes stored match rows dangle → jump re-validates against current metadata range; stale matches are dropped from the list (spec scenario "History evicted since search").

## Migration Plan

Purely additive: new message opcodes ignored by older peers (server `match` arms are tolerant; client dispatch keyed on known `OUT_` bytes). Ship backend first; the UI degrades to no-op against an old server (search error/timeout clears the bar). No persisted state changes. Rollback = remove the keybinding/overlay; protocol additions remain harmless.

## Open Questions

- Debounce window vs Enter-only search execution (currently: run on Enter and on option-toggle, live after ~150 ms idle; tune during implementation).
- Whether "find all" needs a results list panel (e.g. clickable rows) - deferred; next/previous + counter satisfies the request.

## Appendix: Verification results (7.1)

- **Unit/integration (Rust)**: `cargo test` — 206 passed incl. 12 new (`history_search` engine: case/whole-word/CJK/regex/invalid-regex/wide+combining columns/truncation/stale-generation/alt mode, WS opcodes & JSON shapes, tolerance of corrupt `'7'` payloads).
- **Unit/integration (client)**: `vitest` — 29 in `xterm/__tests__/historySearch.test.ts` (stale-reply drop, cycling + 103-navigation no-desync, jumps, ensureRow chaining, decorations lifecycle, frame dispatch) + 10 FindBar DOM tests; terminal suite 206/206.
- **Playwright E2E** (`e2e/find-bar.spec.ts`, 7/7): Ctrl+F opens & focus round-trips; hunt markers ~500 rows into retained history found **before any scrolling**; jump pages rows in on demand; Enter/Shift+Enter cycling; options change counts; `(unclosed` shows Invalid pattern without killing the session; resize re-runs on the new generation; per-surface state isolation; live output keeps results stable.
- **WS-level probe** (Node, fresh server, 184 KiB/2451-row corpus): counts for all option combos, history-order results spanning 2442 retained rows, stale-generation + invalid-regex typed errors, empty query → 0.
- Whole-suite regression: adjacent Playwright specs (session, reconnect-viewport, terminal-workspace) 16/16; pre-existing `src/dock` unit failures and `RailSurfacesDialog` type errors predate this change and are unaffected.
