# Tasks

## 1. Server File Deletion (workspace-file-api delta)

- [x] 1.1 Add `FileService::delete_file` in `src/file_service/service.rs`: resolve the relative path under the configured root reusing the existing containment/symlink discipline, delete a REGULAR file only, and map failures to the service's structured errors (not_found, path-type for directories, traversal/symlink rejection); verify cargo unit tests cover delete-then-read-returns-not-found, directory rejection, traversal rejection, and symlink rejection.
- [x] 1.2 Add `delete_handler` in `src/file_service/http.rs` and register `DELETE {base}/api/files/text` in `src/lib.rs` behind the existing shared auth middleware stack (same-origin mutation check included); verify cargo route tests cover authenticated delete, 401 without credentials, cross-origin rejection, and the structured 404 body.

## 2. Codec: Per-Cell Run History Entries

- [x] 2.1 Extend `persist/docCodec.ts`: `NotebookCellDoc` gains optional `runs` entries (`{path, endedAt?, outcome?}` objects; bare strings accepted on decode as `{path}`), encoded as a single-line JSON flow array under the codec's existing scalar rule; verify round-trip unit tests assert encode→decode identity for object and bare-string entries, and that old readers' tolerance holds (unknown-key decode of a fixture document containing `runs`).
- [x] 2.2 Add decode-time entry validation per design D1: every entry path must be document-relative POSIX inside the notebook's `runs/` directory — absolute paths, `..` components, and escapes fail with a typed `NotebookCodecError` naming the offending entry; verify unit tests pin each rejection class plus the `cell_mismatch`-symmetric rejection of `runs` on non-agent cells.

## 3. Model & Mapping: History State

- [x] 3.1 Extend `controllers/notebookDocMapping.ts` + `models/NotebookModel.ts`: hydrate document `runs` entries into per-cell stub run entries (phase from `outcome`, no blocks, summary attached) ordered before live-session `runIds`; verify a mapping unit test asserts hydration order, summary attachment, and that `resolveRefOutput`'s latest-finalized scan still resolves over hydrated stubs.
- [x] 3.2 Record at terminal states (design D1 invariant): the model's `markRunEndedFromExit` / `markRunCancelled` / `markRunFailed` transitions append the run's doc-relative sidecar path with `endedAt` + `outcome`, and force an immediate save through the existing new-run save policy; verify a model test asserts the entry appears with the correct outcome per transition and that the encoded document contains it.
- [x] 3.3 Extend `controllers/runRecovery.ts`: when a binding reconciles to `interrupted`, append that run's sidecar path with outcome `interrupted`; verify a recovery test asserts the stranded run's path lands in the cell's history (closing the every-sidecar-reachable invariant).

## 4. Replay Pipeline

- [x] 4.1 Implement the run-file loader (`persist/` or `controllers/`): resolve a doc-relative history path, `readText` for files within the text limit, and fall back to paged `download` byte-range GETs (1 MiB chunks) on the server's structured too-large error; verify unit tests over an injected FileStorage/download port cover the small-file path, the paged fallback, and `not_found` mapping to an entry-unavailable state.
- [x] 4.2 Implement replay in the controller/model: feed stored bytes through the cell's engine adapter `normalize()` into `applyEvents` under a `replay:<path>` id namespace (no sidecar, no channel, no persistence writes), sliced across frames for progressive rendering, with skip-to-end applying all remaining bytes in one call; verify a fixture-golden test asserts replayed finalized markdown equals the live-capture rendering byte-for-byte, and a test with a corrupt trailing line asserts raw-fallback rendering without aborting.
- [x] 4.3 Session cache: cache loaded run bytes by resolved path; re-opening a run reuses the cache; deletion or document close evicts; verify a test asserts one fetch across repeated opens.

## 5. Run Deletion Client Flow

- [x] 5.1 Extend the `FileStorage` port with `deleteFile(path)` and implement it in `createHttpFileStorage` (DELETE on the text URL; 404 → `FileStorageError("not_found")`) and `InMemoryFileStorage`; verify unit tests cover success, not-found mapping, and auth header carriage.
- [x] 5.2 Implement `NotebookController.deleteRun(cellId, runId)`: reject active/attached run ids defensively, delete the FILE first, then remove the model stub + doc entry and evict the replay cache (design D4 ordering); verify controller tests assert file-first ordering with a failing delete leaving the index untouched, and that the finalized markdown cell (`finalizedFromRunId`) survives deletion unchanged.

## 6. Run History Views

- [x] 6.1 Implement the `RunHistory` component in `views/` (seam per design Open Question): per-cell list rendered from document summaries only (zero file requests), unavailable state for missing files, per-entry open and delete-with-confirm affordances, delete hidden for the active run; verify RTL tests assert no fetch on list render, lazy fetch on open, delete confirm flow, and active-run protection.
- [x] 6.2 Integrate replay into `AgentCell`: opening a history entry renders the replay through the existing `MarkdownCell`/run-blocks views with a skip-to-end control; verify a storybook story replays a committed fixture (progressive frames + skip-to-end) without console errors.

## 7. Integration & Acceptance

- [x] 7.1 Wire the harness/app composition (`dev/main.tsx` recipe): `deleteFile` binding, recovery append, history UI; verify `npm run typecheck` and the full xterm-kit test suite pass, and the dev harness end-to-end flow works: run a cell to completion → history entry appears in a reopened notebook → open replays it → delete removes file and entry.
- [x] 7.2 Record the acceptance run (commands + observed results, including a >2 MiB run file exercising the range-paging fallback and a mid-list delete) in the change directory; verify every `agent-notebook` and `workspace-file-api` delta scenario has corresponding executed evidence.
