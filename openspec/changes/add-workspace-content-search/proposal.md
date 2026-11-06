# Proposal

## Why

The workspace can be searched by filename, but not by content: users who need to find where a symbol, string, or pattern occurs must open files one by one or drop to external tools. A workspace-wide, VS Code-like content search — query controls, grouped results, in-editor navigation, and reviewed replace — turns the existing side bar Search surface into the primary "find and change" workflow.

## What Changes

- Add a server-side workspace content search endpoint that matches a query against the text content of regular files beneath the configured `file_root`, supporting optional match-case, whole-word, and regular-expression interpretation, workspace-relative include/exclude path patterns, and bounded paginated results with a continuation cursor.
- Add a server-side verified replace endpoint that applies a client-reviewed replacement against explicit match coordinates and refuses to apply when a file changed after the search.
- Reuse the filename search endpoint's root-scoped traversal, symbolic-link and host-path safeguards, authentication, structured error envelope, and deterministic ordering rather than introducing a second filesystem boundary.
- Upgrade the existing side bar Search panel from a filename-only finder into a VS Code-like search view: a query input with match case, whole word, and regex toggles; files-to-include and files-to-exclude fields; results grouped by file with match counts and line previews; activation opening the file at the match position; and visible empty, in-progress, and partial-result feedback.
- Add a collapsible replace UI to that panel: a replacement field with per-file and per-match review, "replace in file" and "replace all" actions, and per-file success/failure feedback.
- Bind `Ctrl+Shift+F` (and its platform equivalent) to focus the workspace Search view, keeping `Ctrl+F` reserved for the active editor's in-file search. Keep the existing filename search behavior available as a mode of the same panel.
- Add a global VS Code-style command palette overlay bound to `Ctrl`/`Cmd+Shift+P`, available from any surface: a query in command mode (`>` prefix) matches a command registry and runs the selected command, while a query without the prefix falls back to filename search through the existing filename search endpoint, opening the chosen file in the editor.
- Keep filesystem indexing, ignore-file semantics (`.gitignore`), fuzzy ranking, and replace preview diffing out of scope.

## Capabilities

### New Capabilities

- `workspace-content-search`: Server-side, bounded, root-confined search over file text content with case/word/regex interpretation and include/exclude pattern filtering, plus a verified multi-file replace operation guarded by per-file entity tags.
- `command-palette`: A global, keyboard-driven overlay launched with `Ctrl`/`Cmd+Shift+P` that runs commands from an extensible registry in command mode and falls back to filename search for un-prefixed queries.

### Modified Capabilities

- `file-explorer`: The "Filename search panel" requirement evolves into a VS Code-like workspace search view in the same registered Search surface — content search becomes the default mode with query toggles, include/exclude fields, file-grouped results, match-position navigation, a collapsible reviewed-replace UI, and a `Ctrl+Shift+F` shortcut; the existing filename substring/wildcard behavior is retained as a mode, and the requirement's "replace is not part of this capability" statement is removed.

## Impact

- Extends `src/file_service/` with content-search and replace service operations, DTOs, HTTP routes, and cursor handling, layered on the existing `FileService` root boundary introduced by `add-file-server-api` and extended by `support-file-name-wildcard-search`.
- Reworks `packages/app/src/components/filesystem/FileSearchPanel.tsx` and its API helpers, hotkey bindings, and sidebar registration; retains the folder-scope intent ("Find in Folder...") behavior for the filename mode.
- Adds a frontend command registry, palette overlay, and `Ctrl`/`Cmd+Shift+P` chord to the app shell; the initial registry seeds search- and navigation-oriented commands and is designed for later growth.
- Adds Rust unit/integration coverage for content matching, regex safety, binary and oversized file handling, pagination, replace verification, and error mapping; adds frontend tests for query-state, grouping, navigation, replace review, and accessibility of the new controls.
- No changes to `file_explorer` tree browsing, watch, upload/download, or editor save semantics beyond the search-surface requirement.
