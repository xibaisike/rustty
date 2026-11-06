# Proposal

## Why

`build-in/` holds a complete appearance catalog — 16 themes with chrome token sets, terminal palettes and editor theme names, plus two ready-made file-icon themes (VS Code manifests covering 572 glyph definitions over 578 artwork files) — but nothing in the repository references it: the folder is untracked dead weight. Meanwhile the app hand-maintains two separate client-side registries (`terminalThemes.ts`, `iconThemes.ts`) that can only grow by editing app code, the icon themes can only paint kit sprite glyphs (so the artwork is unreachable), and chrome colors come from a single static pair of kit token blocks, so selecting a theme changes the terminal palette but never the chrome.

Registering the built-in themes and icon themes in the server turns that folder into one authoritative, validated catalog that both the chrome and the terminal can consume, and lets a user actually browse the catalog and apply it.

## What Changes

- **Generated built-in catalog**: a generator turns `build-in/` (theme modules, and the two file-icon manifests with their artwork) into a committed, machine-readable catalog — theme records with derived chrome token sets and terminal palettes, icon-theme records carrying those manifests' name/extension/folder rules, and the referenced glyph assets. A drift check fails CI when the catalog and its sources disagree.
- **Server-owned catalog** (new Rust module): the catalog is registered at startup from a themes directory (`--themes-dir`, with a sane default), validated (unique ids, resolvable asset references, well-formed colors), and exposed through authenticated discovery routes — the theme catalog, the icon-theme catalog, and the icon assets. A missing or invalid catalog degrades to an explicit "unavailable" error instead of a partial catalog, and never blocks the rest of the server.
- **Appearance store reworked**: one selected theme id replaces today's terminal palette family, and the selected icon theme becomes a catalog id. The persisted appearance payload migrates from the current shape, keeping the user's mode and carrying an equivalent theme/icon-theme forward where one exists.
- **Applying a theme applies the chrome**: the active theme's token set is published as root overrides next to the kit's light/dark class, the terminal palette comes from the same theme record, and the active icon theme paints file/folder glyphs from the catalog's SVG assets. **BREAKING** for appearance extension points: the app-side `terminalThemes.ts` / `iconThemes.ts` registries are removed, so a new theme or icon theme is data in the catalog rather than app code.
- **Explore and apply in Settings → Appearance** (in-place upgrade of the existing section): the full theme catalog is browsable with search, each card previews both chrome and terminal in light and dark, icon-theme cards sample the real SVG glyphs, and choosing either applies immediately — the section keeps its no-Save behavior.
- **Fail-soft client**: when the catalog cannot be loaded, the app still starts and renders the kit's default appearance with generic glyphs, shows the degraded state in Settings, and recovers on the next successful load.

### Decisions taken with the requester

- `build-in/` stays the source of truth; the catalog is a generated artifact (not hand-maintained JSON, not a runtime TS build).
- The catalog **replaces** the existing client-side theme registries rather than shipping beside them.
- Icon themes become data: file/folder glyphs render the catalog's SVG assets; the kit sprite stays the source for UI icons only.
- Exploration lives in the existing Settings → Appearance section (no separate gallery surface).

### Non-goals

- User-authored or downloaded themes (the catalog stays built-in).
- Applying catalog `editorTheme` names — Monaco keeps the kit's derived light/dark themes.
- Cross-device theme sync; selection stays device-local.
- Theming anything beyond file/folder glyphs with icon themes (rail, toolbar, terminal tabs keep kit icons).

## Capabilities

### New Capabilities

- `theme-catalog`: the server-registered built-in theme and icon-theme catalog — how the artifact is generated from `build-in/`, its shape and integrity rules, startup registration, discovery and asset routes, and the contract when the catalog is absent or invalid.
- `theme-explorer`: the app's consumption of that catalog — loading and resolving it, the browsable Settings → Appearance experience, applying a theme to chrome/terminal and an icon theme to file glyphs, selection persistence and migration, and degradation when the catalog is unavailable.

### Modified Capabilities

- `app-design-system`: chrome colors no longer come from the kit's static token pair alone — the active catalog theme's token set overrides kit tokens while kit class toggling and token-derived states remain the mechanism; the "no second icon runtime" icon requirement gains the catalog-delivered file/folder glyph carve-out.

## Impact

- **New catalog sources**: the two icon manifests (`build-in/icon-themes/{webstorm,symbols}/icons.json`, repaired where they reference missing glyphs), a root generator script (reusing the kit's token-derivation math from `packages/ui-kit/scripts/generate-tokens.mjs`), generated `build-in/catalog/**`, and a drift-check test.
- **Backend (Rust)**: new `src/theme_service/` (catalog loading, validation, handlers), `src/lib.rs` (routes behind the existing auth middleware, `--themes-dir` wiring, `AppState` field), `src/config.rs` (flag + default resolution), unit and route tests. Tauri packaging gains the catalog as a bundled resource so a packaged build resolves it without flags.
- **App**: `src/terminalThemes.ts` and `src/iconThemes.ts` removed; new catalog client (`src/utils/themeApi.ts`), catalog model/controller following the app's model→controller→component layout, reworked `src/theme.ts` + `src/appearancePersistence.ts` (v2 payload + migration), a token-publication driver beside `KitThemeDriver`/`TerminalThemeDriver`, icon resolution in `FileExplorerPanel`, `FileSearchPanel`, `HostTabsRow`, and a reworked Appearance section in `SettingsDialog`; vitest suites updated and added, plus the appearance e2e coverage.
- **Files affected elsewhere**: `packages/ui-kit/src/styles/tokens.generated.css` remains the default theme (the catalog's default theme carries no overrides), so the kit itself needs no public API change; the file-tree row-icon seam already returns a node, which is how catalog glyphs reach rows.
- **Coordination**: `file-icon-themes` (change `add-file-explorer-folder-menu-and-icon-themes`, complete but not archived) owns today's sprite-based icon-theme contract; its glyph-source requirement is superseded here and must be reconciled when that change archives.
