# Proposal

## Why

A completed agent run currently leaves no persistent trace of its raw-event file: `notebook.md` records only the *live* run binding (`activeRunId`), and the cell's run history (`runIds`) is in-memory only. After reload, past runs' `runs/<runId>.ndjson` sidecars exist on disk but are unreachable from the document — there is no way to list a cell's past runs, re-render one, or clean one up. The notebook document must become the single persistent index of run files, and the Chat Cell must turn that index into a browsable, replayable, deletable run history.

## What Changes

- **Persisted run history in notebook.md**: when a run reaches a terminal state (done / failed / cancelled — and when recovery marks a stranded run interrupted), the run's sidecar path is appended to that agent cell's `runs` list in the document frontmatter. The document is the ONLY persistent index of run files; entries are explicit doc-relative paths (no glob expansion). Invariant: every sidecar file on disk is reachable from the document.
- **NDJSON replay rendering**: a stored run file loads through the same `adapter.normalize()` → output-tree pipeline as a live stream, producing a visually identical rendering; events apply in frame-coalesced chunks so the replay reads like a running stream (with skip-to-end).
- **Multi-run Chat Cell with lazy loading**: each agent (chat) cell lists its runs from the document index; run *content* is fetched from the server file API only when the user opens a run — never all runs up front. Loaded runs are cached in the model for the session.
- **Run deletion**: the user can delete a non-active run from the cell UI; the client removes the entry from the document and deletes the `*.ndjson` file through the file API. The materialized finalized markdown cell is always preserved (markdown-primary design D7 is unchanged).
- **Backend**: route-additive file-deletion endpoint in the workspace file service (files only, same auth / same-origin / root-containment discipline as the existing endpoints).

No breaking changes: the document gains an optional per-cell field (decode stays forward/backward compatible), and the server change adds one route.

## Capabilities

### New Capabilities

(none — the behavior belongs to existing capability boundaries)

### Modified Capabilities

- `agent-notebook`: adds requirements for the persisted per-cell run-history index, multi-run display with lazy loading in the chat cell, NDJSON replay rendering, and run deletion UX. (The capability's main spec is still in flight in `add-agent-notebook-mvp` — fully implemented, pre-archive; this change's delta stacks on that capability path and MUST archive after it.)
- `workspace-file-api`: adds a file-deletion requirement (new `DELETE` endpoint) so clients can remove workspace files under the same containment and auth rules.

## Impact

- **`packages/xterm-kit`** (frontend):
  - `persist/docCodec.ts` — per-cell `runs` entries (path + optional `endedAt`/`outcome` summary) encode/decode under the single-line-JSON frontmatter rule.
  - `controllers/notebookDocMapping.ts`, `models/NotebookModel.ts` — run-history state: doc ↔ model mapping, per-cell run index, lazily-loaded run cache.
  - `controllers/NotebookController.ts` — terminal-state hook that records the sidecar path; replay entry point that feeds stored bytes through the adapter pipeline.
  - `persist/fileStorage.ts` — `deleteFile(path)` port method + HTTP binding; directory listing/metadata use of the existing tree endpoint as needed.
  - `views/AgentCell.tsx` (+ a run-history subcomponent) — run list, lazy open/replay, delete affordance.
  - `controllers/runRecovery.ts` — record the stranded run's path when marking a cell interrupted.
- **`src/file_service/`** (backend, Rust): new `DELETE` route + handler (files only), containment/symlink rejection, structured errors; registered behind the existing shared auth middleware in `src/lib.rs`.
- **Dev harness / app surface**: wire `deleteFile` and the run-history UI into the existing notebook composition (the `NotebookPersistence` recipe in `dev/main.tsx` is the reference consumer).
- **Docs**: `PRODUCT.md`/kit docs touched only if they describe persistence layout (`runs/` stays the directory — no move to `outputs/`).
