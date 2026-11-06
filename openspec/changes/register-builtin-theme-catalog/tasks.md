# Tasks

## 1. Catalog sources

- [x] 1.1 Commit `build-in/` as tracked sources: add `build-in/themes/terax-default.ts` terminal palettes copied from `terminalThemes.ts`'s `builtin:default` light/dark `ITheme`s, and delete `build-in/themes/index.test.ts` (unresolvable `@/modules/…` alias, tests a registry that will not exist). Verify `git status` shows the sources tracked and `build-in/themes/index.ts` still imports cleanly under the generator from 2.2.
- [x] 1.2 Repair both icon manifests so they validate: add the missing `webstorm/icons/csscomb.svg` (or drop that definition), repoint the three `readme`/`readme.md`/`readme.txt` → `md` rules at the existing `markdown` glyph, and fix the `d-build`/`d.folder` references (`dub.json`, `dub.sdl`, `.dub`). Verify a recorded one-off script run over both directories reports zero dangling references, zero missing assets, and lists only the known orphans (`webstorm`: `contribution`, `readme`, `webpack.1`, definition `c`; `symbols`: `folder-open`, `folder-orange-code-1..4`, `folder-src`).

## 2. Generation pipeline

- [x] 2.1 Extract the color math and semantic derivation of `packages/ui-kit/scripts/generate-tokens.mjs` into `packages/ui-kit/scripts/lib/theme-derivation.mjs` and re-point the kit script at it. Verify `npm run tokens:generate` in `packages/ui-kit` leaves `src/styles/tokens.generated.css` byte-identical (`git diff --stat` empty).
- [x] 2.2 Add `scripts/generate-theme-catalog.mjs` (root) that bundles `build-in/themes/index.ts` with esbuild, maps each theme's colors onto the derivation input per design D3, composes terminal palettes per D4, converts every `build-in/icon-themes/*/icons.json` per D5 (glyph id = definition key, lower-cased rule keys, absent defaults recorded as `null`, `languageIds`/`rootFolderNames`/`hidesExplorerArrows` dropped and counted), copies only referenced glyph assets with their original extension, and writes `build-in/catalog/{themes.json,icon-themes.json,icons/**}` with sorted keys. Verify running it twice produces a clean `git diff` on the catalog, and that the log names both icon themes with their glyph and dropped-key counts.
- [x] 2.3 Implement validation inside the generator — unique ids, non-empty names, 16 ANSI entries, a token key set equal to the kit's themeable tokens parsed from `tokens.generated.css`, every rule target defined, every referenced glyph present as an asset file, and explicit `variants.light: null` for dark-only themes. Verify unit tests in `scripts/__tests__/` fail naming the offending theme or icon theme when an ANSI entry is removed, a `fileNames` rule points at an undefined glyph, and a referenced asset file is deleted.
- [x] 2.4 Add the `--check` mode plus root `package.json` scripts (`catalog:generate`, `catalog:check`) and a vitest test that regenerates in memory and fails naming the stale artifact when a catalog file is edited by hand. Verify `npm run catalog:check` passes on the committed catalog and fails after touching one theme color.
- [x] 2.5 Commit the generated `build-in/catalog/` and document the flow in `build-in/README.md`: source → generator → artifact, how to add a theme, and how to add an icon theme by dropping in a directory containing `icons.json` + artwork. Verify the documented commands run as written.

## 3. Server catalog module

- [x] 3.1 Add `src/theme_service/{mod.rs,types.rs,catalog.rs,error.rs}` with serde types for both catalogs and `ThemeCatalog::load(dir)` performing the same validation as the generator plus asset-path safety (plain stems only). Verify unit tests cover a valid catalog and rejected duplicate id, malformed color, rule pointing at an undefined glyph, missing asset file, and `..` in a glyph id.
- [x] 3.2 Wire the catalog into the server: `AppState.theme_catalog: Option<Arc<ThemeCatalog>>`, load in `build_app` with a logged warning when absent, and add `Config.themes_dir` + `Config::themes_dir()` resolution chain (design D7). Verify `cargo test` covers resolution order and that a missing catalog still yields a working app state.
- [x] 3.3 Add `src/theme_service/http.rs` handlers and register `GET {base}/api/appearance/themes`, `/api/appearance/icon-themes`, `/api/appearance/icons/:theme/:glyph` behind `auth_middleware`, answering `503 {"code":"theme_catalog_unavailable"}` when unregistered, `404` for unknown theme/glyph, and an image content type matching the asset extension (`image/svg+xml`, `image/png`) with immutable cache headers. Verify route tests in `src/lib.rs` cover success, unavailable, not-found, an SVG and the PNG glyph, and unauthenticated cases at a non-empty `base_path`.
- [x] 3.4 Package the catalog for desktop and e2e: add `bundle.resources` mapping `../build-in/catalog` → `catalog` in `src-tauri/tauri.conf.json`, resolve it through `resource_dir()` in `src-tauri/src/main.rs` (new `themes_dir` field), and confirm `cargo check --manifest-path src-tauri/Cargo.toml` compiles.
- [x] 3.5 Document the new flag, the routes, and the degraded behavior in the server's user-facing docs (the README section that lists `--file-root`/`--snapshot-dir` style flags); verify the documented flags appear in `target/debug/ttyd --help`.

## 4. Client catalog client and resolution

- [x] 4.1 Add `src/utils/themeApi.ts` with typed records and hand-written shape guards for both catalogs, following `fileApi.ts` conventions. Verify `src/utils/__tests__/themeApi.test.ts` accepts a valid payload and rejects a missing variant, a short ANSI table, and a malformed icon theme.
- [x] 4.2 Add `src/models/ThemeCatalogModel.ts` (injected loader, `idle|loading|ready|unavailable` snapshot, `load`/`retry`, `subscribe`) and load it once from `main.tsx`. Verify `src/models/__tests__/ThemeCatalogModel.test.ts` covers success, failure → unavailable, and retry → ready.
- [x] 4.3 Add `src/themeResolution.ts` with variant resolution (missing variant → default theme), token/terminal mapping, file-name resolution order, folder resolution, and asset URL building. Verify unit tests cover exact-name over extension, fallback to theme defaults, expanded folder glyph, dark-only theme in light mode, and the default theme's inherited chrome.

## 5. Applying themes

- [x] 5.1 Rework `src/theme.ts` to `{mode, theme, iconTheme}` backed by the catalog model, keeping `useAppearance`/`useTerminalPalette`/`setMode`/`setTheme`/`setIconTheme` consumer names, and delete `src/terminalThemes.ts` + `src/iconThemes.ts` with their tests. Verify `src/__tests__/theme.test.ts` and `terminalThemeDriver.test.tsx` pass against the new store and `npm run typecheck` in `packages/app` reports no dangling imports.
- [x] 5.2 Add `src/AppearanceTokensDriver.tsx` publishing every token of the resolved variant as root inline custom properties and removing them for the default/inherited theme, inside the kit's transition-suppression window. Verify `src/__tests__/appearanceTokensDriver.test.tsx` asserts properties set for a non-default theme, removed for the default theme, and swapped when the appearance mode flips.
- [x] 5.3 Add `src/components/common/ThemeIconImage.tsx` and route file/folder glyphs through it in `FileExplorerPanel`, `FileSearchPanel`, and `HostTabsRow`, keeping the kit's generic sprite glyphs only for the no-catalog fallback. Verify vitest suites for those three components assert the resolved asset URL per name/extension and per folder expansion state.
- [x] 5.4 Rework persistence to `{v: 2, mode, theme, iconTheme}` with v1 migration through the alias map (design D9). Verify `src/__tests__/appearancePersistence.test.ts` covers v2 round-trip, v1 payload migration, unknown-id tolerance, and an unparseable payload falling back to defaults.

## 6. Settings → Appearance experience

- [x] 6.1 Replace `FamilyCard` with a `ThemeCard` (name, description, chrome swatch row, light/dark terminal previews, missing-variant marker, accessible selected state) and add the name/description filter. Verify `SettingsDialog.test.tsx` covers filtering, clearing the filter, preview colors coming from the theme, and the fallback marker for a dark-only theme.
- [x] 6.2 Switch icon-theme cards to real catalog glyph samples and add the unavailable state with a Retry control bound to the model's retry. Verify `SettingsDialog.test.tsx` covers sample asset URLs, immediate apply on selection, the unavailable message, and recovery after a successful retry.
- [x] 6.3 Update `settings.scss` (and any kit composition) so the new cards, swatch rows, filter field, and degraded state match the existing section layout in both themes. Verify visually via `npm run dev` against a local server and confirm no legacy stylesheet rules for removed classes remain (`grep` for the old `ttyd-settings__family` selectors).

## 7. Integration verification

- [x] 7.1 Update `packages/app/e2e/appearance.spec.ts` to pick a non-default theme and icon theme, assert chrome/terminal/glyph changes, and reload to confirm persistence through the real server. Verify `npm run test:ui -- appearance.spec.ts` passes after `cargo build --bin ttyd`.
- [x] 7.2 Add an e2e (or route-level) check that the app degrades to default appearance and shows the retry affordance when started without a catalog, then recovers after the server is restarted with one. Verify the spec passes against `target/debug/ttyd` with and without `--themes-dir`.
- [x] 7.3 Run the full gates: `cargo test`, `npm test` in `packages/app` and `packages/ui-kit`, `npm run typecheck`, `npm run check` at the root, and `npm run catalog:check`; record the results in the change's task notes.

### Task notes (gate results, 2026-10-29)

- `cargo test`: **341 passed, 0 failed** (exit 0).
- `npm test` (packages/app): **978 passed / 7 failed** — the 7 failures (`ContextPanel` Escape, `sharedGitQueryStore`, `PortsSection`, 4× `SnapshotsSection`) are **pre-existing**: verified identical at the base commit in a clean worktree; none are in files this change touches.
- `npm test` (packages/ui-kit): **530 passed / 0 failed**.
- `npm test` (root, `scripts/__tests__`): **19 passed / 0 failed**.
- `npm run typecheck` (packages/app and packages/ui-kit): clean.
- `npm run check` (root biome): 503 errors / 1187 warnings vs baseline 517 / 1195 at 8c90551 — the baseline was already red; this change leaves the gate strictly cleaner (build-in formatting applied; artwork `noSvgWithoutTitle` disabled via override).
- `npm run catalog:check`: **"build-in/catalog is up to date"** (passes; also verified it fails naming `themes.json` after a hand edit, then passes again after restore).
- e2e (`packages/app`, real `target/debug/ttyd`): `appearance.spec.ts` + `appearance-degraded.spec.ts` → **7 passed** (theme + icon-theme apply, reload persistence, dark-only fallback, filter, unknown-id fallback, v1 migration; degraded boot without catalog → retry → same-port restart with catalog → in-place recovery).
- Design amendments during apply: D4 bakes the legacy 0.8× dark terminal-background dim into the catalog at generation (client does zero color math; default terminal rendering unchanged); D5 folds manifest `languageIds` into `fileExtensions` via a static language→extension table (user-approved) so the default webstorm theme covers ts/js/css/py/rs/go/… — unknown language ids fail generation loudly.

## Workflow follow-up

- Reconcile the `file-icon-themes` capability (change `add-file-explorer-folder-menu-and-icon-themes`) with this change's glyph-source contract at archive time: its "render through the kit's icon sprite" requirement is superseded by the `app-design-system` carve-out added here.
- Archive this change after review.
