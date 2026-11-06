# Design

## Context

See proposal.md — Why. The current state that shapes this design:

- The Files rail panel (`packages/app/src/components/filesystem/FileExplorerPanel.tsx`) renders the kit's `FileTree`; the kit already turns a row's `FileTreeRowAction[]` into a right-click `ContextMenu`, but directories are handed no actions today. The app already injects pseudo-rows ("load more"/"error" sentinels) through `explorerModel.buildTree`.
- The Rust `file_service` (`src/file_service/`) resolves every path through one containment discipline (`resolve` + `relative_path`: no absolute paths, no `..`, no symlinks anywhere in the chain) and answers with structured `FileError`s. It has create-only upload (`If-None-Match: *`, `mkdir=1` for parents) and a files-only delete. There is no mkdir, no rename, and delete rejects directories.
- Sessions are created by `POST /api/sessions` (`src/api.rs::create_session`); `SessionManager::create_with_argv` seeds every session with the manager's single `spawn_cwd`. `pty::spawn` already accepts a per-spawn cwd.
- Appearance lives in `src/theme.ts` + `src/appearancePersistence.ts` (`ttyd-appearance`, v1 payload: mode + terminal palette family). Settings → Appearance (`SettingsDialog.tsx`) already renders an immediate-apply mode radiogroup and theme-family cards.
- Kit icons render from a generated sprite; consumer-only glyph names are registered in `scripts/generate-icon-sprite.mjs::consumerRegisteredNames`, then `npm run icons:generate` rewrites `src/icon/sprite.ts` (the `IconName` type follows). Remixicon carries the needed file-kind glyphs (`file-code`, `file-image`, `file-music`, `video`, `archive`, `file-pdf`, `file-excel`, `file-ppt`, `markdown`, `braces`, `file-text`, `file-lock`, `file-add`, `folder-add`, `file-copy`, ...).
- The search panel (`FileSearchPanel.tsx`) already has a free-text Folder scope field; `activateSidebarPanel("right", "search")` (dock/sidebarActions) already activates a surface in its zone.

## Goals / Non-Goals

**Goals:**
- All eight folder actions working end-to-end against the real backend, with the kit owning menu/input presentation and the app owning policy.
- Backend additions follow the existing containment/error discipline exactly; every new behavior is opt-in (no changed default).
- Icon themes are a small, extensible app-level registry mirroring the terminal-theme pattern.

**Non-Goals:**
- No file-row menu changes beyond keeping today's actions; no drag-and-drop move; no multi-select operations; no trash/recycle bin; no user-installable icon themes (registry is built-in only); no inline rename for file rows (the seam supports it, wiring is folder-scoped per the request).

## Decisions

### D1 — Backend endpoints: two new routes, one extended, one session field

- `POST /api/files/mkdir?path=<rel>`: query-param style like upload. `FileService::create_directory` resolves with `allow_missing: true`, rejects when the final component already exists (409 `conflict`, the code create-only upload already uses), then `create_dir_all` (so `a/b/c` works in one commit). Response `{ path }`.
- `POST /api/files/rename` with JSON `{ "path", "newPath" }`: two paths do not fit the one-path query style; a JSON body matches `create_session`'s precedent. `FileService::rename` validates both through `relative_path`; source resolved with `allow_missing: false` and must exist, destination with `allow_missing: true` and must NOT exist (409 `conflict`); symlink checks come free from `resolve`. `tokio::fs::rename` is atomic within the root; an `EXDEV` (root spanning mounts) maps to a structured io error — acceptable, no copy-fallback. Response `{ path: <new> }`.
- Recursive delete extends the existing `DELETE /api/files/text` with opt-in `recursive=1` (same flag pattern as `mkdir=1`): `delete_file` keeps rejecting directories without the flag; with it, directories go through `remove_dir_all`, which removes interior symlinks as links without following them. Files ignore the flag.
- `CreateBody.cwd: Option<String>`: when present, the file service must be enabled and a new `resolve_openable_directory` must accept the path (exists, is a dir, containment, no symlinks); the absolute path flows into a new `SessionManager::create_with_argv_and_cwd`. `create_with_argv` delegates with `None`, so every existing caller is untouched. The session's metadata/Git enricher schedule already keys off the seeded cwd.
- Alternatives considered: a generic `POST /api/files/op` action envelope (rejected — the codebase's style is one route per operation); rename via `PATCH /api/files/text` (rejected — rename is not a text-file concern and needs two paths).

### D2 — Kit inline editing: one `editing` prop on `FileTree`, not pseudo-nodes

`FileTreeProps.editing?: FileTreeEditing` with `{ replacePath?, parentPath?, initialName, error?, onSubmit(name), onCancel() }` — exactly one of `replacePath` (rename: input replaces that row) or `parentPath` (create: input inserts as the parent's first child row at depth+1). The kit renders a `FileTreeEditRow`: same row geometry and indent, a compact `Input`, autofocus, initial text selected; Enter submits the trimmed name (empty → no submit), Escape cancels, blur cancels. A committed flag guards the Enter→blur sequence so submit does not also fire cancel. The row carries no `role="treeitem"` and no `data-path`, so the tree's roving tabindex, arrow navigation, and `rowUnderEvent` skip it by construction; its `onKeyDown` stops propagation.
Why not pseudo-nodes: sentinel nodes work for display-only rows, but an input row must not participate in selection/expansion identity, and encoding focus/commit semantics in `FileNode` would leak caller policy into the data model. The prop keeps "the kit never learns what rename costs" (its existing design rule).

### D3 — Kit row-icon seam: `renderRowIcon` returning ReactNode

`FileTreeProps.renderRowIcon?: (node: FileNode, expanded: boolean) => React.ReactNode | undefined`; `FileTreeRow` renders it in place of its default kind glyph when it returns a node (expander chevron and pending loader stay kit-owned). ReactNode over `{ name, color }` data: color/class choices are app theme policy; the kit stays presentation-only and the app composes `<Icon name=... className=... style=...>` itself. `undefined` falls back to today's glyphs, so existing consumers are pixel-identical.

### D4 — Sprite glyphs via the consumer registry

New glyph names (`file-code`, `file-text`, `file-image`, `file-music`, `video`, `archive`, `file-pdf`, `file-excel`, `file-ppt`, `markdown`, `braces`, `file-lock`, `file-add`, `folder-add`, `file-copy`) are appended to `consumerRegisteredNames` and the sprite is regenerated. No kit component references them; they exist for the app's themes and menus, which is exactly what the registry is for.

### D5 — Icon themes: app-level registry mirroring terminalThemes

New `packages/app/src/iconThemes.ts`: `IconTheme { id, name, fileIcon(fileName), folderIcon(expanded) }` returning `{ name: IconName; color?: string }`, `listIconThemes()`, `resolveIconTheme(id)` with fallback to Simple for unknown ids. Two built-ins: `builtin:simple` (folder-2 / folder-open / file-2 with today's muted classes — pixel-identical default) and `builtin:file-types` (exact-name map first — `package.json`, `Dockerfile`, `Makefile`, `LICENSE`, ... — then extension map, then fallback; fixed hex colors chosen to read on both light and dark chrome, like material-icon-theme).
Persistence: `AppearanceSelection` gains `iconTheme: string` (default `builtin:simple`); the v1 payload just carries the extra optional field — old payloads load with the default, corrupt values fall back per the existing recovery rule. `theme.ts` gains `setIconTheme(id)`; `useAppearance()` already exposes the whole state, so consumers re-render on change. Unknown ids never throw: `resolveIconTheme` falls back at render time and the next explicit choice overwrites storage.
Alternatives considered: theme as a ui-kit concern (rejected — the kit owns the sprite, not app file-type policy); VS Code-compatible `.json` icon-theme files (rejected — no installable themes in scope).

### D6 — Theme application points

- Tree: `FileExplorerPanel` passes `renderRowIcon` built from `resolveIconTheme(appearance.iconTheme)` (memoized per theme id).
- Search results: `FileSearchPanel` rows swap their fixed magnifier for the theme's `fileIcon(entry.name)`.
- Tabs: `HostTabsRow` renders the themed file icon for `editor`/`notebook`/`diff` tabs (instance id = file path; diff ids are decoded best-effort, falling back to the generic file glyph when the encoding does not yield one clean path). Terminal tabs and all other chrome are untouched.

### D7 — Folder menu wiring in the panel

`buildRowActions` gains a directory branch returning the eight actions in the spec's order, each with a sprite icon (the kit shows the first two as hover buttons and folds the rest into the overflow menu — New File/New Folder as hover affordances is a feature, matching VS Code). Handlers:

- **New File / New Folder** — set panel-local `editing` state (`{ mode, parentPath, error? }` — transient view state, correctly local per the MVC rule), expand + load the folder first. Suggestions: `untitled.txt` / `untitled-folder`. Commit runs a client-side sibling-name check when the parent's entries are loaded, then create-file via existing create-only upload (`uploadWorkspaceFile(path, "", { createOnly: true })` → 409 maps to inline error) or create-folder via the new `createWorkspaceDirectory`. Success: force-reload the parent, select the new entry, clear editing.
- **Rename** — editing `{ mode: "rename", targetPath }`, initialName = basename. Commit calls new `renameWorkspacePath(oldPath, parent + "/" + newName)`. Success: `TreeModel.pruneUnder(oldPath)` (new model method: drops expanded keys at/under the path and a selection inside it), carry expansion via `setExpanded(newPath, wasExpanded)`, select the new path, force-reload the parent.
- **Delete Permanently** — `useConfirmDialog` (destructive, names the folder, warns recursive + irreversible) → new `deleteWorkspacePath(path, { recursive: true })` → `pruneUnder(path)` + force-reload the parent; failures land in the panel's existing inline banner.
- **Open With...** — extends `CreateSessionOptions` with `cwd` (workspace-relative); `createSession(\`new-${Date.now()}\`, { cwd: dir })` then `openTerminalSession(name)`; rejection surfaces via the banner.
- **Copy Path** — erratum: `navigation.root` is workspace-RELATIVE ("" at the workspace root, e.g. `src` for an in-workspace session cwd), so the absolute base is derived from the active session's cwd (which IS absolute): when navigation is resolved and not outside, `absoluteRoot` = `activeCwd` minus a trailing `/`+`navigation.root` suffix (inWorkspace) or `activeCwd` itself (workspaceRoot, root === ""); copy `absoluteRoot + "/" + node.path`. When no activeCwd exists, navigation is outside/loading, or the suffix does not match, fall back to the workspace-relative `node.path` (the spec's documented fallback). `navigator.clipboard.writeText` with a hidden-textarea fallback for non-secure contexts.
- **Find in Folder...** — new tiny intent module `src/files/searchScope.ts` (`requestFolderSearch(path)` stores the pending scope and calls `activateSidebarPanel("right", "search")`; `consumePendingSearchScope()` + subscribe). `FileSearchPanel` consumes the pending scope on mount and on notification, sets its Folder field, and focuses the Name input.

New client wrappers live in `utils/fileApi.ts` beside the existing ones (`createWorkspaceDirectory`, `renameWorkspacePath`, `deleteWorkspacePath`), reusing `normalizeFileApiPath`, `FileApiError`/`FileConflictError` mapping, and the established error-body parsing.

### D8 — Watch interplay

The watch hub already force-reloads expanded parents on create/delete/rename events, so explicit reloads after mutations are belt-and-braces; duplicate loads are deduped by `TreeModel.load`'s loading guard. No watcher changes needed.

## Risks / Trade-offs

- [Enter→blur race double-fires submit+cancel] → committed-flag guard in the kit edit row + dedicated tests for Enter, Escape, blur, and Enter-then-blur.
- [Delete of a large subtree is slow and irreversible] → confirmation dialog is explicit about permanence; server-side delete is one `remove_dir_all`; no trash by design (user chose "Delete Permanently").
- [Rename EXDEV across mounts inside a workspace root] → structured io error; documented, no silent copy path.
- [Sprite regeneration churns `sprite.ts`/`IconName`] → generation is deterministic and script-owned; kit typecheck + app typecheck catch stale names.
- [Diff-tab id decoding may embed two paths] → best-effort decode with generic-file fallback keeps the tab requirement satisfiable without touching diff encoding.
- [File Types hex colors on unusual user themes] → colors are mid-saturation literals like material-icon-theme's; Simple remains one click away.
- [`editing` prop insertion when parent collapsed or unloaded (race with async expand)] → kit inserts after the parent row regardless of child state; the app always expands before entering create mode.

## Migration Plan

Purely additive: new routes are new surface area, `recursive=1` and `cwd` are opt-in, the default icon theme reproduces today's rendering, and the persisted appearance payload gains one optional field with a default. Rollback is reverting the change; no stored data migrates.

## Open Questions

- Exact extension→glyph/color table breadth for File Types (start with ~25 common extensions; trivially extendable in the registry without spec impact).
- Whether hover inline buttons on folders should be New File + New Folder or something else (kit folds the first two actions; trivially reorderable).
