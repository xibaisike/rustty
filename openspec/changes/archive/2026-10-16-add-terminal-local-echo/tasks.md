# Tasks

## 1. Predictor core

- [x] 1.1 Create `packages/app/src/components/terminal/xterm/addons/localEcho.ts` with a `LocalEchoAddon` (gating state holder + `predict(data)` entry): printable-char painting with undo-log capture, cursor advance, wraparound handling, bottom-edge abort; verify with vitest unit tests (`__tests__/localEcho.test.ts`) on a fake internals buffer mirroring `screenFrame.test.ts` patterns: single char, ASCII run, CJK wide char + continuation, deferred wrap (cursor stays on the last column after a write that ends there; the next char lands on the next row), wide char wraps before writing when only one column remains, wraparound-off overwrite at the last column, abort at bottom edge
- [x] 1.2 Add bounded backspace prediction (wide-char aware, never crossing the batch start); verify tests: backspace erases predicted char, backspace at batch start is a no-op, backspace over a wide char removes both cells, backspace with pending wrap blanks the pending cell(s) without moving, wrapping back onto the previous row is allowed only within the batch
- [x] 1.3 Add skip rules: escape-leading input, control characters, Enter, Tab, payloads > 32 chars, unknown generation / alternate screen / mouse tracking / insert mode / unknown geometry; verify a test per rule that the buffer is untouched, plus a remainder-drop test: an ineligible byte mid-event keeps the painted prefix and skips the rest of that event

## 2. Reconciliation and expiry

- [x] 2.1 Implement undo-log expiry timer (`localEchoTimeoutMs`, default 200): restore saved cells + pre-batch cursor, mark rows dirty, refresh; verify tests: unconfirmed prediction rolls back (password-prompt ghost case), rolled-back rows repaint
- [x] 2.2 Implement frame reconciliation hooks: pre-apply expired rollback, post-apply confirmation of covered cells, cursor supersede, `reset()` clears without restore; verify tests: diff run confirms covered cells (no rollback fires), snapshot confirms all, rollback-before-apply loses to frame content on overlap, reset clears state

## 3. ScreenFrameAddon integration surface

- [x] 3.1 Expose frame context (active screen, modes, cursor, geometry, generation) and pre/post-apply hooks from `screenFrame.ts` without changing its public behavior; verify existing `screenFrame.test.ts` stays green plus new hook-ordering tests

## 4. Client wiring and options

- [x] 4.1 Wire the addon in `xterm/index.ts`: construct with the shared `RenderQueue`, call `predict(data)` in the `onData` handler before `sendData`, subscribe to frame pre/post hooks; add `localEcho` / `localEchoTimeoutMs` to `ClientOptions` + `applyPreferences`; verify dispatch/wiring unit tests and that legacy (`cellDiff=false`) clients never predict

## 5. Verification

- [x] 5.1 `npm run typecheck` and `npm run test` pass in `packages/app`
- [x] 5.2 Manual check: type at a bash prompt with artificial 200 ms WS delay (e.g. `tc` or devtools throttling) — characters paint immediately, no ghosting at `sudo` password prompt, vim/htop behavior unchanged, undo path invisible during normal typing
