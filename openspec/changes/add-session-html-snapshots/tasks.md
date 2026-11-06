# Tasks

## 1. Server: HTML renderer from the canonical grid

- [x] 1.1 Create `src/snapshot/mod.rs` (+ `html.rs`) that renders a `ScreenSnapshot` (rows of `HistoryCell`, `TerminalColor` Named/Indexed/Rgb, bold/dim/italic/underline/inverse) into a self-contained HTML string: inline CSS, styled-run spans, escaped cell text, `<meta name="ttyx-snapshot:type" content="full|deep">`, title/session header. Verify with unit tests: colors map to CSS (16-color palette + xterm-256 + rgb), style attrs become classes/inline styles, `<`/`&` in cell text is escaped, meta tag present.
- [x] 1.2 Add a `TermState`/`Session`-level helper to obtain the grid clone for capture (reuse `screen_snapshot()`) — capture under `SessionManager::with`, build HTML outside the lock. Verify with a unit test that a session fed sample ANSI produces HTML containing the expected text and that `active_screen: Alternate` frames export the alt buffer content, not the normal screen.

## 2. Server: persistence, config flag, and management core

- [x] 2.1 Add `--snapshot-dir` to `Config` (clap) defaulting to `$XDG_DATA_HOME/ttyx/snapshots` or `~/.local/share/ttyx/snapshots`, expose it on `AppState`, and register the module in `lib.rs`. Verify `ttyd --help` shows the flag and default resolution works (unit test or manual run).
- [x] 2.2 Implement `src/snapshot/store.rs`: per-session dir `<dir>/<session>/`, create (timestamp default name `YYYYMMDD-HHMMSS` with `-2`/`-3` collision suffixes), list (name/type-from-meta-head/size-kb/mtime), read, rename (validated `[A-Za-z0-9][A-Za-z0-9._-]{0,63}`, unique, atomic `fs::rename`), delete. Verify with `tempdir`-based unit tests covering collision suffixing, validation rejections (empty, `/`, `..`, leading dot, dup), list metadata, and restart-style reread from disk.

## 3. Server: HTTP API

- [x] 3.1 Implement handlers in `api.rs` + routes in `build_app` (auth-layered like existing routes) for `POST /api/sessions/:name/snapshots` (query `deep`, optional `name`), `GET .../snapshots`, `GET .../snapshots/:snap` (inline vs `?download=1` attachment), `PATCH .../snapshots/:snap`, `DELETE .../snapshots/:snap`, including 404 unknown session/snapshot, 409 deep-not-eligible, 422 invalid/duplicate name, 503 capture-in-progress. Verify with `oneshot` route tests in `lib.rs`/api tests: full-create→list→open→download→rename→delete round trip, error codes, auth required.
- [x] 3.2 Include `{deep: {eligible, app}}` in the list response using `pty_master.process_group_leader()` + `/proc/<pid>/comm` basename matched against the `more`/`man`/`htop` allowlist constant. Verify with a unit test around a spawned pty running an allowlisted vs non-allowlisted command (or by factoring detection for test injection).

## 4. Server: deep capture engine

- [x] 4.1 Implement `src/snapshot/deep.rs`: per-session capture lock; scroll loop sending SPACE (`more`/`man`) or `PgDn` (`htop`) via `PtyHandle::write`; quiescence settle (~75 ms polls, two equal frame hashes, 1 s per-page cap); stall end-detection; overlap stitching of successive grid captures; `DeepCaptureGuard` restore (`man`→`g`, `htop`→`PgUp`×N, `more`→no-op) on drop; caps 512 pages / 30 s; gated on `config.writable`. Verify with unit tests around fake grid streams for stitching/stall logic, plus an integration test spawning a real pty with long content in `more`/`man` (skip-if-missing binary) asserting multi-screen content, type `deep`, and that the pager is not left at content end.
- [x] 4.2 Wire `?deep=1` in the create handler to the engine, returning 409 when ineligible and 503 while a capture is in progress on that session. Verify integration test: deep rejected for a plain shell session (409), accepted and multi-screen for an allowlisted pager.

## 5. Frontend: API client, icons, and Snapshots section

- [x] 5.1 Add `packages/app/src/utils/snapshotApi.ts` (validators, typed error, abort signal, `apiUrl`): `fetchSnapshots`, `createSnapshot(name?, deep)`, `renameSnapshot`, `deleteSnapshot`, `snapshotOpenUrl`, `snapshotDownloadUrl`; types `SnapshotEntry {name,type:'full'|'deep',size,createdAt}` and `SnapshotListResponse {snapshots, deep:{eligible,app}}`. Verify with vitest unit tests mirroring `processApi` test patterns.
- [x] 5.2 Add lucide wrappers to `icons.tsx` (`Camera`, `Download`, `Pencil`, `Trash2`, `ExternalLink`, `Plus`) and verify existing icon-convention expectations (grep/type-check) hold.
- [x] 5.3 Implement `SnapshotsSection.tsx` (container + exported pure view): state ladder (`no-session`, `loading`, `.info-stale` retention on failure, `empty`, list); rows with name, `full|deep` badge, size kb; actions download (`<a download>`), open (`target="_blank" rel="noreferrer"`), two-tap delete, inline rename row; header create button + deep button disabled with reason when ineligible; 3 s polling hook; immediate refresh after mutations. Verify with vitest + Testing Library tests in `src/components/info/__tests__/SnapshotsSection.test.tsx` covering all states, actions, and eligibility gating.
- [x] 5.4 Register via `registerSnapshotsSection()` (`registerInfoSection({ id: "snapshots", title: "Snapshots", order: 10 })`) called in `components/session/index.tsx` next to `registerProcessPortSections()`; extend `info.scss` with BEM classes using existing CSS vars. Verify the section renders in the app (`npm run dev`/e2e) below the Session section and theming switches cleanly light/dark.

## 6. End-to-end verification

- [x] 6.1 Run full Rust suite (`cargo test`) and frontend suites (`vitest`, `tsc`, relevant playwright e2e) — all green.
- [x] 6.2 Manual smoke via `bin/ttyx serve`: create a full snapshot from a shell session (normal screen) and one in an alt-screen app (`htop` without deep), confirming alt-awareness visually in the exported HTML; run `man ls` (or `more` a long file) and a UI deep capture, confirming multi-page HTML, `deep` badge, restored pager view, and that restart of the server still lists prior snapshots.

## Workflow follow-up

- Archive the change after the project's review requirements are satisfied.
- Verify the archived result.
