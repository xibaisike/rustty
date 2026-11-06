## 1. History Protocol and Row Model

- [x] 1.1 Define generation-aware history metadata, request, page, invalidation, and error message types for Rust and TypeScript, and verify protocol serialization round-trips preserve row ranges and generation values.
- [x] 1.2 Define the bounded cell-run page encoding for text, width, wrap state, indexed/RGB colors, and style flags, and verify Rust encoding fixtures decode to equivalent TypeScript rows.
- [x] 1.3 Add negotiated lazy-history capability handling while retaining the legacy replay path for unsupported clients, and verify protocol tests select the correct path for both capability sets.

## 2. Canonical Backend History

- [x] 2.1 Extend `TermState` with generation, display-row metadata, current-screen serialization, and bounded page extraction, and verify unit tests cover empty history, partial oldest pages, exact boundaries, and capped ranges.
- [x] 2.2 Track operations that invalidate display-row coordinates, including destructive OSC133 replacement, reset, and retention eviction, and verify each advances the generation while append-only output retains it.
- [x] 2.3 Implement logical-row reconstruction and full reflow from retained `vt100` cells and wrap boundaries, and verify unit tests cover narrower and wider columns, styled cells, wide characters, combining characters, and wrapped lines.
- [x] 2.4 Restore visible screen state, cursor, active attributes, modes, and alternate-screen state after normal-history reflow, and verify parser-level tests compare the rebuilt state with expected formatted output.

## 3. Session and WebSocket Sequencing

- [x] 3.1 Replace eager reconnect dumps with metadata followed by the current formatted screen while queueing later PTY output, and verify a session test observes current-screen messages before queued live output and no unsolicited history page.
- [x] 3.2 Handle bounded history requests under the session lock and enqueue responses on the connection's ordered output channel, and verify concurrent feed/request tests produce nonoverlapping pages in deterministic wire order.
- [x] 3.3 Implement stale-generation and expired-range responses without terminating the connection, and verify clients can issue a valid retry after each response.
- [ ] 3.4 Implement the resize transaction to reflow state, resize the PTY, advance the generation, and broadcast extended OSC133R reset, metadata, and current state in order, and verify rapid-resize tests publish only the newest dimensions.
- [ ] 3.5 Generate current-screen snapshots and diffs from backend terminal state with per-generation sequence numbers, and verify frame ordering and snapshot recovery after a sequence gap.

## 4. Xterm Lazy Scrollback Adapter

- [ ] 4.1 Pin the supported xterm 5.5 version and add narrow local types for the required buffer, circular-list, viewport, and cell internals; verify frontend type checking and the existing production build succeed.
- [x] 4.2 Implement protocol cell-run conversion to xterm `BufferLine` values, and verify unit fixtures preserve default/indexed/RGB colors, styles, wide cells, combining text, and wrapped-row flags.
- [x] 4.3 Implement atomic placeholder-backed page insertion with scrollback-capacity checks, marker shifting, `ybase`/`ydisp` adjustment, scrollbar synchronization, and repaint, and verify addon tests preserve the top visible row and existing marker positions.
- [x] 4.4 Implement threshold-based history requests, one-request deduplication, contiguous-range validation, stale-page rejection, and retry after failure, and verify each state transition with focused addon tests.
- [x] 4.5 Extend OSC133R handling with the server-only full-history reset parameter while preserving ordinary marker-based erase behavior, and verify both reset forms independently in shell integration tests.
- [x] 4.6 Integrate the addon with xterm connection, reconnect, resize, and live-output handling and remove lazy-capable clients' dependency on full replay metadata; verify frontend tests show terminal input remains enabled throughout page loading.
- [ ] 4.7 Serialize screen-frame application with history insertion and reset/resize mutations, and verify snapshots and diffs arriving during page insertion preserve loaded history, the live screen, and viewport position.

## 5. End-to-End and Performance Verification

- [ ] 5.1 Add an end-to-end reconnect fixture with multi-megabyte history and verify the current screen becomes usable before any history request or full-history transfer occurs.
- [ ] 5.2 Add end-to-end scrolling coverage and verify multiple pages load without gaps or duplicates while the viewport remains anchored and new PTY output continues correctly.
- [ ] 5.3 Add end-to-end resize coverage and verify old pages are cleared, stale responses are ignored, retained long lines fully reflow, and the new current-screen position matches the advertised generation.
- [ ] 5.4 Run Rust tests, frontend unit/type checks, the production build, and terminal Playwright tests, and record reconnect bytes, time-to-current-screen, and resize completion for the large-history fixture to confirm bounded initial client work.
- [ ] 5.5 Add end-to-end screen-frame interleaving coverage and verify backend-authoritative snapshots/diffs remain ordered with history pages and cannot corrupt either the loaded scrollback or current screen.