## 1. Server cwd resolution contract

- [x] 1.1 Define an authenticated file-service navigation resolver that accepts an absolute cwd as metadata and returns `workspace root`, an in-root workspace-relative path, or `outside workspace`; verify root equality, nested paths, traversal, symlink, invalid-prefix, and outside-root cases with Rust service tests.
- [x] 1.2 Mount the resolver under the configured base path and file-service authentication boundary without changing tree, search, text, upload, download, or watch path contracts; verify routes remain absent when `file_root` is disabled and existing file API tests pass.
- [x] 1.3 Add typed frontend API helpers for the resolver response and verify malformed or failed responses surface an explicit error rather than becoming a permissive root fallback.

## 2. Shared active-session context

- [x] 2.1 Add a shared active-session model and hook controller that stores the active session id and latest cwd (and server-pushed metadata) per session, with actions for activation, cwd publication, and deletion; verify inactive-session updates are retained without changing the derived active navigation state.
- [x] 2.2 Expose the shared model to every panel and restored terminal widget (hook controller plus the non-hook module seam) before sidebar rendering and pane restoration; verify all panels and restored terminal widgets observe the same instance.
- [x] 2.3 Publish session selection and deletion through the context before opening/focusing or removing terminal widgets; verify switching and deleting sessions updates the active-session state deterministically.
- [x] 2.4 Pass terminal session identity into terminal widgets and publish status-bar cwd changes keyed by that identity; verify interleaved updates from multiple terminals do not overwrite one another.
- [x] 2.5 Publish the active session from terminal tab activation, not only from session-list selection, so a panel never keeps the previously activated session's cwd; verify the derivation follows the newest activated terminal tab across hosts and ignores non-terminal tabs.

## 3. Explorer alignment and fallback UI

- [x] 3.1 Resolve the active cwd through the navigation resolver and derive a navigation state for in-root, outside-root, and no-cwd cases; verify invalid or outside paths never become tree or watch request paths.
- [x] 3.2 Reset the explorer tree store and watch stream when the derived navigation root changes, then load/watch the new workspace-relative root; verify cached entries from the previous session are not displayed after switching.
- [x] 3.3 Render the exact `Current cwd is outside file_root` banner only for outside-root state and keep the fixed workspace root visible; verify no banner appears when there is no active cwd.
- [x] 3.4 Preserve manual refresh, selection, upload, search, editor opening, and live watch behavior relative to the selected navigation root; verify existing file-explorer unit tests remain green.

## 4. End-to-end verification

- [x] 4.1 Add component tests for shared active-session state transitions, terminal cwd publication, session switching/deletion, and outside-root fallback; verify the banner and root selection assertions.
- [x] 4.2 Extend file-explorer end-to-end coverage for an in-workspace active cwd, cwd changes, an outside cwd, returning to the fixed root, and switching sessions by terminal tab; verify the resolver and file API requests use only workspace-relative paths.
- [x] 4.3 Run the focused Rust and frontend test suites plus the file-explorer end-to-end suite; verify all pass and `openspec validate` reports the change artifacts as valid.
