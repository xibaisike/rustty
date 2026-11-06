# Proposal

## Why

The server already pushes terminal-state metadata to clients (`HistoryMetadata`: generation, revision, geometry), but nothing tells a client *where* the session is working. cwd today is reconstructed client-side by parsing OSC 7 in the xterm status-bar addon, git context is only available through separate authenticated HTTP calls, and late-attaching viewers receive no session context at all. A server-owned `SessionMetadata` message — modeled on `HistoryMetadata` — gives every connected client an authoritative, on-attach snapshot of the session's cwd and its Git state (branch, HEAD commit), pushed whenever it changes.

## What Changes

- Add a `SessionMetadata` value type (session-level, sibling of `HistoryMetadata`): `cwd`, `git_branch`, `git_commit` (all optional strings; `None` means "unknown / not applicable").
- Add `ServerMsg::SessionMetadata` and a new outbound WebSocket wire prefix (`;`, the next free byte after `:` = `OUT_SCREEN_SNAPSHOT`), delivered as a JSON frame like the other metadata messages.
- Server tracks the session cwd by parsing OSC 7 (`file://host/path` and bare-path forms) from PTY output in the session feed, seeded with the PTY spawn cwd. Detected cwd changes trigger a recompute of the Git fields.
- Git branch/commit are resolved via the existing gix-based repository discovery, reusing the `GitService` boundary: repositories outside the workspace root yield `null` branch/commit (cwd itself is still reported).
- Broadcast semantics mirror `HistoryMetadata`: sent once on attach (all client modes — Legacy, Lazy, CellDiff), re-sent on every change, coalesced in the outbound queue so at most one `SessionMetadata` is queued per connection.
- Frontend: the xterm client handles the new `;` frame and exposes the metadata through a callback; the client-side OSC 7 cwd path (status-bar addon → `onCwdChange` → `ActiveSessionContext`) is removed — session cwd is obtained exclusively from `SessionMetadata` — and the status bar / navigator render cwd, branch, and commit from it.

## Capabilities

### New Capabilities

- `session-metadata`: server-tracked session context (cwd plus Git branch/commit within the workspace boundary) delivered to connected clients over the terminal WebSocket, on attach and on change.

### Modified Capabilities

None. `file-explorer` requirements are untouched; the separately planned `align-file-explorer-with-session-cwd` change consumes session cwd and is unaffected at the spec level.

## Impact

- **Backend (`src/`)**: `session.rs` (new `SessionMetadata` type, `ServerMsg` variant, broadcast/coalescing in `flush`/`resize` paths), a new OSC 7 scanner alongside `osc133.rs`, `pty.rs` (seed cwd from spawn `cwd`), `ws.rs` (new `OUT_SESSION_META` byte, send on attach and on drain), Git context resolution wired from the session's cwd through the existing `GitService`/gix discovery (head commit id added alongside the existing head branch name).
- **Frontend (`packages/app/`)**: `xterm/index.ts` protocol enum and frame dispatch, new `onSessionMetadata` callback, `ActiveSessionContext` consumer, status bar / navigator display of branch and commit.
- **Wire protocol**: additive only — a new outbound frame byte; existing clients that ignore unknown bytes are unaffected.
- **Dependencies**: none new (gix and the OSC scanning pattern already exist).
