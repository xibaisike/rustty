# Persistence Acceptance Record (tasks 8.1–8.3 live wiring, board task-5)

Change: `add-agent-notebook-mvp` · Executed by kit-core · 2026-10-24 (Asia/Shanghai)
Verdict: **PASS** — live document round-trip (8.1), live interrupted-run recovery with
session resume across a REAL server restart (8.3), and the doc-binding re-validation of the
7.3 mid-run-reload headline, all green against the real ttyd server + real dsh engine.
Companion record: `acceptance-mvp1.md` (7.2/7.3 first proofs). Same secrets discipline:
`DEEPSEEK_API_KEY` only in the server process env; the real credential value is loaded by the
acceptance script IN MEMORY for the absence check and never printed or recorded.

## What changed since acceptance-mvp1.md

- **Document persistence is live (8.1)**: `NotebookPersistence` (controllers/) — open()
  (readText → decodeNotebookDoc → model.hydrate, typed invalid-document surfacing), save()
  (optimistic etag; 409 file_changed → approved **last-writer-wins** republish + conflict
  counter, design's multi-tab tolerance), bounded-debounce **auto-save** (400ms/2s bound;
  encode-and-diff so streaming-only frames never write; forced immediate save when a new run
  appears so the doc's `activeRunId` binding is on disk before any mid-run reload), explicit
  Save button in the harness chrome, pagehide flush (doc) alongside `PagehideFlushPolicy`
  (sidecars) — the 8.2 live wiring.
- **Recovery moved from localStorage to the DOCUMENT (7.3/8.3)**: docCodec's new optional
  agent-cell `activeRunId` (rust-agent, lead-approved) is the binding source;
  `recoverRunsOnOpen` (controllers/runRecovery.ts) reconciles bindings with
  `channel.listRuns()`: alive/exited → `NotebookController.attachExistingRun` (NEW: seeds the
  sidecar sink with the persisted file, replays seed bytes through the adapter into the model,
  reconnecting badge, attaches at exactly the seed byte length, async flush-first
  getPersistedLength offset by the seed); gone → `interrupted` keeping sessionId.
- **Model**: `hydrate()` (lead-approved models/ edit) restores cells/order/ids/config with
  terminal-run stubs so `finalizedFromRunId` provenance and @-ref resolution survive reload;
  id counter advances past restored ids.
- **Mapping** (controllers/notebookDocMapping.ts): snapshot → doc (config empty-strings
  omitted; refs/sessionId/handEdited/finalizedFromRunId/activeRunId only-when-present;
  activeRunId only for streaming runs — clear-on-terminal-save) and doc → hydration
  (output-group attribution of finalized cells to the nearest preceding agent cell —
  documented MVP heuristic; header trees are NOT re-derived from finalized markdown, so the
  outline covers current-session runs until a later re-derivation — documented limitation).
- **mkdir workaround DROPPED**: rust-agent's `upload?mkdir=1` landed mid-task; first writes of
  `notebook.md` and `runs/<runId>.ndjson` now create parents server-side (the 8.1 acceptance
  ran with `cleanWorkspaceDocs()` removing notebook.md + all sidecars beforehand; only the
  pre-existing `runs/` dir from earlier runs remained — the fresh-file creation itself rode
  mkdir=1).
- Console-error watcher in the acceptance scripts now filters (and documents) the EXPECTED
  404 from the files-API existence probe on a fresh workspace (open() GETs a missing
  notebook.md; 404 is the protocol's "absent" answer), recording URLs for all kept entries.

## Environment / reproduce

Server, workspace, engine route, and redacted launch command: see `acceptance-mvp1.md`
(identical). Scripts (node, Playwright 1.60 from packages/app via createRequire, chromium
headless):

```bash
cd packages/xterm-kit
npm run build:harness                              # vite build → dev/dist (served by ttyd -I/-D)
node dev/acceptance-72.mjs                         # 7.2 regression incl. doc auto-save checks
node dev/acceptance-73.mjs                         # 7.3 via doc bindings
node dev/acceptance-persistence.mjs                # 8.1 live round-trip
MODE=start  node dev/acceptance-83-interrupted.mjs # 8.3 phase A (run left streaming)
# <kill + relaunch ttyd — fresh empty run registry>
MODE=verify node dev/acceptance-83-interrupted.mjs # 8.3 phase B
```

## 8.1 — live round-trip + live no-secrets (PASS)

Script: `dev/acceptance-persistence.mjs`, run `run-1a169961310-4` (real engine, 2 tool calls).
Flow: fresh docs → real run to completion → hand edit the finalized output (prepended
"# HAND EDIT 8.1", data-hand-edited observed) → add a text cell ("## persistence marker
cell") + context block → explicit **Save notebook** → node-side doc checks → **fresh page**
(server-side restore only) → restore assertions.

- Save affordance: `saved (sha256:4e82242a4daf7c366db70002f58f6482838dc628576528597284a8d06fc3c018)`
  (etag tracked for optimistic writes).
- Document checks on `/home/xibai/nb-harness-ws/notebook.md`: keyRef present
  (`keyRef: "DEEPSEEK_API_KEY"`), prompt present, hand edit present, finalized footer
  (`run: completed`), context block present, marker cell present, `sessionId: "session-…"`
  present, NO `activeRunId` (clear-on-terminal-save), **real credential value absent from the
  doc AND from every sidecar** (checked in memory against `~/.dsh/.credentials.yaml`; value
  never printed).
- Fresh-page restore: prompt `list files, then reply ok`; config inputs engine/model
  (`qwen3.8-max`)/keyRef (`DEEPSEEK_API_KEY`)/context block all restored; hand-edited output
  renders starting "HAND EDIT 8.1"; session chip
  `session-b87089ff-e788-4302-96eb-3bc92427e1c9` restored; cell status `idle` (statuses are
  run state, deliberately not doc state); persistence clean (dirty=false) with the version
  tracked; outline shows its empty state (historic-run header trees are not re-derived from
  finalized markdown — documented MVP limitation of the mapping).
- Console errors (both pages, favicon + expected files-API 404 probes excluded): **0**.

## 8.3 — live interrupted recovery across a REAL server restart (PASS)

Scripts: `dev/acceptance-83-interrupted.mjs` phases A/B with a ttyd kill+relaunch between.

- Phase A: run `run-1a169969cc1-5` started, left STREAMING server-side; doc on disk carried
  `activeRunId: "run-1a169969cc1-5"`; engine session `session-d50bba9f-c791-48e6-8c65-ca53271697d0`
  written back to the cell (and thus to the doc).
- Restart: `GET /api/agent/runs` → `{"runs":[]}` (registry empty; the engine child died with
  the server, per design Non-Goals).
- Phase B (fresh page): doc binding found → `recoverRunsOnOpen` → outcome
  **`interrupted`**; badge `data-status="interrupted"` rendered; session chip KEPT
  (`session-d50bba9f-…`). Click Run on the interrupted cell → new run
  `run-1a16997b0a8-0` whose engine `session` event reported the **SAME sessionId**
  (`session-d50bba9f-…`) — the `--session-id` resume path proven end to end — and the re-run
  completed. Console errors: **0**.

## 7.3 re-validation on doc bindings (PASS)

Script: `dev/acceptance-73.mjs` (unchanged headline assertions, binding source now the doc).
Run `run-1a1699517e7-3`: reloaded mid-run at persisted 217 bytes; doc carried the
`activeRunId`; recovery outcome `attaching` with `sinceBytes: 217` (== persisted FILE length);
reconnecting observed; completed after catch-up; sidecar == server log BYTE-IDENTICAL
(1820 == 1820, sha256 both `0e5b3ccae98316d0634df4bd4d1a302f290187c29eaaf22652eb8f513aa376af`);
217 + 1603 post-reload appended == 1820; exactly 1 finalized cell, 1 h1, rendered tool blocks
1 == model toolBlocks 1 == sidecar tool_call lines 1; doc binding auto-cleared after
finalization (`activeRunId` gone, `run: completed` present). Console errors: **0**.

## 7.2 regression on the refactored harness (PASS)

Script: `dev/acceptance-72.mjs`, run `run-1a169949dc6-2`: completed; sidecar == log
byte-identical (2656 == 2656); clean 18-line NDJSON, 2 tool_call lines == model toolBlocks;
NEW doc assertions: auto-saved notebook.md contains the finalized output (`run: completed`)
and no `activeRunId`. Console errors: **0**.

## Unit coverage (package suite)

- `tests/controllers/notebook-persistence.test.ts` (10): mapping round-trip fidelity (order,
  ids, prompts, sessionIds, refs, handEdited, finalizedFromRunId, config incl. empty-omit),
  hydrated run stubs keep @-ref resolution working, activeRunId lifecycle (streaming only,
  cleared on terminal), declared-fields-only (no smuggling surface), open-missing no-op,
  save/version tracking/no-op skip, 409 → LWW + conflict hook, auto-save debounce with
  streaming-frame write-skipping, maxWait bound under continuous change, flushAutoSave
  (pagehide path).
- `tests/controllers/run-recovery.test.ts` (9): gone → interrupted + sessionId kept + re-run
  request carries it; listRuns failure never marks interrupted; stale binding → cell-missing;
  exited-while-away → seed replay + attach at persisted offset + exit frame → finalized with
  no duplication; alive → reconnecting → attached → running → done; getPersistedLength =
  seed + persisted (flush-first); full-log seed finalizes without live bytes; doc-recorded
  bindings flow through persistence.open(); invalid document surfaces the typed codec state
  (`missing_frontmatter`) without touching the model.

## Evidence locations (kept)

- Workspace doc + sidecars: `/home/xibai/nb-harness-ws/notebook.md`,
  `/home/xibai/nb-harness-ws/runs/*.ndjson` (state after the 8.3 phase-B re-run).
- Server logs: `/home/xibai/nb-harness-logs/*.log` (11 runs total across all acceptances).
- Scripts + harness: `packages/xterm-kit/dev/` (acceptance-lib/72/73/persistence/83,
  main.tsx, index.html, vite.config.ts, harness.css).

## Cleanup

- ttyd server on :7999 killed after the acceptance runs; evidence dirs retained.
- No secrets in any recorded artifact; the credential value exists only in the server process
  env and the acceptance script's memory during the absence check.
