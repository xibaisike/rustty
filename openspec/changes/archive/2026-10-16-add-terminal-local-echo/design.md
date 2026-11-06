# Design

## Context

The negotiated client runs with `cellDiff = true` (`packages/app/src/components/terminal/xterm/index.ts`): raw `OUTPUT` frames are dropped, and xterm.js never parses PTY bytes. Instead, `ScreenFrameAddon` applies binary screen diffs/snapshots by mutating the xterm buffer service directly (`terminal._core._bufferService`), so the backend's vt state machine is the single authority on what the screen contains. Frames already carry everything a predictor needs to gate itself: `active_screen`, `modes` (insert, wraparound, mouse tracking, …), `cursor { row, column, visible }`, `screen_rows`, `columns`, plus generation/revision bookkeeping. Input flows through `terminal.onData` → `sendData` → one WebSocket `INPUT` frame per event, with no client-side batching. `RenderQueue` is the declared single serialization point for buffer mutations and is currently a synchronous pass-through.

Latency audit status (companion finding that motivated this change): the server flush pipeline is `feed` → `flush_if_due` (16 ms) → a 5 ms poller → per-connection `Notify`; the WS writer is a `tokio::select!` on that notify. No static ~1 s bottleneck exists in current source, so residual latency is RTT plus scheduling — exactly the class of latency local echo masks. A separate runtime measurement effort continues outside this change.

## Goals / Non-Goals

**Goals:**

- Typed printable characters and bounded backspace paint in the same input event (one render frame), before the round trip completes.
- Authoritative frames always win; predictions never leave permanent artifacts, including when no echo ever arrives (echo-off prompts).
- Prediction self-gates using state the client already owns (active screen, modes, geometry); full-screen / mouse applications see zero behavior change.

**Non-Goals:**

- Server-side changes, protocol changes, or termios introspection (a server-reported ECHO flag was considered and rejected: interactive shells run the TTY in raw mode with ECHO off while readline performs echo itself, so a termios gate would disable prediction exactly where users type the most).
- Predicting Enter, Tab completions, escape sequences, control chords, paste batches, or scroll-inducing wraps.
- VSCode-style confidence scoring / progressive tentative styling (dimmed predictions) — visual treatment is default-styled, matching the cells it overwrites.

## Decisions

### 1. Predict at the cell layer, in the frontend, against the real buffer

New `packages/app/src/components/terminal/xterm/addons/localEcho.ts`. `index.ts` calls `localEchoAddon.predict(data)` synchronously inside the existing `onData` handler, before `sendData(data)`. Mutations go through the shared `RenderQueue` — free today (pass-through) and correct if the queue ever becomes asynchronous. The predictor paints with `createCell`-compatible cells, reusing the overwritten cell's fg/bg/style flags and replacing text/width, because echo uses the shell's current SGR which the client cannot know; the nearest correct styling is the style already present at the cursor. *Alternative*: a separate decoration/overlay layer — rejected, xterm renders only the buffer, and the frame path already owns buffer mutation.

### 2. Undo log + timeout expiry, not VSCode-style byte tracking

VSCode reconciles predictions against the raw byte stream; this client has no byte stream to compare against, and — decisive — **diffs are computed against the server's screen state, not the client's**. A speculated cell the server never wrote is covered by no future diff run (nothing changed server-side), so without explicit rollback it would ghost forever (classic case: `sudo` password prompt — typed chars would paint and never be corrected). Each prediction batch records `(row, col) -> previous cell` for every mutated cell plus the pre-batch cursor. The predictor also keeps its own **forward** cursor (absolute line) and seeds each event from it — never from the buffer cursor between events: frames keep superseding `buffer.x/y` to the still-catching-up server position, and resuming there would repaint later input over unconfirmed characters (the flicker mode seen under fast typing). Confirmation = a frame covering that cell (diff run / any snapshot). Expiry = unconfirmed after `localEchoTimeoutMs` (default 200 ms) → restore saved cells and cursor (unless a frame has superseded the cursor since the batch began), mark rows dirty, refresh.

### 3. Frame reconciliation order

Hooks on the frame path (`ScreenFrameAddon` exposes them; ordering inside the same queued task as the apply):

1. *Pre-apply*: roll back any expired predictions (frame content must win on overlap).
2. Apply the frame (unchanged existing logic).
3. *Post-apply*: drop undo entries for every cell the frame covered (confirmed). While unconfirmed predictions remain, the buffer cursor is re-asserted to the prediction tail (so arriving frames cannot drag it backwards mid-burst), and `wrapPending` survives exactly when the frame cursor still sits where the deferred wrap would fire; once the batch is fully confirmed, the frame's cursor takes over again.

`reset()` / generation changes clear all prediction state without restore (the screen is being reset anyway). Snapshot coverage = the whole viewport, so a snapshot confirms or supersedes everything outstanding.

### 4. Prediction rules (v1)

Eligibility gate (re-checked per `onData` event): a frame has established context (generation known), `active_screen === "normal"`, `mouse_tracking === 0`, `insert_mode === false`, and geometry is known. Within an eligible event, prediction proceeds byte-by-byte and stops at the first byte it cannot predict: the already-painted prefix stands (it precedes the unpredictable byte in the input stream) and the remainder of that event is left to frames. A **batch** is the contiguous run of still-unconfirmed predictions; consecutive events join the outstanding batch, so *batch start* is where the oldest unconfirmed prediction began — backspace may erase chars painted by earlier events, but never anything older than the batch. The batch ends when fully confirmed or rolled back.

- **Printable characters**: code points with wcwidth 1 or 2 (a minimal wcwidth consistent with the active unicode version, unit-tested with CJK cases; control, combining, zero-width, and format code points are unpredictable and end the run). Write at the cursor, reusing the overwritten cell's fg/bg/style flags; advance by cell width.
  - *Wrap model — deferred (pending) wrap*: when a write ends in the last column with `wraparound` on, set a `wrapPending` flag and leave the cursor on the last column. This mirrors the vt machine that produced the echoed screen, so the predicted cursor matches the frame cursor that confirms it. The flag is cleared by the next predicted printable or backspace, any frame apply, rollback, or batch end.
  - The next predicted printable with `wrapPending` set first wraps to the next row's column 0; a wide character needing 2 cells with only 1 remaining wraps before writing, the same way. If a wrap would cross the **bottom** edge (a scroll), abort that character and the remainder of the event — scrolling shifts scrollback invariants owned by the backend.
  - With `wraparound` off, characters at the last column overwrite that cell in place; the cursor does not advance.
- **Backspace (0x7f / 0x08)**:
  - With `wrapPending` set: clear the flag and blank the pending cell (both cells for a pending wide char) without moving; the cursor stays on that column.
  - Otherwise: move left by one full character width (wide-char aware: landing on a continuation cell moves to its lead cell; a wide char's two cells blank as a unit) and blank the cell(s) the cursor lands on, reusing the overwritten style. Wrapping back onto the previous row is permitted only while it stays within the outstanding batch — never earlier than the batch start; prompt text belongs to the server.
- **Never predicted**: `\x1b`-leading input (arrows, function keys; bracketed-paste envelopes start with `\x1b` and are doubly excluded), control chars, Enter, Tab, NUL, and any single `onData` payload longer than 32 chars (paste). Binary input (`onBinary`) is never predicted. An ineligible byte ends prediction for the remainder of that event.
- A readline line-redraw triggered by fancy editing arrives as normal frames and supersedes via the reconciliation path (§3).

### 5. Configuration

`ClientOptions` gains `localEcho?: boolean` (default true for cell-diff clients; meaningless for legacy raw-output clients and ignored there) and `localEchoTimeoutMs?: number` (default 200). Both flow through the existing `SET_PREFERENCES` + URL-query preference plumbing (`applyPreferences` already handles unknown keys generically).

## Risks / Trade-offs

- [Misprediction flicker (echo-off prompts, race with readline redraws)] → Bounded by the 200 ms expiry and 16 ms server flush; the correction path is the same code that already handles frame arrival.
- [Undo-state divergence if the predictor and frame path interleave] → Both mutate through the single `RenderQueue`; hooks run inside the frame task, so interleaving is impossible by construction.
- [Wide-char continuation-cell corruption on wrap/backspace over CJK] → Predictor manipulates continuation cells explicitly (blank the pair together); unit tests cover wrap, backspace-over-wide, and prediction-at-edge cases.
- [Shoulder-surfing nuance: predictions at an echo-off prompt make characters visible for up to 200 ms that the program never echoed] → Documented; expiry rollback removes them; users who mind can set `localEcho=false`. (VSCode's local echo has the same property.)
- [`writeData`/flow-control and ZMODEM paths are untouched] → They operate on the legacy raw-output path, which this client never uses when `cellDiff` is negotiated.

## Migration Plan

Additive and client-local: servers need no change, older clients ignore the new options — and vice versa. Rollback = ship without the addon / set `localEcho=false`; no persisted state.

## Open Questions

- Whether to underline/dim predicted cells as a tentative visual hint (VSCode does) — deferred; default-styled painting is less code and less flicker.
- Whether expiry should adapt to measured round-trip (e.g., max(200 ms, 2×RTT)) instead of a fixed option — evaluate after runtime latency measurement lands.
- Whether `predict()` should also handle bounded forward-char cursor keys (`\x1b[C`) for readline — excluded from v1, small follow-up if wanted.
