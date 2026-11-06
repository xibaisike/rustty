# Tasks

## 1. Dependencies and API client

- [x] 1.1 Add CodeMirror 6 packages (`codemirror`, `@codemirror/state`, `@codemirror/view`, and language packs for js/ts, rust, python, json, markdown, shell) to `packages/app/package.json` and verify `npm install` succeeds and `npm run typecheck` passes
- [x] 1.2 Extend `src/utils/fileApi.ts` with typed clients for `GET /api/files/text` (returning content + etag), `PUT /api/files/text` (sending `If-Match`, surfacing 409 as a typed conflict result), `GET /api/files/download` (attachment URL builder), and `PUT /api/files/upload` (raw body stream); verify with unit tests in `src/utils/__tests__/fileApi.test.ts` covering success, structured error, and conflict shapes

## 2. Tree store

- [x] 2.1 Implement `TreeStore` (per-directory cache keyed by workspace-relative path, expanded set, current path, stale marking) with `useSyncExternalStore` binding; verify with unit tests covering load, append-page via cursor, collapse/re-expand cache reuse, and per-node error capture
- [x] 2.2 Implement watch-driven invalidation in the store: map event path/oldPath to parent directories, refetch loaded-and-expanded parents, mark loaded-collapsed parents stale, and refetch all expanded directories on resync-required; verify with unit tests simulating each event kind

## 3. Explorer panel UI

- [x] 3.1 Rewrite `FileExplorerPanel` as an expandable tree over `TreeStore` with per-directory "load more" while a nextCursor exists and inline per-node errors with retry; verify with component tests for expand, pagination, and error retry
- [x] 3.2 Implement VS Code-style tree navigation: a single tree rooted at the workspace root with click-to-select, expand/collapse chevrons on directories, and a selected-node highlight (no breadcrumb or manual path input); verify with component tests for selection, expansion, and highlight behavior
- [x] 3.3 Add a panel toolbar with refresh and upload (hidden file input streaming to the upload endpoint into the selected directory — or a selected file's parent, or the root when nothing is selected — refreshing that directory on success); verify with a component test mocking the upload client and asserting the target path resolution and directory refresh
- [x] 3.4 Add per-file download affordance using the download URL builder; verify with a component test asserting the generated URL and attachment behavior

## 4. Search panel

- [x] 4.1 Create `FileSearchPanel` and register it as a `search` sidebar panel (distinct icon/label) sibling to `files`; verify with a component test that the registry exposes both panels and the panel renders its fields
- [x] 4.2 Add a debounced (~300 ms) name field that queries the search endpoint and aborts superseded requests via AbortController, plus an optional folder-scope input validated with `normalizeFileApiPath` (empty = workspace root; invalid input rejected without a request); verify with component tests using fake timers and a mocked search client, asserting the scope path passed for scoped and root cases and the invalid-scope rejection
- [x] 4.3 Add include and exclude fields that filter displayed results by workspace-relative path using the client's wildcard semantics; verify with component tests for include narrowing, exclude hiding, and both combined
- [x] 4.4 Render results as a flat list of workspace-relative paths that open in the editor dock widget on activation, with pagination ("load more" on nextCursor) and a "results may be partial" indicator when `complete` is false; verify with component tests for open-on-activate, load-more, and the partial indicator
- [x] 4.5 Handle search-endpoint unavailability (404/structured error) with an inline "search unavailable" notice confined to the search panel; verify with a component test simulating a 404 response and asserting the explorer panel is unaffected

## 5. Watch integration

- [x] 5.1 Implement a `WatchHub` module owning a single root-scoped `EventSource` for the panel lifetime, dispatching parsed events to the TreeStore and closing on unmount; verify with unit tests using a mock EventSource for event dispatch and cleanup
- [x] 5.2 Surface watch failure as a "live updates off" banner with manual refresh still available; verify with a component test simulating an EventSource error

## 6. Editor dock widget

- [x] 6.1 Register a `file-editor` factory in `ContentRegistry` and implement the dock widget hosting CodeMirror 6, keyed by workspace-relative path so reopening focuses the existing tab; verify with a component test that opening the same file twice yields one tab
- [x] 6.2 Implement load: fetch text + etag, set language from file extension, and render structured load errors (oversized/non-UTF-8/missing) with a download alternative; verify with component tests for success and each error surface
- [x] 6.3 Implement save with `If-Match` etag, Ctrl/Cmd+S interception, dirty indicator, and new-etag recording on success; verify with a component test asserting the precondition header and post-save state
- [x] 6.4 Implement the 409 conflict bar with Reload (discard local, refetch content+etag) and Overwrite (refetch etag, re-save local content); verify with component tests for both resolution paths

## 7. Registration and integration

- [x] 7.1 Update the `files` sidebar panel registration in `src/components/session/index.tsx` to use the rewritten explorer (dropping the hardcoded `sessionId="session"`), register the new `search` panel, and wire file activation from both panels to open the editor dock widget; verify the app boots with all panels registered and `npm run typecheck` passes
- [x] 7.2 Move/adapt explorer styles in `filesystem.scss` for the tree (indentation, expand chevrons, selection highlight), toolbar, search panel fields and result states, and conflict bar; verify panels render correctly at the fixed 240 px sidebar width and in the narrow-viewport overlay

## 8. Verification

- [x] 8.1 Run `npm run test` (vitest) and resolve any regressions in existing suites
- [x] 8.2 Add Playwright e2e coverage for browse/expand, edit/save round-trip, and upload/download against a running server with a configured file root; verify `npx playwright test` passes for the new specs
- [x] 8.3 Run `npm run build` and confirm the editor code is split from the terminal entry chunk and the build succeeds
