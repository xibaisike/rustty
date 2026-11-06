## Why

Long-running agent CLI sessions can accumulate nearly 5 MB of terminal history. Replaying the entire history after reconnect or resize delays the usable current screen and creates avoidable browser parsing, memory, and rendering pressure.

## What Changes

- Make the backend `vt100` state the authoritative source of terminal display history.
- Restore the current screen first when a client connects or reconnects, with metadata describing the complete history and current-screen position.
- Produce backend-authoritative current-screen snapshots and diffs, and serialize their application with history-page insertion so concurrent updates cannot corrupt the live screen or retained history.
- Load older display rows on demand when the user scrolls toward unloaded history, and insert them into the existing xterm buffer while preserving the viewport.
- Fully reflow retained terminal history when the terminal width changes, invalidate stale history pages, clear the client through OSC133R, and restore the resized current screen.
- Define generation-aware, ordered WebSocket messages so resize and concurrent terminal output cannot mix history or screen frames from different layouts.

## Capabilities

### New Capabilities

- `terminal-history-replay`: Current-screen-first restoration, on-demand terminal history paging, xterm scrollback insertion, and generation-based full reflow after resize.

### Modified Capabilities

None.

## Impact

- Backend terminal state and session ownership in `src/term_state.rs` and `src/session.rs`.
- WebSocket terminal protocol, screen-frame sequencing, and replay ordering in `src/ws.rs`.
- xterm connection, resize, scroll, and serialized screen/history updates under `packages/app/src/components/terminal/xterm/`.
- Tests for reconnect latency behavior, history paging, viewport stability, stale-page and stale-frame rejection, screen/history interleaving, and full resize reflow.
- The client will depend on a small isolated adapter around xterm 5.5 private buffer APIs; the xterm version must remain pinned and compatibility-tested.