# Tasks

## 1. xterm-kit Scaffolding

- [x] 1.1 Create the `packages/xterm-kit/src` tree per design D8 (`contract/`, `engines/`, `runtime/`, `models/`, `controllers/`, `views/`, `persist/`) plus `tests/` and `stories/` roots matching the tsconfig `include`; verify the directories exist and `tsc --noEmit` passes on a barrel `index.ts`.
- [x] 1.2 Add `scripts` to `packages/xterm-kit/package.json` (`typecheck`, `test`, `build`) with a vitest config + setup and a stories harness following the `packages/ui-kit` pattern (vitest.config.ts, vitest.setup.ts, scripts/); verify `npm run typecheck` and `npm run test` execute green with a trivial smoke test.

## 2. Cell Event Contract & DSH Fixtures

- [x] 2.1 Sample one successful DSH headless run with a real key (`DEEPSEEK_API_KEY=... dsh headless --json "list files, then reply ok" > fixture`), plus one tool-using run if the first contains no tool events; commit both NDJSON outputs and the already-captured error-path output as test fixtures under `xterm-kit/tests/fixtures/`; verify every line of each fixture parses as JSON and the success fixtures contain message-content events beyond `session`/`status`/`final`.
- [x] 2.2 Define the versioned cell event contract in `contract/` (run-start with sessionId+cwd, lifecycle status, message-chunk, tool-call, tool-call-update, subagent-start/end, final, run-end with status + structured error, raw-fallback) as TS types plus runtime guards; verify unit tests validate every fixture line into contract events and reject a malformed line and an unknown `type` into raw-fallback without throwing.
- [x] 2.3 Record the DSH CLI version used for the fixtures in run-metadata shape (contract carries an `engineVersion` field on run-start); verify a unit test asserts the field round-trips through the guard.

## 3. Engine Adapters

- [x] 3.1 Define the `EngineAdapter` interface in `engines/types.ts` (`spawnRequest(notebookConfig, cell, composedPrompt)` → `{engine, cwd, prompt, sessionId?}`; `normalize(bytes)` → contract events, incremental) and implement `dsh-headless.ts`: line splitting over a byte buffer, `\r` stripping, NDJSON parse, mapping per the `agent-engine-adapters` spec (session→run-start, status→lifecycle, final→final answer, turn_end error→run-end error); verify unit tests replay all three fixtures through the adapter and assert the exact contract event sequences, including sessionId capture and error code/message on the error fixture.
- [x] 3.2 Implement `mock.ts` replaying fixture bytes through the same normalize path at a controllable pace; verify a test shows the mock adapter produces the identical event sequence as feeding the same fixture bytes through `dsh-headless`.
- [x] 3.3 Implement the raw-byte sidecar utility (`persist/`): append received bytes verbatim, expose persisted byte length, bounded-debounce flush plus explicit `flush()`; verify a unit test asserts persisted bytes are byte-identical to received bytes (including `\r\n`) and persisted length never exceeds received length.

## 4. Notebook Model & Controller

- [x] 4.1 Implement `NotebookModel` (zustand store outside React): cells (agent | markdown) with order, per-run streaming buffers coalesced per animation frame, header-tree derivation (agent `#` / subagent `##` nesting / tool blocks), cell statuses (idle, running, reconnecting, cancelled, interrupted, failed, done), and sessionId write-back on run-start; verify unit tests drive fixture event sequences into the model and assert the header tree, coalescing (multiple chunks within one frame produce one snapshot version), and status transitions.
- [x] 4.2 Implement run finalization in the model: on run-end serialize the header tree to finalized markdown appended as a new markdown cell after its agent cell; re-runs append new output and never touch existing finalized cells; verify a unit test asserts append-on-rerun and that a simulated hand edit to a finalized cell survives a subsequent run.
- [x] 4.3 Implement `NotebookController`: `runCell` (compose prompt = notebook context block + resolved `@`-references to finalized outputs + cell prompt; call channel; pipe events to model and bytes to sidecar), `cancelRun` (kill + mark cancelled with partial output), `insertCell`/`deleteCell`/`moveCell`; verify controller tests assert the composed prompt contains the context block and referenced output content, and cancel marks the cell cancelled while keeping streamed text.

## 5. Notebook Views

- [x] 5.1 Select and add the markdown rendering dependency behind a `MarkdownCell` seam (design Open Question; prefer small parse lib + own component mapping) and implement `MarkdownCell` rendering both streaming (throttled re-render) and finalized states, with collapsible `ToolCallBlock` quote blocks; verify a story renders a full mock fixture run with tool blocks collapsing, and an RTL test asserts finalized markdown headers are present in the DOM.
- [x] 5.2 Implement `NotebookView`, `ConfigBar` (engine, model, key reference — assert no secret input exists), and `AgentCell` (prompt editor, run/cancel controls, status badges including reconnecting and interrupted); verify RTL tests cover run control wiring and that ConfigBar persists only the key reference.
- [x] 5.3 Implement `OutlinePanel` from the model's header tree with click-to-scroll navigation, and cell drag-reordering via dnd-kit; verify an RTL test asserts outline entries match the fixture's header tree and reordering updates model order.
- [x] 5.4 Assemble the storybook end-to-end story: mock engine runs a fixture through controller → model → views with outline and finalization; verify the story plays to a finalized markdown cell without console errors.

## 6. Rust Agent-Run Channel

- [x] 6.1 Add the `engines` registry to `src/config.rs` + `config.json` (template struct: cmd, args, env with `${secret:...}` references resolved server-side, prompt_via, resume_flag) including a `dsh-headless` entry; verify cargo tests cover template resolution, unknown-engine rejection data, and that serialized registry responses never contain env secret values.
- [x] 6.2 Implement `src/agent/spawn.rs`: piped `tokio::process` spawn (no PTY) with cwd, injected env, prompt via the template channel, resume flag applied when sessionId present, runId issued and registered with child handle + append-only log file (stdout bytes appended verbatim as produced); verify a cargo integration test spawns an echo-style template engine and asserts the log equals the produced bytes and the child holds no controlling tty.
- [x] 6.3 Implement `src/agent/routes.rs`: `POST /api/agent/runs`, `GET /api/agent/runs` (id, engine, state, exit code), `GET /api/agent/runs/:id` (log length for offset validation), `DELETE /api/agent/runs/:id` (terminate + exit report), wired in `lib.rs` behind the existing auth middleware; verify cargo integration tests cover authenticated CRUD, 401 on missing credentials, kill producing an exit state, and empty registry semantics.
- [x] 6.4 Implement `src/agent/ws.rs` `/ws/agent`: attach `{runId, since_bytes}` → replay `log[since_bytes..]` → live stdout frames → stderr frames on a separate tag → exit frame with code; reject offsets beyond log length; runs keep executing with zero watchers; verify a cargo integration test disconnects mid-run, reattaches with the persisted count, and asserts the union of first-attach and replay bytes equals the full log exactly once, plus rejection of an over-length offset.

## 7. Runtime Client & MVP-1 End-to-End Acceptance

- [x] 7.1 Implement `runtime/AgentChannel` in xterm-kit: REST create/list/delete + WS attach carrying the sidecar's persisted byte length, byte routing into sidecar (verbatim) and adapter (normalize), reconnect-on-drop, cancel via DELETE; verify unit tests against a mock transport assert create→attach→stream→exit sequencing and reattach offset equals persisted length.
- [x] 7.2 Wire a dev harness page (xterm-kit standalone dev entry or app debug route) binding notebook → AgentChannel → real backend with the `dsh-headless` engine; verify a real run of "list files, then reply ok" streams into the markdown cell and finalizes, and the sidecar is byte-identical to the server log.
- [x] 7.3 MVP-1 headline acceptance (design D9): with a real run in progress, reload the browser mid-run — the cell shows reconnecting, catches up from the persisted offset, and streams to completion; verify the finalized markdown and sidecar show no gap and no duplication against the server log, and record the acceptance run (commands + observed result) in the change directory.

## 8. Persistence & Document Codec (MVP-2)

- [x] 8.1 Implement `persist/docCodec`: NotebookDoc ↔ `notebook.md` (frontmatter: engine, model, keyRef, cell order, per-cell sessionId; body: prompts + finalized outputs) and `runs/<runId>.ndjson` sidecar placement, read/written through the workspace file API; verify round-trip tests (save → reopen restores cells, config refs, sessionIds, finalized outputs) and that no secret value can appear in serialized output.
- [x] 8.2 Implement flush policy hooks: bounded-debounce sidecar writes, forced flush on run-end and `pagehide`; verify a test asserts the replay window after a simulated mid-stream unload is bounded by the debounce interval.
- [x] 8.3 Implement interrupted-run recovery UX: on document open, list server runs, mark cells whose runs are gone (server restart) as interrupted with the sessionId retained for a resuming re-run; verify a controller test asserts the interrupted state and that re-run carries the recorded sessionId.

## 9. Subagent Tree & Collaboration UX (MVP-2)

- [x] 9.1 Map subagent contract events into nested `## sub:` header sections in the model and views; when the sampled DSH fixture shows subagents only as tool-call granularity, degrade to tool-call-level sections under the agent header as designed; verify fixture-driven tests assert the nested tree (or the documented degraded shape) and the outline reflects it.
- [x] 9.2 Implement the `@`-reference picker (select a cell whose finalized output is injected) and the notebook context-block editor in `ConfigBar`/`AgentCell`; verify RTL tests assert a picked reference resolves into the composed prompt and removal drops it.

## 10. Dock Integration (MVP-2)

- [x] 10.1 Register the notebook as a multi-instance keep-alive surface in `packages/app` (`dock/surface/surfaceInstances`, zone hosts, rail entry), with strip labels by document path using the shared label-disambiguation rule and workspace-restore persistence of notebook tab placement; verify a playwright e2e opens two notebooks in mixed strips (center + zone), moves a tab between hosts without remount, and reloads to find placement restored.
- [x] 10.2 Verify live-run continuity across surface moves and tab switches (per modified `surface-zones` scenarios): a notebook with a streaming run moved center ↔ zone keeps streaming in place; verify the e2e asserts output growth after the move without a model reset.

## 11. Integration Verification

- [x] 11.1 Run the full verification sweep: `cargo test` (server), xterm-kit `npm run typecheck && npm run test`, app `npm run test` and the notebook playwright specs, `openspec validate add-agent-notebook-mvp`; verify all pass and the change's spec deltas match implemented behavior (spot-check the mid-run-reload and secrets-never-exposed requirements end to end).

## Workflow follow-up

- Archive the change (`/opsx:archive`) after the project's review requirements are satisfied; archiving syncs the five delta specs into `openspec/specs/`.
- After archive, confirm `openspec list --specs` shows `agent-notebook`, `agent-run-channel`, and `agent-engine-adapters`, and that `surface-zones` / `terminal-workspace` main specs carry the notebook-inclusive requirement text.
