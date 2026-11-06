# Tasks

Note: builds on the in-flight change `add-on-demand-terminal-history` (lazy paging, generations, `HistoryRequest`). Implement after or on top of that work.

## 1. Backend search engine

- [x] 1.1 Add `SearchRequest`/`SearchResults` types (query, case-sensitive, whole-word, regex flag; id, generation, `[(row, col, len)]`, total, truncated) in `src/term.rs`/`src/session.rs` and verify with `cargo check`
- [x] 1.2 Implement literal-mode scanning in `TermState::search` (src/term_state.rs) over display rows `oldest_row..end_row`: case folding and Unicode-aware whole-word boundaries, with unit tests covering case/whole-word/CJK neighbors and verify `cargo test term_state` passes
- [x] 1.3 Implement regex mode using the `regex` crate with `RegexBuilder::case_insensitive`, mapping invalid patterns to a typed error (no panic), and verify unit tests cover a valid pattern, an invalid pattern like `(unclosed`, and case toggle behavior
- [x] 1.4 Map match char offsets to visible cell columns via a per-row char->cell index table (wide/combining cells), and verify unit tests feed a row with wide CJK output plus a combining accent and assert columns line up with cell positions
- [x] 1.5 Bound results with a max-match constant and `truncated` flag, and verify a unit test with more matches than the cap reports `total` and truncation

## 2. WebSocket protocol

- [x] 2.1 Add `MSG_SEARCH = b'7'`, `OUT_SEARCH_RESULTS = b'r'`, `OUT_SEARCH_ERROR = b'e'` framing in `src/ws.rs` with JSON payloads carrying the client `id`, mirroring the `MSG_HISTORY` handler, and verify `cargo check` plus a unit test that an unknown/older client byte `'7'` is tolerated server-side
- [x] 2.2 Reply stale-generation search requests with a `stale-generation` error referencing the current generation (same rule as `history_page`), and verify a unit test issues a search against an old generation after `invalidate()` and gets the error
- [x] 2.3 Document the three new opcodes in the protocol section of `packages/app/README.md` (or the protocol doc it references) and verify the doc lists them alongside existing `MSG_*`/`OUT_*` values

## 3. Client search controller

- [x] 3.1 Extend the WS client protocol layer (packages/app .../xterm/protocol/) with search request send + results/error decode and verify a unit test (or protocol roundtrip helper) decodes a fixture results frame into typed matches
- [x] 3.2 Add a `search` module to the `TtydTerminal` controller (xterm/index.ts): holds `{generation, matches, activeIndex}`, ignores replies whose generation or id is stale, and verify by unit/integration test that a stale reply leaves state unchanged
- [x] 3.3 On generation-change signals (new metadata / history reset), clear results and decorations and re-run the open query when the find bar is visible, debounced; verify manual test: resize terminal while bar open, highlights reappear against rewrapped rows
- [x] 3.4 Implement next/previous with wraparound and position/count derivation (`3/47`, zero-results, truncated "many matches"), and verify controller tests cover cycling order, wrap, and empty results

## 4. Jump into unloaded history

- [x] 4.1 Add `ensureRow(row)` to `addons/lazyScrollback.ts`: request history pages (reusing the single-active-request rule) until the target display row is loaded, then resolve; verify a test simulating two pending pages inserts both without gaps and resolves
- [x] 4.2 Wire jump-to-match in the controller: loaded rows scroll immediately via the `scrollToNavigatorEntry` path; unloaded rows await `ensureRow`, re-validate the row against current metadata, then scroll; verify manual test: Ctrl+F a keyword near the top of a long session before scrolling anywhere, next-match lands on it and scrolls it into view
- [x] 4.3 Handle evicted match rows on jump (drop from list, refresh results) and verify manual test: shrink retained range (new output pushing eviction) then jump to a stale match without crash or wrong scroll position

## 5. Highlighting

- [x] 5.1 Decorate every match in the loaded buffer with an xterm marker/decoration (precedent: addons/osc777.ts), styled from ui-kit theme tokens (muted highlight, active match emphasized), and verify manual test: multi-match query shows all loaded matches highlighted, active one distinct
- [x] 5.2 Keep decorations consistent across live output and new page insertions (offset remap on row-index shifts), and verify manual test: PTY output while bar open keeps existing highlights correct; scrolling in older pages adds their matches
- [x] 5.3 Clear all decorations on query change, results replacement, and bar close, and verify manual test: Escape leaves zero decorations

## 6. Find bar UI and keybinding

- [x] 6.1 Create `components/terminal/FindBar.tsx` overlay (ui-kit inputs/buttons): query field, Aa / whole-word / `.*` toggles, next/prev buttons, counter, invalid-regex and no-results states; mount as sibling overlay in `components/terminal/index.tsx`; verify rendered in the terminal surface with the app running (`npm run dev` flow in packages/app)
- [x] 6.2 Bind Ctrl+F (Cmd+F on macOS) via xterm `attachCustomKeyEventHandler` to open/focus the bar (swallowing the key from PTY input), Escape to close and return focus without moving scroll, Enter/Shift+Enter for next/previous; verify manual test: chords never reach the shell (`reverse-video`/beep check) and focus round-trips
- [x] 6.3 Ensure per-surface state: each terminal surface keeps its own query/results; tab/zone switches do not carry the bar or highlights over, and verify manual test: two terminals open, search in one, switch, other shows no find bar

## 7. Integration

- [x] 7.1 End-to-end pass against a busy session (agent CLI producing MBs of output): full-history keyword hit before any manual scroll, option toggles change counts, 100 next-presses cycle without desync, invalid regex is non-fatal, and document the result in the change notes; verify `cargo test` and the packages/app build/test suite pass together
