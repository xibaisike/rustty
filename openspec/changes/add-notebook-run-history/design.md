# Design

## Context

Motivation: see proposal.md — Why. This design builds entirely on `add-agent-notebook-mvp` (fully implemented, pre-archive): the dual-representation storage (design D7 there: `notebook.md` markdown-primary + `runs/<runId>.ndjson` raw-byte sidecars), the D5 raw-byte/`since_bytes` discipline, and the model's frame-coalesced streaming pipeline.

Verified constraints that shape this design:

- **Codec compat is structural**: per-cell frontmatter parsing picks known fields and ignores the rest (`docCodec.ts` cell-record normalization), so a new per-cell `runs` key is forward-compatible — old readers ignore it, new readers tolerate its absence. The codec's strictness precedent (`activeRunId` on a markdown cell → typed `cell_mismatch` rejection) is the model for validating new fields.
- **The file API text limit is 2 MiB by default** (`config.rs` `file_text_limit`). Long runs produce larger sidecars (the 5 MB terminal-history precedent), so whole-file `readText` alone cannot load every run file. The existing download endpoint already supports single byte ranges.
- **Replay equivalence is already proven machinery**: `MockReplayAdapter` feeds recorded fixture bytes through the real `DshHeadlessAdapter.normalize()` and asserts identical-bytes → identical-events. The replay feature productizes that path without a fake channel.
- **Server discipline**: all file routes sit behind one shared auth middleware with same-origin checks for mutations, root containment, symlink rejection, and structured JSON errors (`workspace-file-api` spec). A delete route must inherit all of it.
- **Conflict policy is settled**: `NotebookPersistence` already does optimistic-etag saves with unconditional last-writer-wins republish on 409 — history-index edits ride that policy unchanged.

## Goals / Non-Goals

**Goals:**

- The document is the only persistent run-file index: one ordered, doc-relative entry per run, appended at every terminal state.
- Replay fidelity: rendering a stored run file is byte-equivalent to having watched it live (same adapter, same output tree, same finalized footer).
- Lazy everything: the run list costs zero file requests; content loads on demand, caches per session, and pages around the 2 MiB text limit.
- Deletion is safe and truthful: file-first ordering, active runs protected, failures leave the index unchanged.

**Non-Goals:**

- No glob/pattern entries in the document (explicit paths only — user decision).
- No directory move (`runs/` stays; user decision).
- No deletion of materialized markdown output cells (user decision; design D7's hand-edit protection untouched).
- No server-side NDJSON parsing, search, or run registry — the server stays JSON-oblivious; the client owns protocol translation (MVP design D4 lineage).
- No recursive/directory deletion, no bulk delete UI.
- No cross-notebook run discovery, no run sharing between notebooks.
- No replay of a *live* run through the file path — live runs already have the `attachRun` recovery path (`runRecovery.ts`), which stays the only live-binding mechanism.

## Decisions

### D1. Document schema: per-cell `runs` entries with an inline summary

Each agent cell's frontmatter record gains an optional `runs` key: a single-line JSON flow array (the codec's existing scalar rule) of entries

```yaml
cells:
  - id: "cell-1"
    kind: "agent"
    sessionId: "session-abc"
    runs: [{"path":"runs/run-1931….ndjson","endedAt":"2026-10-26T07:12:03Z","outcome":"done"}]
```

- `path` is **document-relative POSIX**, constrained to the notebook's `runs/` directory. Doc-relative keeps notebooks relocatable (rename the folder and every entry still resolves); constraining to `runs/` keeps hand-edited documents inside the deletion blast radius the UI implies. Decode validates every entry — absolute paths, `..`, or escapes from the runs directory fail with a typed error naming the entry (the `cell_mismatch` strictness precedent), so a mangled index cannot steer file deletion at arbitrary paths.    
- `endedAt` + `outcome` (`done`/`failed`/`cancelled`/`interrupted`) are the list-UI summary: they make "history lists without fetching files" possible with zero server round-trips. The decoder also accepts a **bare string** entry as `{path}` (summary omitted) so hand-authored docs stay writable.
- Entries are **appended by the model's terminal transitions** (`markRunEndedFromExit`, `markRunCancelled`, `markRunFailed`) and by recovery when it marks a stranded run `interrupted`. The append forces an immediate save — the same "new run forces a save" policy, so the index reaches disk before the user can reload away from it.
- **Invariant: every sidecar file on disk is reachable from the document.** Recording at terminal states (not run start) satisfies the user requirement ("each run end") and keeps the index free of never-flushed runs; the interrupted-on-recovery case closes the crash gap, since that sidecar does exist on disk.

Alternatives considered: a notebook-level `outputs` array (rejected — runs could not be attributed to cells without parsing files, breaking the per-cell history UX; user confirmed per-cell); storing bare run ids (rejected — the requirement names paths, and literal paths survive future placement changes); glob entries (rejected — explicit paths only).

### D2. Lazy loading: text read for small files, range paging past the limit

- The history list renders purely from document entries (D1 summaries) — no file requests.
- Opening a run resolves its doc-relative path and issues `readText`. On the server's structured too-large error (file > `file_text_limit`, default 2 MiB), the loader falls back to **paged `download` byte-range GETs** (1 MiB chunks) feeding the replay incrementally — which is also exactly what the progressive-replay requirement wants for large files.
- Loaded bytes cache in the model keyed by resolved path; re-opening a run in the same session never refetches. Cache eviction is whole-entry only (delete, or document close).
- Missing file → the entry shows "unavailable" (the lazy loader maps `not_found` to an entry state, not an error dialog); the rest of the history is unaffected.

Alternative considered: a new server endpoint that lists/parses run files (rejected — server stays JSON-oblivious; everything needed already exists between `text` and ranged `download`).

### D3. Replay: same pipeline, fed from bytes, frame-chunked, namespaced ids

- Replay instantiates the cell's engine adapter and feeds it the stored bytes in slices, calling the model's existing `applyEvents` — the frame coalescing that batches live chunks batches replay slices, so the view animates like a running stream with zero new rendering code. **Skip-to-end** feeds all remaining bytes in one `applyEvents` call (one frame, final tree + footer).
- Replay runs live in the same `runs` map under a **`replay:<path>` id namespace**, so they reuse `RunOutputBlock`/header-tree rendering verbatim and can never collide with server-issued run ids. Replay states carry no sidecar, no channel, and no persistence writes — the bytes are already on disk; nothing is re-persisted.
- The equivalence property is pinned by reusing the `MockReplayAdapter` test discipline: identical bytes → identical events → identical finalized markdown (fixture test compares replay output against the live-capture golden).
- Unparseable lines ride the adapter's existing raw-fallback guard (engine-drift risk mitigation from the MVP), so a corrupt tail cannot abort a replay.

Alternative considered: replaying through a mock *channel* (rejected — replay has no transport; a fake channel would reintroduce attach/kill semantics that do not exist for files).

### D4. Deletion: `DELETE /api/files/text?path=` + `FileStorage.deleteFile`

- **Server**: the existing `text` route gains a `DELETE` sibling — same auth middleware, same-origin mutation check, root containment and symlink rejection inherited from the service's path resolution. Files only: directories get the structured path-type error; missing files get `not_found`; no recursive deletion. Route-additive, mirroring how `mkdir=1` extended `upload`.
- **Client port**: `FileStorage` gains `deleteFile(path)`; the HTTP binding maps 404 → `FileStorageError("not_found", …)`; `InMemoryFileStorage` implements it for tests/stories.
- **Ordering: file first, then index.** The UI flow is: confirm → `deleteFile` → on success remove the model entry (autosave republishes the document via the existing LWW policy) and evict the session cache. If the file delete fails, nothing has changed and the error surfaces. If the file delete succeeds but the document save loses a race, the surviving entry degrades to "unavailable" (D2) — the inverse order (index first) could instead orphan a file on disk, which violates the D1 invariant, so file-first is the only acceptable order.
- **Active-run protection is structural**: the history list omits the delete affordance for the cell's active/attached run, and the controller's `deleteRun` rejects active run ids defensively. Deletion never touches the materialized markdown cell (`finalizedFromRunId` keeps pointing at a now-unlisted run; the text is the durable artifact, per D7).

### D5. Model shape: history is document state, replay is view state

- `AgentCellState` keeps `runIds` as the live-session chronology; the document's `runs` list hydrates into it as **stub run entries** (phase from `outcome`, no blocks) so existing logic (`resolveRefOutput`'s latest-finalized scan, run-count displays) works uniformly over live and historical runs. Hydrated stubs that are also listed in `runs` get their summary attached for the list UI.
- Loaded replay content lives under the `replay:` ids (D3); selecting a history entry either reveals its stub's finalized summary or opens the full replay — both read from the same model slice, so the view stays a pure function of state.
- Deletion removes the stub from `runIds`, drops the `replay:` cache entry, and the document mapping drops the entry — one model mutation, one autosave.

## Risks / Trade-offs

- [Document line growth: one JSON flow array per cell grows one entry per run] → bounded and linear (a 500-run cell is a few KB on one line); summaries stay three fields; compaction (pruning entries whose files are gone) is a future doc edit, not a format change.
- [Large run files exceed the 2 MiB text limit] → D2's range-paging fallback via the existing download endpoint; the chunk size (1 MiB) is a client constant, tunable without server change.
- [Delete vs autosave race on multi-tab] → the settled LWW republish policy absorbs it; worst case is a stale entry that renders "unavailable" (D2), never a crash or an orphaned file (D4 ordering).
- [Replay memory on very large files] → replay applies events through the same per-frame pipeline, but the raw bytes do accumulate in memory; mitigated by range-paged loading and whole-entry eviction; a streaming discarding mode is a documented follow-up, not this change.
- [Hand-edited `runs` entries with wrong paths could point deletion at unintended files] → decode-time validation (D1) restricts entries to the notebook's `runs/` directory; deletion can never escape it.
- [Bare-string entries lose the summary UX] → accepted for hand-authorability; the list shows the path and an "open to inspect" affordance when `endedAt`/`outcome` are absent.
- [Archive ordering] → this change's delta stacks on `agent-notebook`, whose main spec is created by archiving `add-agent-notebook-mvp`; this change MUST archive after it (noted in proposal Impact).

## Migration Plan

Fully additive, no data migration:

1. Server: add the `DELETE` route behind the existing middleware stack — invisible until called; rollback is removing the route.
2. Codec: the `runs` key is optional both directions — old documents open with empty histories; older readers ignore the key on new documents (verified structural tolerance).
3. Client: port method, model stubs, replay loader, history UI land behind the existing notebook composition; the dev harness (`dev/main.tsx` recipe) is the reference wiring, then the app surface.
4. Existing `runs/<runId>.ndjson` files written before this change are simply unindexed; they can be ignored or hand-added to a document — no bulk backfill is attempted (explicit paths only).

## Open Questions

- History-list presentation (inline chips vs dropdown vs expandable panel) — decided in the view task behind a `RunHistory` component seam; the spec constrains behavior (list / lazy open / delete), not layout.
- Auto-scroll behavior during replay (follow tail vs. stay put) — view-level detail, pinned by storybook rather than spec.
