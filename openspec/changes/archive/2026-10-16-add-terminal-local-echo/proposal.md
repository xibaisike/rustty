# Proposal

## Why

The cell-diff client is fully backend-authoritative: it discards raw PTY output (`OUTPUT` is dropped when `cell_diff` is negotiated) and only repaints when a screen diff/snapshot frame arrives. Every millisecond of latency in the input→PTY→echo→frame pipeline is therefore exposed directly on each keystroke — typed characters appear only after the round trip, and any batching or scheduling hiccup on the path reads as "terminal卡顿". VSCode/code-server solved this class of problem with speculative local echo, but that work targets byte-stream terminals; this project's cell-diff renderer has no equivalent, so there is nothing masking even healthy network RTT today.

## What Changes

- Add a frontend `LocalEchoAddon` that intercepts `terminal.onData`, and for eligible input (single printable characters, bounded backspace) immediately paints the predicted echo into the xterm buffer — the same buffer the `ScreenFrameAddon` mutates — instead of waiting for the next frame.
- Predictions are speculative overlays with an undo log: every mutated cell's previous content is saved; the buffered cursor is predicted forward. Authoritative frames confirm the cells they overwrite; predictions not confirmed within a timeout (default 200 ms) are rolled back, preventing ghost characters when no echo will ever come (e.g. password prompts with echo off).
- Prediction is gated by state the client already owns from frames: only on the normal screen, with mouse tracking off, insert mode off, and known geometry. Escape sequences, control characters, Enter, Tab, and large batched input (paste) are never predicted.
- `ScreenFrameAddon` gains a small frame-context surface (active screen, modes, cursor, geometry) and pre/post-apply hooks so the predictor can gate itself and reconcile against frames.
- New client options `localEcho` (default: enabled for cell-diff clients) and `localEchoTimeoutMs`, settable via `SET_PREFERENCES` / URL query like other preferences.

## Capabilities

### New Capabilities

- `terminal-local-echo`: speculative, rollback-corrected local echo of eligible user input on the cell-diff terminal client, masking input→echo latency for interactive typing.

### Modified Capabilities

None. Frames remain authoritative; the frame-application reconciliation hooks are internal to the frontend and change no existing spec-level behavior, wire format, or protocol.

## Impact

- **Frontend (`packages/app/`)**: new `xterm/addons/localEcho.ts` + `__tests__/localEcho.test.ts`; `xterm/index.ts` (addon wiring, `onData` hook, `ClientOptions`); `xterm/addons/screenFrame.ts` (context exposure + reconciliation hooks).
- **Backend (`src/`)**: none. The companion latency audit confirmed the server flush interval is already 16 ms and the WS path is notify-driven; no server change is part of this proposal.
- **Wire protocol**: none — purely client-side speculation; older/newer servers and clients interoperate unchanged.
- **Config**: two additive client options with safe defaults; unknown keys are ignored by older builds.
