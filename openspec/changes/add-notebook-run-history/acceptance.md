# Acceptance — add-notebook-run-history (task 7.2)

Date: 2026-10-26. Environment: harness vite dev server `http://127.0.0.1:7999` (proxying the real ttyd on :7681, `--file-root /home/xibai --writable`, `dsh-headless` engine with the real credential resolved server-side), Chromium via Playwright.

## Executed commands

```bash
# Server slice (Rust)
cargo test file_service        # 30 passed / 0 failed (7 new tests)
cargo test                     # whole crate: 251 passed / 0 failed
cargo build                    # pass, zero new warnings

# Client slice (packages/xterm-kit)
npm run typecheck              # clean
npx vitest run                 # 34 files, 300 tests, all green
npm run build-storybook        # build success (RunHistory story compiles)

# Live end-to-end
node dev/acceptance-run-history.mjs   # ACCEPTANCE_PASS, zero console errors
```

## Live acceptance evidence (ACCEPTANCE_RESULT)

Run `run-1a177846504-6` ("list files, then reply ok", real engine):

| Check | Observed |
|---|---|
| terminal-state index append + force-save | doc contains `"path":"runs/run-1a177846504-6.ndjson"`, `"outcome":"done"` right after completion (`docEntryRecorded: true`) |
| reload restores history from the document | `history(cellId)` → `[{runId, phase:"completed", endedAt:"2026-10-26T09:22:17.735Z"}]` |
| lazy loading, no prefetch | zero `replay:` runs before the user opens one (`lazyNoPrefetch: true`) |
| >2 MiB replay via paged ranges | file padded to 2 101 251 B (> 2 MiB text limit) → text probe answered 413 → paged `download` ranges → replay settled `completed`, 43 720 events, footer `run: completed` rendered in the cell (`replayFooter: true`) |
| delete via the cell UI (confirm flow) | sidecar file gone; doc index entry removed; history empty afterwards |
| finalized markdown cell preserved | exactly one `data-mode="finalized"` section remains after deletion |
| console/page errors | none (the 404/413 file-API probes are the protocol's designed "absent"/fallback signals) |

## Scenario → evidence map

**agent-notebook delta**

- Run end appends the path → unit (`tests/models/run-history.test.ts`) + live (`docEntryRecorded`)
- Round-trip restores history → unit (codec/mapping round-trips) + live (`historyAfterReload`)
- Older documents open cleanly → unit (codec "byte-identical when absent", legacy attribution test)
- Stranded run is recorded → unit (`tests/controllers/run-recovery.test.ts`: interrupted binding lands in history, idempotent)
- Unsafe entry is rejected → unit (`tests/persist/docCodec.test.ts` `bad_run_entry` matrix)
- History lists without fetching → RTL (`tests/views/run-history.test.tsx`: zero reads) + live (`lazyNoPrefetch`)
- Opening loads lazily and caches → RTL + controller cache test (one fetch across reopens)
- Missing file degrades gracefully → RTL (unavailable badge, rest of history usable)
- Replay matches the live rendering → golden unit test (byte-identical finalized markdown vs the live path)
- Replay is progressive → controller pacing test (manual clock) + live 2 MiB replay
- Skip to the final state → controller test + RTL + storybook play
- Corrupt lines fall back without aborting → unit (raw-fallback block, replay completes)
- Deletion removes file and index entry → controller unit (file-first ordering) + RTL (confirm flow) + live
- Finalized output is preserved → controller unit + live (`finalizedCellPreserved`)
- Active run is protected → controller unit (rejection) + RTL (active run absent from the list)
- Delete failure keeps the index truthful → controller unit (failing port leaves entry intact)

**workspace-file-api delta** (cargo tests, `src/file_service/`)

- File is deleted → `delete_file_removes_existing_file_then_read_is_not_found` + route test
- Directory deletion is rejected → `delete_file_rejects_directories_with_path_type_error` (400 `path_not_file`)
- Traversal is rejected → `delete_file_rejects_traversal_and_encoded_traversal` (`../`, `%2e%2e`, absolute)
- Symbolic link traversal is rejected → `delete_file_rejects_symlinks_without_following_them`
- Cross-origin deletion is rejected → `delete_route_rejects_cross_origin_mutations` (403)
- Missing file returns structured error → route test (404 `{"error":"not_found",...}`)

## Notes / decisions recorded during apply

- **Replay settle phase**: real `dsh headless` runs do NOT always emit a byte-level terminal event (the live run completes through the process-exit path). Replay of such a file settles at the history entry's RECORDED outcome (`model.endReplay(replayId, recordedPhase)`), defaulting to `interrupted` when nothing records it. Unit-pinned in `tests/controllers/run-replay.test.ts`.
- **Pre-existing failure fixed**: `tests/views/notebook-view.test.tsx` "ConfigBar" test predated the AppHeader/SettingsDialog redesign (uncommitted earlier session) and never opened the modal; updated to drive the settings dialog. Unrelated to this change's code paths.
- The live acceptance required restarting the workspace ttyd (the running process was a deleted stale binary without the DELETE route) and the harness vite server (20-hour-old module graph). Both were restarted with identical flags; ttyd was started with the engine credential injected from `~/.dsh/.credentials.yaml` into its environment (value never printed or persisted).
