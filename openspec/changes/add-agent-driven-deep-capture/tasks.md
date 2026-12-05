# Tasks

## 1. Verification spike: dsh MCP wiring

- [ ] 1.1 Verify a cordis patch can mount `@deepseek-ai/dsh-mcp-client` (streamable-http, url/headers from `process.env` via `!!js`, `failOnStartupError: true`) against a trivial local MCP test server, and that `dsh headless --json` sees the tools as `mcp__ttyx__*`; record the working patch snippet in the change directory notes. Verify: a headless run lists/calls the test tool successfully.
- [ ] 1.2 Verify the capture patch can disable dsh's native execution tools (bash, fs editor, web) so the agent acts only through MCP; if the headless bundle cannot strip them, build a minimal capture composition instead and record which approach works. Verify: a prompted headless run has no native shell tool available (tool list in the NDJSON log).

## 2. Agent channel: per-run env injection

- [x] 2.1 Add `extra_env: BTreeMap<String, String>` to `RunRequest` (src/agent/spawn.rs), merged over the resolved plan env in `create_run`; update all existing call sites with empty maps. Verify: unit test that extra_env reaches the spawned child (echo env via a test engine template) and that notebook runs are byte-identical with an empty map; `cargo test agent` passes.

## 3. Capture core: state machine and safety primitives

- [x] 3.1 Replace `eligibility()` in src/snapshot/deep.rs with writable + foreground-leader ≠ session shell (pid + start-time comparison via `pty_root_pid`/`pty_root_start`); delete `PAGER_ALLOWLIST`, `page_down_key`, `restore_keys`. Verify: unit tests for shell-foreground rejection, non-shell acceptance, read-only rejection, pid-reuse safety; existing eligibility consumers compile.
- [x] 3.2 Implement the named-key vocabulary module (name→bytes map: space, enter, up, down, page_up, page_down, home, end, g, G, q, esc) and search-text sanitization (reject control chars). Verify: unit tests cover every mapping, rejection of unknown names/raw bytes, and control-char rejection.
- [x] 3.3 Implement `CaptureManager` + `CaptureState` (AwaitingRestore → Capturing → Finalizing → Done/Failed) holding session, original app identity, accumulated frames, registered restore keys, deadlines, token, run id; per-session lock via existing `capture_in_progress`. Verify: unit tests for fail-closed (send before set_restore rejected), replaceable registration, single-capture-per-session rejection.
- [x] 3.4 Implement the shared finalizer: foreground-gated restore write (pid+start-time match; skip + report when app gone), lock release, state transition; Drop-guard backstop. Reuse `settle()`/`frame_hash`/`stitch_pages` for frame accumulation and finish-time stitching. Verify: unit tests (real PTY sessions like deep.rs's existing test harness) for restore-on-finish, restore-on-drop, skip-when-app-gone, and no keys delivered to a shell.

## 4. MCP endpoint

- [x] 4.1 Implement `POST {base}/api/capture/mcp`: JSON-RPC 2.0 `initialize`, `notifications/initialized`, `tools/list`, `tools/call`, `ping`; plain JSON responses; GET → 405; Bearer-token lookup in CaptureManager; mounted without the shared credential middleware. Verify: HTTP tests for handshake, tool listing, unknown/missing token rejection, and token-to-session binding (no session parameter accepted).
- [x] 4.2 Wire the six tools (`capture_context`, `send_keys`, `search`, `set_restore`, `finish`, `abort`) to CaptureManager operations with per-write foreground gating, server-side settle + frame accumulation, budget reporting (`pagesLeft`, `timeLeftMs`), and bounds refusal. Verify: HTTP-level tests drive a real PTY pager session through context → set_restore → send_keys → finish and assert the stored `deep` snapshot contains multi-screen content; injection attempts (raw bytes, post-exit keys) are refused.

## 5. Orchestrator and async API

- [x] 5.1 Implement the capture orchestrator: create capture + token, compose the prompt (context, tool contract, strategy guidance, budget, verdict-not-content rule), spawn the `dsh-capture` run via `AgentManager::create_run` with `extra_env` (URL/token), cwd from session metadata. Verify: unit test with a stub engine template (scripted MCP client) that a run is spawned with the right env and prompt.
- [x] 5.2 Implement the supervisor task: watch run progress/exit + overall (120s) and idle (60s) deadlines; on exit-without-finish, timeout, or bounds, kill the run and run the finalizer with the proper failure reason. Verify: tests with a stub agent that exits early, hangs, and over-pages — each ends Failed with restore executed and lock released.
- [x] 5.3 Make `POST ?deep=1` async in src/snapshot/api.rs: eligibility + lock checks, then `202 {captureId, runId, state}`; add `capture: {state, reason?, pages}` to the list response; remove the old synchronous `capture_deep` policy path. Verify: API tests for 202 shape, in-progress/conflict errors, list state transitions (running → done with snapshot entry / failed with reason); `cargo test snapshot` passes.

## 6. Engine configuration

- [ ] 6.1 Add the `dsh-capture` engine template to config.json and the capture patch file from T1 (MCP client from env, native tools disabled, failOnStartupError). Verify: `GET /api/agent/engines` lists it; a real `dsh headless` run with injected env connects to a running ttyx MCP endpoint and lists the capture tools (integration test, skipped when dsh/API key unavailable).

## 7. Frontend: async deep capture UX

- [x] 7.1 Update packages/app/src/utils/snapshotApi.ts + SnapshotModel/SnapshotController for the 202 contract and `capture` state in list responses (pending/failed with reason). Verify: vitest unit tests for 202 handling, state transitions, and failure-reason propagation.
- [ ] 7.2 Update SnapshotsSection.tsx: Deep button enabled under the new eligibility (tooltip wording: foreground must not be the shell), capturing indicator while running, failure reason display, snapshot appears via existing polling. Verify: vitest component tests for enabled/disabled/pending/failed states; manual check in the running app against a `man` session.

## 8. End-to-end verification

- [ ] 8.1 Real-engine integration test (linux, skipped when dsh/API key unavailable): drive `more` and `man` sessions through the full async flow — 202, agent pages via MCP, finish produces a `deep` snapshot covering first-to-last content, restore leaves the session usable; `htop` capture terminates within bounds with honest restore reporting. Verify: `cargo test` integration suite green, and spec scenarios from both deltas demonstrably covered.
- [ ] 8.2 Security regression checks: post-exit key sends never reach the shell; raw-byte and control-char inputs rejected at the endpoint; a token for session A cannot affect session B; native dsh tools absent in the capture run log. Verify: dedicated tests asserting each refusal, all passing.

## Workflow follow-up

- Sync/archive `add-session-html-snapshots` and `add-agent-notebook-mvp` (both fully implemented) so the MODIFIED delta applies to main specs; do this before archiving this change.
- Archive this change after review; verify the archived main specs carry the modified requirements.