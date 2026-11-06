# Tasks

## 1. Prerequisites and Git service foundation

- [x] 1.1 Verify the `add-file-server-api` root confinement, shared authentication, structured errors, and `support-workspace-file-watch` event stream are available to extend; verify their targeted Rust and frontend tests pass before adding Git behavior.
- [x] 1.2 Add pinned gitoxide dependencies and a `git_service` module boundary without exposing gitoxide types outside the service; verify `cargo check` succeeds on the supported targets.
- [x] 1.3 Define bounded repository-relative DTOs and stable error codes for repository context, changes, branches, stashes, diffs, unavailable capabilities, and truncation; verify serialization tests contain no canonical host paths.
- [x] 1.4 Implement repository resolution from a validated session cwd under `file_root`, including containing-repository discovery and a distinct not-a-repository result; verify service tests reject outside-root cwd values, traversal, platform-prefixed paths, and symlink escapes before repository inspection.

## 2. Repository changes and branches

- [x] 2.1 Implement gitoxide-backed status collection for staged, unstaged, and untracked files with repository-relative paths and multi-state entries; verify temporary-repository tests cover each state, mixed index/worktree changes, and a clean repository.
- [x] 2.2 Add deterministic status response bounds and truncation metadata so large repositories cannot produce unbounded responses; verify limit-boundary tests preserve ordering and report truncation explicitly.
- [x] 2.3 Implement local and remote branch enumeration with current-branch and commit identifiers; verify tests cover attached HEAD, detached HEAD, local branches, remote-tracking branches, and repositories without remotes.
- [x] 2.4 Compute reachable commit counts and upstream or comparison-reference ahead/behind values where available, returning explicit unavailable values otherwise; verify diverged, ahead-only, behind-only, and no-comparison-reference histories.

## 3. Stashes and structured diffs

- [x] 3.1 Implement newest-first stash enumeration with stable identifiers, messages, available creation metadata, and bounded results; verify repositories with zero and multiple stash entries return explicit empty or ordered states.
- [x] 3.2 Implement stash-entry inspection with repository-relative changed-file metadata and structured diff hunks; verify tests select entries by stable identifier and reject missing or malformed identifiers without exposing absolute paths.
- [x] 3.3 Implement changed-file diff retrieval for staged, unstaged, untracked, and stashed files, normalizing hunks and line states for client rendering; verify text fixtures cover additions, deletions, context, renames where available, and files with no trailing newline.
- [x] 3.4 Detect binary, oversized, and otherwise unavailable diffs, enforce payload limits, and return explicit binary, truncated, or unavailable states; verify test fixtures never decode or corrupt binary content.
- [x] 3.5 Add the narrowly scoped argument-based `git` process adapter for stash writes unsupported by gitoxide, with an explicit operation allowlist, validated repository cwd, bounded output, and timeout; verify tests cover success, non-zero exit, timeout, missing executable, and confirm unsupported requests do not mutate repository state.

## 4. Authenticated Git HTTP API

- [x] 4.1 Add request validation and handlers for repository context, changes, branches, stashes, and selected changed-file or stash diffs under `{base_path}/api/git`; verify handler tests map service results and failures to stable status codes and structured error bodies.
- [x] 4.2 Mount Git routes only when `file_root` is configured and protect every route with the existing authentication policy; verify disabled, authenticated, unauthenticated, and reverse-proxy base-path route tests.
- [x] 4.3 Add the constrained stash-operation handler backed only by the approved service adapter, then trigger authoritative repository reads after success; verify malformed, unavailable, and failed fallback requests return capability or process errors without partial state changes.
- [x] 4.4 Add HTTP integration fixtures for nested repositories, non-repository cwd values, outside-root repositories, traversal encodings, symlink escapes, status groups, branch comparisons, stashes, and bounded diffs; verify responses expose repository-relative data only.

## 5. Frontend Git data layer

- [x] 5.1 Define frontend Git DTOs and API clients for repository context, changes, branches, stashes, diffs, and stash operations using the configured base path and abort signals; verify unit tests parse success, explicit unavailable states, and structured API errors.
- [x] 5.2 Build a reusable authoritative Git query state for the active session cwd with cancellation and stale-response protection; verify lifecycle tests discard responses from the previous cwd and distinguish loading, unavailable, not-a-repository, empty, and error states.
- [x] 5.3 Implement deterministic conversion of flat change paths into list and directory-tree presentations while preserving every file state; verify unit tests cover nested paths, shared directories, multi-state files, and presentation toggling.
- [x] 5.4 Implement inline-row and aligned side-by-side row derivation from normalized diff hunks; verify unit tests preserve old/new line numbers, context, insertions, deletions, empty sides, and no-newline markers.

## 6. Git panel and diff experience

- [x] 6.1 Register one Git sidebar panel through `SidebarRegistry` with the canonical icon library and active-session context; verify activity-bar tests show one accessible Git control in registration order without changing existing panel behavior.
- [x] 6.2 Build compact Changes, Branches, and Stashes views with accessible internal navigation and explicit clean, empty, loading, unavailable, not-a-repository, and error states; verify component tests cover each state and keyboard-accessible view selection.
- [x] 6.3 Render changed files in selectable list and tree modes with staged, unstaged, and untracked state indicators; verify component tests preserve selection and state labels across presentation changes.
- [x] 6.4 Render local and remote branch rows with current-branch, commit, reachable-count, and ahead/behind information, including explicit unavailable values; verify component tests cover detached HEAD and missing upstream data.
- [x] 6.5 Render newest-first stash entries and their changed files, and expose only the supported stash commands with disabled or capability-error handling when fallback support is unavailable; verify component tests cover empty, populated, success, and failed-operation states.
- [x] 6.6 Open selected file and stash diffs in the existing dock content region and provide an inline or side-by-side segmented control; verify component tests render text hunks correctly and show binary, oversized, truncated, and unavailable states without raw HTML injection.
- [x] 6.7 Add responsive styling for dense Git navigation and readable inline or side-by-side diffs without nested cards or overlapping controls; verify Playwright screenshots at desktop and mobile widths show usable scrolling, text containment, and unchanged terminal layout.

## 7. Refresh synchronization

- [x] 7.1 Subscribe the Git panel to relevant create, modify, delete, rename, watcher-error, and resync-required workspace events and invalidate affected Git queries instead of mutating cached Git state; verify lifecycle tests coalesce event bursts and perform fresh authoritative reads.
- [x] 7.2 Discard repository state and refetch context when the active session or its cwd changes, and refresh after completed stash operations; verify integration tests prevent data from the previous repository appearing during transitions.
- [x] 7.3 Keep manual refresh available when the watcher is disabled or disconnected and surface refresh failures without discarding the last valid result; verify component tests cover manual recovery and watcher-unavailable behavior.

## 8. End-to-end validation and documentation

- [x] 8.1 Add Playwright coverage for opening the Git panel, clean and changed repositories, list/tree changes, branch and stash inspection, inline/side-by-side diffs, cwd switching, watcher-triggered refresh, and unavailable Git environments; verify the focused Git visual-manager suite passes.
- [x] 8.2 Document the Git panel, opt-in `file_root` dependency, authenticated API resources, limits, gitoxide-first implementation, constrained Git executable fallback, and excluded write workflows; verify examples use only session and repository-relative identifiers.
- [x] 8.3 Run Rust formatting, `cargo test`, repository-standard `cargo clippy`, frontend formatting, type checking, Vitest, production build, and the focused Playwright suite; resolve regressions introduced by this change and record any platform-specific fallback exclusions.
