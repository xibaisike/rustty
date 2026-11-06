# Proposal

## Why

The terminal currently exposes Git only through command output, making it difficult to scan changed files, compare revisions, inspect branches, or manage stashes while working in a session. A bounded Git visual manager will provide a GitLens-like workspace view that stays tied to the active session's working directory and refreshes when the planned workspace watcher reports relevant changes.

## What Changes

- Add an authenticated Git API rooted at the active terminal session's cwd, resolving its containing repository without allowing access outside the configured `file_root`.
- Add a Changes view with list and tree presentations for staged, unstaged, and untracked files.
- Add a Branches view showing local and remote branches plus commit counts and ahead/behind information where available.
- Add a Stashes view for listing stash entries and inspecting their changes; use gitoxide where supported and a constrained `git` shell fallback for unsupported stash write operations.
- Add file diff retrieval and a frontend diff viewer supporting inline and side-by-side layouts.
- Use gitoxide as the primary Git implementation for repository discovery, status, history, branch data, and diff data; use the shell fallback only for explicitly unsupported operations.
- Refresh Git data after relevant workspace watcher events from `support-workspace-file-watch`, while keeping normal Git API reads authoritative.
- Reject cwd values outside `file_root`, traversal and symlink escapes, unavailable repositories, and requests that would expose host absolute paths.
- Keep branch switching, commits, pushes, pulls, merges, rebases, remote configuration, and arbitrary repository access out of scope.

## Capabilities

### New Capabilities

- `git-visual-manager`: Session-scoped Git repository discovery, changes, branches, stashes, diffs, and their visual presentation.

### Modified Capabilities

None.

## Impact

- The Rust server gains a Git service and authenticated HTTP endpoints for repository metadata, status, branches, stashes, and diffs.
- `Cargo.toml` gains gitoxide dependencies and the implementation must preserve a narrowly scoped shell fallback for unsupported stash operations.
- The frontend gains a Git sidebar/activity-bar panel, changes/branches/stashes views, refresh handling, and inline or side-by-side diff rendering.
- The Git service depends on `add-file-server-api` for the configured `file_root` and path/authentication boundary, and on `support-workspace-file-watch` for change notifications.
- Tests must cover repository confinement, non-repository sessions, status grouping, branch commit counts, stash fallback errors, diff modes, watcher-triggered refresh, and disabled or unavailable Git environments.
