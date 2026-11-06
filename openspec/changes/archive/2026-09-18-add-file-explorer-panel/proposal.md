# Proposal: add-file-explorer-panel

## Why

The workspace file APIs delivered by `add-file-server-api` (tree, text read/save, upload, download) and `support-workspace-file-watch` (live change events) are implemented on the backend, but the frontend exposes them only through a rough stub panel: a flat list with a manual path input, no directory expansion, no pagination, a full reload on any watch event, and no use of the editing, upload, or download endpoints. Users cannot actually browse, preview, edit, or manage workspace files from the web UI.

## What Changes

- Replace the stub `FileExplorerPanel` with a real sidebar file explorer: a VS Code-style tree rooted at the workspace root (select, expand/collapse in place — no breadcrumb or manual path input), lazy directory loading with per-directory cursor pagination ("load more"), and a manual refresh.
- Add a dedicated filename search sidebar panel (sibling to the explorer, VS Code layout) with name, include, and exclude fields, backed by `GET /api/files/search`: the name pattern is matched server-side (substring and `*`/`?` wildcard), include/exclude filter result paths client-side, and an optional folder-scope input restricts the search directory (empty = workspace root). Results render as a flat list with cursor-based "load more" and an explicit "results may be incomplete" indicator when the server reports a partial traversal. Replace is excluded (needs backend content-search/write APIs; a possible follow-up). When the search endpoint is unavailable (backend change not yet landed), the search panel shows an inline notice while the explorer remains functional.
- Add live refresh driven by a single root-scoped `EventSource` on `GET /api/files/watch`: change events invalidate only the affected cached directories, and `resync-required`/error events trigger a refetch of expanded directories with a visible "live updates off" fallback state.
- Add a dock-hosted file editor widget using CodeMirror 6: open a file from the tree into a dock tab, edit text, and save via `PUT /api/files/text` with `If-Match` etag concurrency. A `409 file_changed` response surfaces a conflict bar with Reload and Overwrite choices.
- Add file download (via `GET /api/files/download`) and file upload into the selected directory or workspace root (via `PUT /api/files/upload`).
- Register the editor widget with the existing `ContentRegistry` and keep the explorer as a `SidebarRegistry` panel, consistent with the activity-bar architecture (ADR-001).

## Capabilities

### New Capabilities

- `file-explorer`: The frontend sidebar panel and dock editor for browsing, searching, watching, previewing, editing, uploading, and downloading workspace files through the workspace file API.

### Modified Capabilities

(none — this change consumes the already-specified `workspace-file-api`, `workspace-file-search`, and `workspace-file-watch` behaviors without altering their requirements)

## Impact

- **Frontend** (`packages/app/src`): new/rewritten components under `components/filesystem/`, a tree-state store, a watch subscription module, an editor dock widget, and registration wiring in `components/session/index.tsx` and `dock/register.tsx`.
- **Dependencies**: adds CodeMirror 6 packages (`@codemirror/state`, `@codemirror/view`, `codemirror` meta-package and language packs as needed) to `packages/app/package.json`.
- **Backend**: none. The change targets the existing HTTP contracts; the search endpoint is consumed speculatively and verified once `support-file-name-wildcard-search` is implemented.
- **Out of scope**: delete/rename/move/mkdir (excluded by the file API itself), terminal-cwd-follow navigation (deferred), backend search implementation, and any change to the watch transport.
