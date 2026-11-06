# Tasks

## 1. Server content search

- [x] 1.1 Define content-search request and response models — query, optional path, match-case/whole-word/regex flags, include/exclude patterns, limit, cursor; grouped file results carrying path, etag, capped match list (line, column, matched text, full line, absolute byte offsets), skipped counts, `complete`, and `nextCursor` — and verify serialization, empty-query rejection, and limit-clamping unit tests.
- [x] 1.2 Implement the line-oriented content matcher: case-insensitive literal default, case-sensitive and whole-word variants, and a compile-once regular-expression path sharing boundary wrapping; verify unit tests for literal semantics, word boundaries, invalid-regex rejection, and Unicode content.
- [x] 1.3 Extend `FileService` traversal evaluation to decode files as UTF-8, skip binary and oversized files with aggregate skip counters, apply include/exclude filters against workspace-relative paths, and keep deterministic order; verify service tests for binary, oversized, filtered, and symlink cases.
- [x] 1.4 Enforce match and traversal budgets plus the per-file match cap, and issue the versioned cursor bound to query, flags, and patterns; verify paginated continuation, budget continuation, per-file cap truncation, and cursor-mismatch tests.
- [x] 1.5 Add `GET {base_path}/api/files/content/search` inside the conditional authenticated file router and verify HTTP integration tests for auth, base path, traversal rejection, invalid regex, invalid cursor, skipped-file counts, and end-to-end grouped results.

## 2. Server verified replace

- [x] 2.1 Define replace request/response models — per-file `{ path, etag, edits[] }` with absolute byte offsets, per-file outcomes (`replaced` with new etag, `conflict`, error) — and verify validation tests for empty batches, descending/duplicated offsets, and malformed paths.
- [x] 2.2 Implement the replace operation in `FileService`: verify the current etag per file, apply edits in descending offset order to an in-memory copy, expand regex capture references (`$1`, `${name}`) for regex searches, and write through the existing atomic save path; verify unit tests for success, stale-tag conflict, no-partial-apply, and capture expansion.
- [x] 2.3 Add `POST {base_path}/api/files/content/replace` with the file API's same-origin mutation check and verify integration tests for mixed-batch outcomes, conflict reporting, cross-origin rejection, and host-path privacy.

## 3. Frontend search controller and API client

- [x] 3.1 Add typed `searchWorkspaceContent` and `replaceWorkspaceContent` helpers in the file API utility module and verify mocked-fetch tests for parameter serialization, etag carriage, and structured error mapping.
- [x] 3.2 Implement the `WorkspaceSearchController` model owning mode, query, toggles, include/exclude patterns, debounce, abort-on-requery, cursor pagination, group expansion state, replace selection, and per-file replace outcomes; verify model tests for state transitions and subscription behavior.
- [x] 3.3 Extend the file-open seam with a `reveal: { line, column }` option and have the Monaco-backed editor consume the pending reveal on load while alternate editors ignore it; verify routing tests for text and non-text targets.

## 4. Upgraded Search panel UI

- [x] 4.1 Rework the search panel into a controller-backed view with content mode as default, query toggles, include/exclude fields, retain filename mode with the existing folder-scope intent, and verify component tests for mode switching and scope prefill.
- [x] 4.2 Render grouped, collapsible results with per-file counts, highlighted line previews, and running/empty/partial/skipped/unavailable feedback states; verify component tests for grouping, truncation indicators, and each feedback state.
- [x] 4.3 Wire match activation to open the file at the match position while the result list stays mounted, and verify component/routing tests for reveal propagation and list persistence.
- [x] 4.4 Build the collapsible replace UI: replacement field, per-match and per-file selection, replace-in-file and replace-all actions, conflict refresh affordance, and per-file outcome display; verify component tests for review selection, outcomes, and retry flow.
- [x] 4.5 Register `Ctrl+Shift+F` / `Cmd+Shift+F` as a global chord that reveals the search surface and focuses the query field, confirm `Ctrl+F` remains editor-local, and verify hotkey registration tests plus manual check.

## 5. Command palette

- [x] 5.1 Implement the command registry (unique ids, titles, actions) with the seeded search and navigation commands; verify registration and duplicate-id guard unit tests.
- [x] 5.2 Build the palette overlay in the app shell: modal presentation above the surface zones, input focus on open, Escape and outside-pointer dismissal, and focus restoration; verify component tests for lifecycle and focus behavior.
- [x] 5.3 Implement command mode: `>`-prefixed queries match command titles case-insensitively, activation runs the command and closes; verify no-match empty state and seeded command wiring tests.
- [x] 5.4 Implement the filename fallback: debounced un-prefixed queries call the existing `searchWorkspaceFiles` client, results render workspace-relative paths, activation uses the file-open seam, and the unavailable state stays in the palette; verify mocked-fetch tests.
- [x] 5.5 Register the `Ctrl+Shift+P`(others except mac) / `Cmd+Shift+P`(mac only) chord in the hotkeys store and confirm no capture conflict with `Ctrl+Shift+F` or editor-local `Ctrl+F`; verify hotkey registration tests.
- [x] 5.6 Add combobox/listbox semantics, arrow-key highlight, `Enter` activation, and active-descendant tracking; verify keyboard and accessibility tests.

## 6. Documentation and regression validation

- [x] 6.1 Document the content search and replace endpoints, flag and pattern semantics, budgets and skipped-file behavior, cursor contract, etag verification, `$` capture syntax, and the panel's modes, controls, and shortcuts, plus the command palette's chord, command mode, and filename fallback; verify examples use workspace-relative paths and the configured base path.
- [x] 6.2 Run repository formatting, targeted Rust service/matcher/HTTP tests, the full cargo suite and clippy, the frontend vitest suite and Biome checks, and a Playwright smoke of the upgraded panel; resolve only regressions introduced by this change and record any platform-specific test exclusions.
