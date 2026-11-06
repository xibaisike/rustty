# Design

## Context

See `proposal.md` for motivation and `specs/workspace-file-watch/spec.md` for observable behavior. The companion `add-file-server-api` change defines the optional fixed `file_root`, root-relative path validation, symbolic-link protections, authentication, reverse-proxy base paths, and structured file errors that this watch capability must reuse.

The frontend file explorer needs two complementary mechanisms:

- an initial or recovery `GET /api/files/tree` request
- a live stream that identifies directories whose cached contents may have changed

A watch stream is a notification channel, not a durable event log and not a replacement for authoritative tree reads.

## Goals / Non-Goals

**Goals:**

- Reuse the file API's fixed `file_root` and authentication boundary.
- Deliver normalized workspace-relative changes for a requested directory and its descendants.
- Keep watcher state, event queues, and debounce memory bounded per connection.
- Make dropped events and watcher failures explicit so the client can resynchronize.
- Support platform-specific native watcher behavior behind one stable event contract.

**Non-Goals:**

- Historical event replay or exactly-once delivery.
- File contents, diffs, search, or persistent indexing.
- Watching arbitrary absolute paths or following symbolic links outside the workspace.
- Treating terminal `cwd` as a server-side authorization or watcher root.

## Decisions

### 1. Use a streaming endpoint under the file router

Add `GET {base_path}/api/files/watch?path=&sessionId=` to the conditional file router. Use a long-lived streaming response with newline-delimited JSON events so the browser can consume events incrementally without requiring a separate protocol. Reuse the file router's authentication middleware; `sessionId` is correlation metadata only.

**Alternatives considered:**

- WebSocket-only watch transport: rejected for the initial contract because the existing file API is HTTP-based and a streaming response is sufficient for one-way notifications.
- Polling: rejected because it repeatedly scans unchanged directories and cannot provide prompt updates efficiently.
- Server-sent events: viable, but newline-delimited JSON keeps transport handling closer to the existing streaming APIs; the response will still send an explicit terminal error or resync event.

### 2. Keep tree reads authoritative

Events identify affected paths and event kinds, but clients must refresh the affected parent directory through `GET /tree` after create, delete, rename, resync, or uncertain metadata changes. The server does not promise a snapshot, event history, or exactly-once delivery.

**Alternatives considered:**

- Send complete directory snapshots: rejected because large directories and frequent edits make payloads unbounded.
- Maintain a durable server-side event log: rejected because it adds persistence, retention, and replay semantics outside the file API's initial needs.

### 3. Watch only root-confined paths and do not follow links

The requested path is parsed by the same root-scoped path service used by tree and file operations. The watcher is created only for a validated in-root directory. Events are normalized back to workspace-relative paths, and symlink entries are never used as traversal roots. If a native event cannot be mapped safely to a relative path, it is dropped and the client receives a resync-required signal.

**Alternatives considered:**

- Accept the terminal's absolute cwd as the watch path: rejected because cwd is client navigation state and may point outside `file_root`.
- Canonicalize and watch arbitrary descendants: rejected because canonicalization alone does not provide a stable authorization boundary during filesystem races.

### 4. Normalize and coalesce native events

Use a platform watcher abstraction selected during implementation. Convert native create, modify, remove, and rename notifications to a stable event shape containing `kind`, `path`, optional `oldPath`, and a resync indicator. Apply a short configurable debounce window and coalesce equivalent path events before enqueueing them.

Rename pairing is best effort: when the platform supplies both old and new paths, emit one rename event; otherwise emit remove/create or a resync-required event rather than inventing an old path.

**Alternatives considered:**

- Expose native event names directly: rejected because event taxonomies differ across platforms.
- Promise exact rename pairing: rejected because several platforms report rename sequences differently and some do not provide both paths.

### 5. Bound delivery and handle loss explicitly

Each connection has a maximum queue size and a maximum event payload size. When the queue overflows, discard pending detail and enqueue one resync-required event if possible; if that cannot be delivered, terminate the stream with a stable watcher-overflow error. A reconnecting client performs a tree read before treating subsequent events as current.

**Alternatives considered:**

- Unbounded queues: rejected because a slow browser could consume server memory indefinitely.
- Silently drop events: rejected because the file explorer would display stale state without knowing it needs a refresh.

### 6. Share one native watcher per watched path

Create watcher resources when the first connection for a canonical watch path is established and dispose them as soon as the last connection for that path disconnects. Concurrent connections to the same path share one native watcher; each connection keeps its own buffered queue and `sessionId` stamping.

**Alternatives considered:**

- One watcher per connection (initial design): rejected because native watcher cost is OS-side and does not shrink with connection count — on macOS each connection is a separate FSEventStream and fseventsd processes every volume event once per stream. The file explorer, the Git panel, and every duplicate browser tab watch overlapping roots, so per-connection watchers multiply fseventsd CPU for the same underlying changes.
- One process-wide watcher for all paths: rejected because it couples unrelated watch roots and makes per-path teardown and error isolation harder than a per-path registry.

### 7. Exclude generated build and dependency directories

Register the watch recursively at the requested directory and drop events whose workspace-relative path passes through a fixed exclusion set of build-artifact and dependency-cache directory names (`node_modules`, `target`, `dist`, `.next`, `.nuxt`, `.turbo`, `.cache`, `.parcel-cache`, `.pnpm-store`, `coverage`, `__pycache__`). A directory explicitly requested as the watch path is still observed even if its name is excluded.

**Rationale:** on macOS FSEvents is volume-scoped and recursive from each registered path, so per-directory registration lists were both expensive to match in `fseventsd` and unnecessary for filtering. A single recursive registration keeps the OS-side path list minimal, while filtering pruned subtrees in-process keeps client-visible events unchanged for source files and silent for build churn.

**Alternatives considered:**

- Registering one watch per subdirectory and skipping excluded names: rejected because the resulting path list scales with the tree — including the build directories the exclusion was meant to avoid — and fseventsd matches every volume event against every registered path.
- Surfacing pruned-directory events to clients: rejected because a `cargo build` would flood every connection with events no view needs.

## Risks / Trade-offs

- **[Native watcher events are platform-dependent]** -> Keep the public event contract stable, use best-effort rename pairing, and test supported platforms separately.
- **[Events can be lost during disconnects or overflow]** -> Emit resync-required and make `GET /tree` the authoritative recovery path.
- **[Recursive watches can consume OS watcher resources]** -> Bound the requested subtree, exclude generated build and dependency directories, share one native watcher per path, and fail explicitly when the watcher cannot be established.
- **[Pruned directories lose live updates]** -> A directory named in the exclusion set receives no events even when the client's view expands it; clients can still refresh it manually, and a directory explicitly requested as the watch root is always observed.
- **[Rapid changes can produce noisy event streams]** -> Debounce and coalesce equivalent path events while preserving a resync signal for uncertainty.
- **[Filesystem races can invalidate a path between event and refresh]** -> Treat events as hints and let the normal root-scoped tree API report current state.

## Migration Plan

1. Land the root-scoped file API and shared authentication from `add-file-server-api`.
2. Add the stable watch event model and service-level watcher adapter behind the conditional file router.
3. Add HTTP stream integration and frontend explorer consumption; initialize and recover the tree through normal tree requests.
4. Deploy with watching available only when `file_root` is configured.
5. Roll back by removing the watch route and frontend subscription; existing file operations remain available.
