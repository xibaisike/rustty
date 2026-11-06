# Proposal

## Why

Users can open multiple terminal sessions, but the session UI does not show which processes each session has started or which services those processes are listening on. A read-only process and port view would make session activity observable without requiring users to inspect terminal output or run host commands manually.

## What Changes

- Add a session-scoped process and port API protected by the existing authentication middleware.
- Track the PTY root process for each session and enumerate its descendant processes.
- Show process metadata grouped by session, including PID, parent PID, command, state, and working directory where available.
- Discover and show only TCP and UDP listening ports owned by processes in each session's process tree.
- Contribute `Processes` and `Ports` sections to the right-rail Info panel introduced by `add-right-panel` (registered through its section registry), scoped to the active terminal session rather than grouped across all sessions. This replaces the earlier plan of a standalone `Processes` activity-bar panel beside Sessions, Files, and Search.
- Refresh process and port data automatically every three seconds while the sections are mounted, retaining the last successful result when a refresh fails.
- Represent sessions whose PTY has not started as `Not started` and keep the panel read-only.
- Exclude process termination, port forwarding, arbitrary host PID lookup, and opening services in a browser.

## Capabilities

### New Capabilities

- `process-port-panel`: Observe session-owned process trees and their TCP/UDP listening ports through an authenticated API and sidebar panel.

### Modified Capabilities

None.

## Impact

- Rust session and PTY state must retain the root process identifier and expose process discovery data.
- The server gains authenticated read-only process and port endpoints backed by Linux process and socket inspection.
- The React session shell gains Processes and Ports Info-panel sections with polling, loading, empty, unavailable, and refresh-error states; this change's frontend depends on `add-right-panel` for the Info panel and its section registry.
- Tests must cover process-tree confinement to sessions, listener filtering, not-started sessions, API authentication, polling behavior, and failure retention.