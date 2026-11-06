# Tasks

## 1. OSC 7 cwd scanner

- [x] 1.1 Create `src/osc7.rs` with a stateful scanner that recognizes `ESC ] 7 ; payload (BEL|ST)`, accepts `file://host/path` (percent-decoded path) and bare absolute paths, keeps a bounded carry buffer for sequences split across chunks, and drops malformed/oversized payloads; verify with unit tests covering URI form, bare path, split-across-chunks, BEL and ST terminators, and malformed payloads
- [x] 1.2 Register the module in `src/lib.rs` and verify `cargo test osc7` passes and `cargo build` is clean

## 2. SessionMetadata type and broadcast plumbing

- [x] 2.1 Add `SessionMetadata { cwd, git_branch, git_commit }` (serde, `PartialEq`) and `ServerMsg::SessionMetadata` to `src/session.rs`; initialize `session_metadata.cwd` from the PTY spawn cwd by threading `config.cwd` through `Session::new`/`SessionManager::create`; verify with a unit test that a new session's metadata carries the spawn cwd
- [x] 2.2 Wire the osc7 scanner into `Session::feed`: on a recognized cwd change, update `session_metadata.cwd` and enqueue a coalesced `ServerMsg::SessionMetadata` broadcast to every connection in all client modes (extend the retain-and-push coalescing in `push_cell_diff` to the new variant, and give Lazy/Legacy connections the same coalescing); verify with unit tests: change broadcasts to each mode, same-cwd re-report does not broadcast, and queued frames coalesce to the latest
- [x] 2.3 Verify `cargo test session` passes including the existing metadata/broadcast tests still green

## 3. Git context enrichment

- [x] 3.1 Add `GitService::session_head(cwd)` returning `(Option<branch>, Option<commit>)` using existing repository discovery plus the workspace-root boundary (null when not a repository, outside the workspace, or detached HEAD); verify with unit tests covering in-workspace repo, non-repo, and outside-workspace cases
- [x] 3.2 Spawn the debounced (250 ms) async enrichment task on cwd change / session creation when a `GitService` exists (null git fields when `file_root` is unconfigured): resolve, compare with `session_metadata`, and on change update plus enqueue the coalesced broadcast through `SessionManager::with`; verify with a unit/integration test that a resolved change broadcasts one frame with branch+commit and an unchanged resolution broadcasts nothing
- [x] 3.3 Verify `cargo test` (backend suite) passes

## 4. WebSocket wire framing

- [x] 4.1 Add `OUT_SESSION_META = b';'` in `src/ws.rs`, map `ServerMsg::SessionMetadata` through `send_json_frame`, and send one frame on attach for every client mode (CellDiff, Lazy, Legacy) before live output; verify with a WS integration test asserting attach-time delivery and unknown-frame tolerance of the existing dispatch
- [x] 4.2 Verify `cargo test ws` passes and a manual run of `ttyd` shows the `;` frame (e.g. via `websocat`) with correct JSON fields

## 5. Frontend consumption

- [x] 5.1 Add `SESSION_META = ";"` to the `Command` enum and JSON decoding/dispatch in `packages/app/src/components/terminal/xterm/index.ts`, exposing an `onSessionMetadata` callback carrying `{ cwd, git_branch, git_commit }`; verify with a protocol dispatch unit test
- [x] 5.2 Wire the callback in `packages/app/src/components/terminal/index.tsx` and retire the client-side OSC 7 cwd path: remove the statusBar addon's OSC 7 cwd parsing and the `onCwdChange` → `publishCwd` wiring, publishing cwd into `ActiveSessionContext` only from the server frame; make branch/commit available to the status bar / navigator; verify with component tests that the context updates from a server frame, that OSC 7 output alone does not change it, and that the surfaces render branch and commit
- [x] 5.3 Verify `npm run typecheck` and `npm run test` pass in `packages/app`

## 6. Integration verification

- [ ] 6.1 End-to-end check in a dev environment: start `ttyd` with a `file_root` inside a Git repo, attach a client, `cd` within the repo and across the workspace boundary, and confirm frames arrive on attach and on change with correct cwd/branch/commit and null git fields outside the workspace; confirm an older client build ignores the new frame
