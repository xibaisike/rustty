# Proposal

## Why

The workspace file API can list and transfer files, but a file explorer must poll to notice edits, creates, deletes, and renames made by terminal commands or other tools. A bounded, authenticated watch stream lets clients refresh affected tree nodes promptly without repeatedly rescanning the workspace.

## What Changes

- Add an authenticated workspace file watch endpoint under the existing conditional file API router.
- Stream workspace-relative file change events for a requested directory beneath the configured `file_root`.
- Support create, modify, delete, and rename-related events with enough path information for incremental tree refresh.
- Debounce/coalesce noisy native filesystem events and define overflow, disconnect, and reconnect behavior.
- Reject unsafe paths and symbolic-link escapes without exposing host absolute paths.
- Keep terminal `cwd` as frontend navigation metadata only; it does not change the watch root or authorization boundary.
- Keep content search, file-content diffs, persistent event history, and arbitrary host filesystem watching out of scope.

## Capabilities

### New Capabilities

- `workspace-file-watch`: Authenticated, bounded notifications for changes beneath a configured workspace file root.

### Modified Capabilities

None. The watch endpoint extends the in-flight file API implementation but does not modify a promoted main capability spec.

## Impact

- The Rust server gains a root-scoped filesystem watcher, event normalization, bounded buffering, and a streaming HTTP or WebSocket transport under `/api/files`.
- The existing file-service router and authentication/origin policy are reused; no new filesystem root or absolute-path request parameter is introduced.
- The frontend file explorer can refresh affected tree directories and reconcile missed events by issuing normal tree requests.
- Tests must cover disabled/configured roots, authentication, path confinement, event normalization, debounce/coalescing, buffer overflow, reconnect behavior, and platform-specific watcher behavior.
