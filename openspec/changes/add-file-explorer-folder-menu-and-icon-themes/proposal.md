# Proposal

## Why

The Files rail panel is read-and-open only: right-clicking a folder offers nothing, so users cannot create, rename, or delete anything without leaving the app for a terminal. At the same time every file in the tree, search results, and tabs renders with the same generic glyph, which makes scanning a workspace slow. Both gaps are everyday friction in a workspace-first UI.

## What Changes

- **Folder context menu** in the Files rail panel. Right-clicking a directory row offers: New File, New Folder, New Notebook, Open With... (opens a new terminal session in that folder), Copy Path (absolute path to the clipboard), Find in Folder... (activates the search panel scoped to that folder), Rename, and Delete Permanently (destructive; confirmation first; recursive for directories).
- **Inline name input rows** in the file tree (VS Code-style): New File / New Folder insert an editable row inside the target folder; Rename replaces the row in place. Enter commits, Escape or blur cancels, and server-side conflicts or validation failures re-open the row with an inline error.
- **Workspace file API additions** (backend): directory creation, path rename/move, and recursive directory deletion, all under the existing containment, symlink, and structured-error discipline. Session creation accepts an optional workspace-relative `cwd` so a terminal can spawn inside a chosen folder.
- **File icon themes**: a selectable icon theme applied to file tree rows, filename-search results, and file-backed surface tabs (editor / notebook / diff). Ships with two built-in themes — Simple (today's generic glyphs) and File Types (colored per-extension glyphs from the kit sprite). The choice persists in the existing appearance store and is picked in Settings → Appearance.
- **ui-kit FileTree seams**: a row-icon render seam so a consumer's theme decides each row's glyph, and an inline editing-row seam so a consumer can drive create/rename input without the kit owning any policy.

## Capabilities

### New Capabilities

- `file-icon-themes`: the app's selectable file-icon theming — the built-in theme registry, its persistence in the appearance store, the Settings → Appearance picker, and the surfaces it paints (tree rows, search results, file-backed tabs).

### Modified Capabilities

- `file-explorer`: adds the folder context-menu requirement (all eight actions and their observable outcomes), the inline create/rename row behavior, and the search panel's folder-scope intent handoff.
- `workspace-file-api`: adds directory creation, path rename, and recursive directory deletion requirements beside the existing read/write/upload/delete-a-file contract.
- `ui-kit`: the File Surface requirement gains the consumer row-icon seam and the inline editing-row seam.
- `terminal-workspace`: new terminal sessions can spawn in a workspace directory chosen at creation time.

## Impact

- **Backend (Rust)**: `src/file_service/` (service methods + HTTP handlers + route registration in `src/lib.rs`), `src/api.rs` (`CreateBody.cwd`, validation via the file service), `src/session.rs` (per-session spawn cwd), plus unit and route tests.
- **ui-kit**: `src/surfaces/file-view/` (types, `file-tree.tsx`, `file-tree-row-parts.tsx`, new editing-row part), `scripts/generate-icon-sprite.mjs` (consumer-registered file-type glyphs) and a regenerated `src/icon/sprite.ts`; kit tests.
- **App**: `src/utils/fileApi.ts` (mkdir/rename/delete clients), `src/components/filesystem/FileExplorerPanel.tsx` and `explorerModel.ts`, `src/models/TreeModel.ts` (prune deleted subtrees), `src/files/` (search-scope intent), `src/components/filesystem/FileSearchPanel.tsx`, `src/dock/sessionActions.ts` (cwd option), `src/dock/components/surface/HostTabsRow.tsx` (tab icons), `src/theme.ts` + `src/appearancePersistence.ts` (icon-theme field), new `src/iconThemes.ts`, `src/components/settings/SettingsDialog.tsx` (Appearance picker); vitest suites for each, and the file-explorer e2e spec.
- No breaking changes: existing endpoints and default behavior are unchanged (recursive delete and session `cwd` are opt-in), and the default icon theme reproduces today's rendering.
