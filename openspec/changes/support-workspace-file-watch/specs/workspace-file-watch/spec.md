# Spec Delta

## Purpose

Provide authenticated, bounded notifications for file-system changes beneath the configured workspace file root so clients can refresh file-tree views without repeatedly polling every directory.

## ADDED Requirements

### Requirement: Authenticated workspace watch
The server SHALL expose a file-watch endpoint only when the workspace file service is enabled and SHALL apply the same authentication policy and base-path routing as the other workspace file endpoints.

#### Scenario: Watch is disabled without a file root
- **WHEN** the server starts without a configured `file_root`
- **THEN** the watch endpoint is unavailable

#### Scenario: Authenticated client opens a watch
- **WHEN** an authenticated client requests a valid watch path
- **THEN** the server establishes a watch stream for that workspace-relative directory

#### Scenario: Unauthenticated watch is rejected
- **WHEN** authentication is configured and a client omits or supplies invalid credentials
- **THEN** the server rejects the request without starting filesystem observation

### Requirement: Excluded generated directories
The server SHALL NOT emit watch events for paths beneath directories named in a fixed exclusion set of build-artifact and dependency-cache directories (`node_modules`, `target`, `dist`, `.next`, `.nuxt`, `.turbo`, `.cache`, `.parcel-cache`, `.pnpm-store`, `coverage`, `__pycache__`). A directory explicitly requested as the watch path SHALL still be observed even when its name is in the exclusion set.

#### Scenario: Change inside an excluded directory
- **WHEN** a file beneath an excluded directory such as `node_modules` or `target` changes
- **THEN** the client receives no event for it and no resync signal is implied by its omission

#### Scenario: Excluded directory requested explicitly
- **WHEN** a client requests a directory whose name is in the exclusion set as the watch path
- **THEN** that directory itself is observed and its own change events are delivered

### Requirement: Shared native watchers
The server SHALL serve all concurrent connections watching the same canonical path from a single native watcher, and SHALL release that watcher when the last such connection closes. Each connection SHALL still receive its own session-stamped event stream and its own bounded queue.

#### Scenario: Two connections watch the same path
- **WHEN** two clients watch the same path
- **THEN** one native watcher serves both connections and each receives the events

#### Scenario: Last connection closes
- **WHEN** the last connection watching a path closes
- **THEN** the server releases the native watcher and its buffered event resources

### Requirement: Root-confined watch paths
The server SHALL resolve watch paths relative to the fixed configured `file_root` and SHALL reject absolute paths, traversal components, encoded traversal, platform path prefixes, and symbolic-link starting paths. Terminal `cwd` values SHALL NOT change the watch root or grant access outside `file_root`.

#### Scenario: Workspace-relative directory is watched
- **WHEN** a client requests a valid directory path beneath `file_root`
- **THEN** events are limited to that directory's permitted descendants

#### Scenario: Traversal watch path is rejected
- **WHEN** a client supplies an absolute path, parent component, platform prefix, or equivalent encoded traversal
- **THEN** the server rejects the request without observing any path outside `file_root`

#### Scenario: Terminal cwd is outside the root
- **WHEN** the frontend reports a terminal cwd outside `file_root`
- **THEN** the watch remains anchored to the configured workspace root or a valid in-root path and does not expose the external path

### Requirement: Normalized file change events
The watch stream SHALL emit workspace-relative events for relevant file and directory changes. Each event SHALL include an event kind and affected path, and rename events SHALL include the previous path when the underlying watcher provides it.

#### Scenario: File is created
- **WHEN** a regular file is created beneath a watched directory
- **THEN** the client receives a create event with the workspace-relative path

#### Scenario: File is modified
- **WHEN** a watched regular file changes
- **THEN** the client receives a modify event with the workspace-relative path

#### Scenario: File is deleted
- **WHEN** a watched file or directory is deleted
- **THEN** the client receives a delete event with the last known workspace-relative path

#### Scenario: File is renamed
- **WHEN** the underlying watcher reports a rename with both paths
- **THEN** the client receives one normalized rename event containing the old and new workspace-relative paths

#### Scenario: Symlink event is encountered
- **WHEN** a symbolic link is created or changed beneath the watched path
- **THEN** the server does not follow it or expose a path outside `file_root`; it may emit a safe path-local event for tree refresh

### Requirement: Bounded and recoverable delivery
The server SHALL coalesce duplicate or noisy native events within a bounded debounce interval, SHALL bound per-connection buffered events, and SHALL provide an explicit resynchronization signal when events cannot be delivered reliably.

#### Scenario: Duplicate native events are coalesced
- **WHEN** the operating system emits repeated equivalent events for one path within the debounce interval
- **THEN** the client receives a bounded coalesced notification rather than an unbounded duplicate sequence

#### Scenario: Event buffer overflows
- **WHEN** a connection's event buffer reaches its configured limit
- **THEN** the server emits a resync-required signal or closes the stream with a documented recoverable error

#### Scenario: Client reconnects after loss
- **WHEN** the client reconnects after a disconnect or resync-required signal
- **THEN** the client can issue a normal tree request to rebuild the affected directory state before relying on new events

### Requirement: Safe stream lifecycle
The server SHALL stop filesystem observation when the last client watching a path disconnects, SHALL avoid exposing host absolute paths or file contents, and SHALL report watcher failures as structured errors or explicit stream termination rather than silently claiming complete synchronization.

#### Scenario: Client disconnects
- **WHEN** the last watch connection for a path closes
- **THEN** the server releases the associated watcher and buffered event resources

#### Scenario: Watcher fails
- **WHEN** the operating system watcher reports an unrecoverable error
- **THEN** the stream terminates with a documented watcher error or resync-required signal and does not fabricate complete state

#### Scenario: Host paths remain private
- **WHEN** events or watcher failures are sent to the client
- **THEN** payloads and routine logs contain workspace-relative paths only and do not expose the configured absolute root
