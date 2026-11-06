# Design

## Context

The WebSocket terminal protocol already carries a metadata message class: `HistoryMetadata` (JSON frame, prefix `5`) is produced by `TermState`, queued per connection in `Session`, and coalesced by `push_cell_diff` in `src/session.rs`. `ServerMsg` in `session.rs` enumerates outbound messages; `src/ws.rs` maps each variant to a wire prefix byte (next free byte: `;` after `:` = screen snapshot). The server currently has no notion of the session's working directory — only the frontend tracks cwd, by parsing OSC 7 in the xterm status-bar addon (`statusBar.ts`), and only in the connected client's view. Git context exists server-side via `GitService` (gix), constructed in `lib.rs` only when `file_root` is configured, with `repository_context(cwd)` returning the head branch name and enforcing a workspace-root boundary. `Session::feed` runs synchronously on the PTY reader thread; git resolution is async, so the two cannot share a call stack.

## Goals / Non-Goals

**Goals:**

- A server-owned, authoritative session context (cwd, branch, commit) delivered over the existing WebSocket message queue, with attach-time and on-change delivery, coalesced per connection.
- Cwd detection that works with standard shell integration (OSC 7), consistent with what the frontend already parses.
- Git context that reuses the existing gix discovery and its workspace-root boundary.

**Non-Goals:**

- Changing `HistoryMetadata` or the history/scrollback protocol.
- Exposing session metadata through the HTTP `/sessions` list endpoint (deferred; see Open Questions).
- Watching `.git` for out-of-band HEAD movement; no `notify`-based invalidation.
- Falling back to `/proc/<pid>/cwd` polling when the shell lacks OSC 7 integration.

## Decisions

### 1. `SessionMetadata` lives in `session.rs`, next to `ServerMsg`

The type describes the OS-level session (its process's cwd and repo state), not VT state, so it does not belong in `src/term/`. Shape:

```rust
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
pub struct SessionMetadata {
    pub cwd: Option<String>,
    pub git_branch: Option<String>,
    pub git_commit: Option<String>,
}
```

Serialized as a JSON frame with snake_case field names, matching `HistoryMetadata`'s wire shape. Wire prefix: `;` (`OUT_SESSION_META`), delivered through a new `ServerMsg::SessionMetadata(SessionMetadata)` variant and `send_json_frame`, like the history metadata path. *Alternative*: binary varint framing like screen diffs — rejected; the payload is three optional strings, and JSON keeps the frame debuggable and consistent with the other metadata frames.

### 2. OSC 7 scanner as a sibling of `osc133.rs`, with chunk-boundary carry

New `src/osc7.rs` exposing a stateful scanner (feed bytes in, get cwd strings out). It recognizes `ESC ] 7 ; <payload> (BEL | ST)` where payload is either `file://host/path` (path taken from the URI, percent-decoded) or a bare absolute path. Unlike `osc133::scan`, which is per-chunk and misses sequences split across PTY reads, the scanner keeps a bounded carry buffer (capped at a few hundred bytes; over-long or malformed payloads are dropped) so split sequences are still decoded. *Alternative*: per-chunk scan mirroring `osc133` exactly — rejected because OSC 7 arrives once per prompt redraw and a missed split silently loses the only cwd update.

### 3. Sync detection, async enrichment, broadcast through the existing queue

`Session` gains `session_metadata: SessionMetadata` and the scanner runs inside `Session::feed` (same thread as the PTY reader, no locking changes). Cwd updates are written to `session_metadata.cwd` immediately, and every consumer mode gets a coalesced `ServerMsg::SessionMetadata` broadcast via the same retain-and-push pattern `push_cell_diff` uses for `HistoryMetadata` (extended to that variant), so all three client modes — not just CellDiff — get the coalescing guarantee.

Git enrichment cannot run on the reader thread (gix discovery is async in `GitService`). When `feed` detects a cwd change, it stashes the pending cwd and the WS layer's background task (or a `tokio::spawn` from `feed` itself) resolves git context and writes the result back:

- Resolution path: `GitService` clone (it is `Clone` and `Arc`-shared in `AppState`) → a new lightweight method `session_head(cwd) -> (branch, commit)` that reuses `discover_repository` + workspace-root boundary and returns the head branch name and HEAD commit id (both `Option`; null when not a repo, repo outside workspace, or no `file_root` configured at all).
- Write-back: `SessionManager::with(name, …)` compares the resolved tuple against `session_metadata`; on change it updates the field and enqueues the coalesced broadcast. Unchanged results produce no frame, satisfying the "no unchanged broadcast" requirement.
- The task is spawned per cwd change with a short debounce (250 ms, reset by newer changes) so bursts of prompt redraws don't fan into concurrent git reads. Session feed ordering is unaffected because the git fields are never on the critical output path.

*Alternative*: resolve git inline in the flush loop thread — rejected, it would block terminal output behind filesystem/git work.

### 4. Seeding and re-evaluation triggers

The tracked cwd starts as the PTY spawn cwd (`config.cwd`, passed to `pty::spawn`) when the session is created; sessions with no configured spawn cwd start with `None`. Git context is (re-)evaluated on: session creation/first attach, every cwd change, and each OSC 133 command-finished event (best-effort; `process_osc133` is currently disabled in `feed`, and enabling it just for re-evaluation is out of scope — so without shell integration, HEAD movement becomes visible on the next cwd change or attach). Deliberately no `.git` watcher: `notify`-based invalidation adds watcher lifecycle per session for a low-value freshness gain.

### 5. Frontend: one new command, one callback, server-authoritative cwd

`Command` enum in `xterm/index.ts` gains `SESSION_META = ";"`; the frame dispatch decodes the JSON and invokes a new `onSessionMetadata` callback on the terminal widget (wired in `terminal/index.tsx`, replacing the `onCwdChange` wiring). `ActiveSessionContext.cwdBySession` is fed exclusively by this callback — the client-side OSC 7 cwd path is removed: the statusBar addon's OSC 7 cwd parsing and the `onCwdChange` → `publishCwd` wiring in `terminal/index.tsx` go away, with no fallback for servers that predate the frame. The status bar / navigator take cwd, branch, and commit from the metadata.

## Risks / Trade-offs

- [Shells without OSC 7 integration report only the seed cwd] → Documented limitation; there is no client fallback (client-side OSC 7 cwd detection is removed), so the tracked cwd stays at the seed value until the shell emits OSC 7, and `/proc` polling is an explicit non-goal.
- [Git reads on every cwd change add latency] → Debounced, off the output path, coalesced in the queue; a slow or failed read leaves the previous metadata standing rather than blocking output.
- [`process_osc133` is currently commented out, so commit-advance freshness depends on cwd changes] → Acceptable for v1; re-evaluation on OSC 133 D is a small follow-up if shell integration is enabled.
- [New wire byte must not collide] → `;` is the next free byte after `:` in the outbound enum; the mapping is asserted by the enum's ordering and covered in tests.
- [Mutex contention: spawned task locks the session map to write back] → Same lock discipline as every other session mutation; the critical section only compares-and-enqueues.

## Migration Plan

Additive wire protocol: old clients ignore the unknown `;` frame; new clients tolerate its absence (callback simply never fires). Rollback is reverting the server — no persisted state, no config changes.

## Open Questions

- Whether `/sessions` (`SessionInfo`) should also expose cwd/branch/commit for the sidebar list — deferred until the sidebar needs it; the `SessionManager` already owns the data, so it is a small additive follow-up.
- Whether the debounced git task should also refresh on attach of a *second* viewer (metadata may be stale by minutes) — cheap to add (re-evaluate on attach), decided during implementation.
