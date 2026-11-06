# Tasks

## 1. File-service watcher foundation

- [x] 1.1 Land or apply `add-file-server-api` first and verify the fixed `file_root`, root-relative path validation, authentication middleware, shared errors, and tree DTOs are available to extend.
- [x] 1.2 Add watcher configuration defaults and bounded per-connection limits, then verify startup preserves disabled behavior when no `file_root` is configured.
- [x] 1.3 Define the stable event model for create, modify, delete, rename, resync-required, and watcher-error events, then verify serialization contains workspace-relative paths only.

## 2. Root-scoped event production

- [x] 2.1 Implement validated watch-path setup using the existing file-service boundary and no-follow rules, then verify absolute paths, traversal, symlink roots, and out-of-root cwd values are rejected or ignored.
- [x] 2.2 Add the platform watcher adapter and normalize native events into the stable event model, then verify create, modify, delete, and best-effort rename behavior with temporary-directory tests.
- [x] 2.3 Add debounce and duplicate-event coalescing, then verify rapid repeated native events produce bounded notifications without losing the affected path or requiring an unnecessary full resync.
- [x] 2.4 Add bounded event buffering and overflow handling, then verify slow consumers receive a resync-required signal or a documented watcher-overflow termination.
- [x] 2.5 Tie watcher lifetime to the client stream and cleanup on disconnect or failure, then verify no watcher or event queue remains after stream termination.

## 3. HTTP stream integration

- [x] 3.1 Add `GET {base_path}/api/files/watch` with workspace-relative `path` and optional `sessionId`, then verify the route is absent without `file_root` and inherits the existing authentication policy.
- [x] 3.2 Stream newline-delimited JSON events and structured watcher failures, then verify clients can parse events incrementally and no host absolute paths or file contents appear in payloads.
- [x] 3.3 Add HTTP integration coverage for base paths, authentication failures, invalid paths, symlink boundaries, disconnect cleanup, event delivery, overflow, and watcher errors.

## 4. Frontend explorer synchronization

- [x] 4.1 Add a file-watch client for the explorer panel and connect it to the active workspace-relative directory, then verify it sends no absolute cwd as an API path.
- [x] 4.2 Refresh only affected tree directories after create, modify, delete, or rename events, then verify the tree converges through normal `GET /api/files/tree` requests.
- [x] 4.3 Handle resync-required, stream errors, reconnects, and terminal cwd changes, then verify the explorer rebuilds authoritative state before applying new events.
- [x] 4.4 Register the explorer entry through the existing sidebar/activity-bar mechanism, then verify the panel remains usable when the watch endpoint is disabled or unavailable.

## 5. Regression validation

- [x] 5.1 Run watcher unit tests across supported platforms and record conditional filesystem-test limitations, verifying no-follow and rename behavior where available.
- [x] 5.2 Run targeted Rust and frontend tests plus repository formatting, `cargo check`, and standard lint commands, verifying existing file API, terminal, and sidebar behavior remains unchanged.
