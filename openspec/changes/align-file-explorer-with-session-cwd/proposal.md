## Why

The file explorer is currently fixed at the configured file-service root even when a user activates a terminal session in a nested working directory. This makes the explorer lose the context the user is actively working in, while a session whose cwd is outside `file_root` has no clear explanation for why the explorer cannot follow it. Shared UI state is needed so terminal widgets, the session list, and the file explorer consistently agree on the active session and its cwd.

## What Changes

- Track the active terminal session and its latest cwd in one shared active-session model available to terminal, session-list, and file-explorer widgets.
- When the active session cwd is inside `file_root`, open the explorer at that workspace-relative directory and refresh its tree/watch scope accordingly.
- When the active session cwd is outside `file_root`, keep the explorer anchored to the fixed `file_root` and show a visible banner: `Current cwd is outside file_root`.
- Preserve the fixed server-side `file_root` authorization boundary; session cwd remains navigation state and never widens file access.
- Define reset behavior when no session is active or the active session has not reported a cwd.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `file-explorer`: align the explorer’s displayed root with the active session cwd when it is within the configured workspace, and explain the fixed-root fallback when it is outside.

## Impact

- Frontend session and terminal state management, including the shared active-session model and its hook controller.
- File explorer tree initialization, path normalization, watch lifecycle, and outside-workspace banner rendering.
- Existing file-explorer tests and end-to-end coverage for session activation, cwd changes, in-root navigation, and outside-root fallback.
- Add a navigation-only, authenticated resolver operation for mapping an absolute session cwd to a workspace-relative path; do not change filesystem authorization or allow absolute paths in file operations.
