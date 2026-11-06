# Design

## Context

See `proposal.md` for motivation and `specs/file-explorer/spec.md` for observable behavior. This change consumes three backend contracts: the workspace file API (`add-file-server-api`, implemented: tree/text/upload/download), the filename search endpoint (`support-file-name-wildcard-search`, planned but not yet implemented), and the watch stream (`support-workspace-file-watch`, implemented as an SSE response from `GET /api/files/watch`).

The frontend already has: a typed API client (`src/utils/fileApi.ts` with `fetchFileTree`, `searchWorkspaceFiles`, `createWatchUrl`, `parseWatchEvent`, `normalizeFileApiPath`), a rough stub panel (`src/components/filesystem/FileExplorerPanel.tsx`), an activity-bar sidebar registry (`src/dock/SidebarRegistry.ts`), and a Lumino dock with a `ContentRegistry` for dock widgets. The editor dependency (CodeMirror 6) is new to the project.

## Goals / Non-Goals

**Goals:**

- A per-directory cached tree store with lazy loading and cursor pagination.
- Surgical watch-driven invalidation instead of full-tree reloads.
- A dedicated search sidebar panel (sibling to files) with name/include/exclude fields.
- A dock-hosted CodeMirror 6 editor with etag-based optimistic concurrency.
- Graceful degradation when the search endpoint or watch stream is unavailable.
- Reuse of the existing `fileApi.ts` client, sidebar registry, and dock registry patterns.

**Non-Goals:**

- Terminal-cwd-follow navigation (deferred; OSC 7 cwd exists in the status bar addon but is not wired to the explorer).
- Delete/rename/move/mkdir UI (the file API excludes them).
- Virtualized rendering of very large directories (pagination bounds this adequately for now).
- Offline editing, multi-cursor collaborative editing, or binary file viewing.
- Reconnecting/resumable watch streams with backoff (a failed watch shows "live updates off" and relies on manual refresh).

## Decisions

### 1. Centralize explorer state in a TreeStore, not component state

Introduce a `TreeStore` (plain class or hook-backed store) holding:

- `cache: Map<dirPath, { entries, nextCursor?, error?, stale }>` — one entry per loaded directory
- `expanded: Set<dirPath>` — which nodes are open
- `selected: path | null` — the selected tree node, which determines the upload target (search scoping lives in the separate search panel; see Decision 5)

Components subscribe to slices of this store. The stub's approach (one `entries` array for the current path only) cannot represent an expanded tree and forces full reloads; a keyed cache makes watch invalidation and collapse/re-expand trivial.

**Alternatives considered:**

- Component-local state with prop drilling: rejected because watch events, search, and navigation all mutate overlapping tree state from different components.
- A global state library (Redux/Zustand): rejected as a new dependency for one panel; a small store with `useSyncExternalStore` is sufficient and matches the project's dependency-light style.

### 2. One root-scoped watch stream with client-side invalidation

Open a single `EventSource` on `GET /api/files/watch?path=` (workspace root) for the panel's lifetime. The backend watcher is recursive, so one stream covers the whole tree. Each event maps to its parent directory (`dirname(path)`; for renames also `dirname(oldPath)`):

- parent loaded and expanded → refetch that directory
- parent loaded but collapsed → mark stale, refetch on next expand
- parent not loaded → ignore
- `resync-required` / `watcher-error` → refetch every expanded directory
- stream error/close → set "live updates off" banner; no automatic reconnect in this iteration

**Alternatives considered:**

- Re-subscribing the watch to the currently navigated directory (the stub's approach): rejected because it misses changes elsewhere in the tree and skips watching the root entirely (the stub returns early when the path is empty).
- Applying events directly to cached entries without refetching: rejected because events carry no metadata (size/mtime/type) and the design of the watch capability explicitly keeps `GET /tree` authoritative.

### 3. Editor as a registered dock widget with an EditorStore

Register a `file-editor` factory in `ContentRegistry`. Opening a file creates (or focuses) a dock tab keyed by workspace-relative path. Each open file has an `EditorStore` entry: `{ path, content, etag, dirty, conflict, error }`.

- Load: `GET /api/files/text` → store content + etag.
- Save: `PUT /api/files/text` with `If-Match: <etag>` → on success store the new etag; on `409` set `conflict: true` and keep local edits.
- Conflict bar: **Reload** re-fetches content+etag and discards edits; **Overwrite** re-fetches only the current etag (via a fresh `GET /text`) and re-saves local content with it.
- Save shortcut: Ctrl/Cmd+S intercepted in the editor, consistent with the terminal's existing key-interception pattern.

**Alternatives considered:**

- Last-write-wins without etag: rejected because the API mandates `If-Match` and silent clobbering loses user work.
- Auto-save with debounce: deferred; explicit save keeps conflict surfaces rare and predictable for a first iteration.
- Rendering the editor inside the sidebar panel: rejected because the panel is fixed at 240 px (ADR-001 SD1); the dock area is the natural host and already manages tabs.

### 4. CodeMirror 6 for the editor

Use CodeMirror 6 (`codemirror` meta-package plus language packs for common extensions). It is modular (~200 KB core), has first-class React embedding via a ref container, and provides syntax highlighting without Monaco's multi-megabyte footprint — important because ttyd serves embedded assets.

**Alternatives considered:**

- Plain `<textarea>`: rejected because the chosen scope includes preview with syntax highlighting.
- Monaco: rejected on bundle size and worker complexity for a terminal companion UI.

### 5. Search as a separate sidebar panel, with explicit degradation

Search registers as its own `SidebarRegistry` panel (`FileSearchPanel`, a sibling of `files`) following the VS Code layout: the activity bar gains a search icon, and the explorer panel carries no search field. The search panel presents three fields modeled on VS Code's search UI, minus replace (which needs backend content-search/multi-file-write APIs that no current change provides; deferred as a follow-up):

- **Name** — the filename pattern, passed as the `name` query to `GET /api/files/search` (server-side substring or `*`/`?` wildcard matching on basenames).
- **Include** — an optional path pattern applied client-side to each result's workspace-relative path, reusing `matchesFileNamePattern`-style wildcard semantics.
- **Exclude** — same, negated.

Include/exclude filter **after** server pagination, so a page may show few or no visible matches while more exist server-side; the "load more" control and the `complete` indicator keep this honest. Requests are debounced (~300 ms) per field edit and aborted on supersede via `AbortController` (the client already accepts `signal`). An optional folder-scope input restricts the server query's `path` (empty = workspace root); it must pass `normalizeFileApiPath` before use.

Results render as a flat list showing each match's workspace-relative path; activating a match opens it in the editor dock widget, same as the explorer. Pagination uses the response's `nextCursor`; `complete: false` shows a "results may be partial" hint.

Because the backend search endpoint is not yet implemented, a `404` (or structured unavailable error) flips the search panel into a "search unavailable" notice while the explorer panel (browsing, watch, editing) is unaffected. This lets the frontend land first, as decided.

**Alternatives considered:**

- Search as a mode inside the explorer panel: rejected per the revised direction — a sibling panel matches VS Code's mental model, keeps the explorer tree single-purpose, and ADR-001's registry makes adding a panel cheap.
- Server-side include/exclude: impossible without extending the search API contract; client-side filtering is documented as the trade-off.
- Client-side filtering of loaded tree entries: rejected because it only covers expanded directories and diverges from the server contract (basename wildcard semantics).
- Blocking the frontend change until the backend search lands: rejected per the chosen sequencing.

### 6. Upload/download via existing endpoints, minimal chrome

- Download: an anchor to `GET /api/files/download?path=...` (browser handles the attachment), offered per file row and in the editor tab.
- Upload: a hidden `<input type="file">` triggered from the panel toolbar; the destination directory resolves from the tree selection (selected directory, selected file's parent, or root when nothing is selected), and the file streams as the raw body of `PUT /api/files/upload?path=<targetDir>/<name>`. On success, invalidate/refetch the target directory. Errors surface the structured envelope message.

**Alternatives considered:**

- Drag-and-drop upload: deferred; a button covers the core flow and drag-and-drop can layer on later without contract changes.
- `If-None-Match: *` create-only uploads by default: rejected as the default because silently refusing to overwrite is more surprising in a file manager; overwrite is allowed and the server streams atomically.

## Risks / Trade-offs

- **[Search endpoint absent until its backend change lands]** → Degrade to a notice; add an e2e verification task to the search change (or a follow-up) once it is implemented.
- **[SSE through reverse proxies can buffer]** → The backend already emits SSE; the frontend treats a silent stream as healthy and relies on resync events plus manual refresh. Document that proxies must not buffer the watch route.
- **[Recursive root watch on huge workspaces consumes OS watcher resources]** → Bounded by the backend (per-connection queues, debounce); the frontend keeps exactly one stream and closes it when the panel unmounts.
- **[Watch event storms during builds]** → Invalidations are cheap (cache marks); refetches only hit expanded directories and are deduplicated per directory per event batch.
- **[CodeMirror adds the first heavy frontend dependency]** → Confined to the editor widget chunk; Vite code-splits the dock editor so the terminal path is unaffected.
- **[Etag overwrite flow can still race]** → Overwrite refetches the etag immediately before saving; a second conflict simply re-raises the conflict bar, which is correct behavior.

## Migration Plan

1. Add CodeMirror dependencies and the `file-editor` dock widget with load/save/conflict handling.
2. Build the `TreeStore` and rewrite `FileExplorerPanel` on top of it (VS Code-style tree with selection, lazy expansion, pagination).
3. Wire the root watch stream to store invalidation with the "live updates off" fallback.
4. Add the `FileSearchPanel` sidebar panel with debounce, include/exclude filtering, pagination, and unavailable-state handling.
5. Add upload/download affordances.
6. Verify: unit tests for the store and client, component tests for panel and editor, e2e for browse/edit/save flows; search e2e lands when the backend endpoint exists.
7. Roll back by reverting the panel registration; the stub had no persisted state, so no data migration is needed.

## Open Questions

- Which CodeMirror language packs to bundle by default (start with the common set: js/ts, rust, python, json, markdown, shell; extension-to-language mapping can grow later).
- Whether the search panel's folder-scope input should later gain a tree context-menu hook ("search in this folder") to prefill it.
