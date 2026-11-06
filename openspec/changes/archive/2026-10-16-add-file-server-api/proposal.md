## Why

The server exposes terminal sessions but has no bounded way for the web client to browse or manage files associated with a workspace. Adding a file service enables a directory tree, uploads, downloads, and text editing while preventing the terminal server from becoming an unrestricted remote filesystem endpoint.

## What Changes

- Add an opt-in file service rooted at an explicitly configured directory; when no file root is configured, file endpoints are unavailable.
- Add HTTP APIs for paginated directory listing, UTF-8 text reads, conflict-safe text saves, streamed single-file uploads, and streamed downloads with byte-range support.
- Constrain every file operation to the configured root, reject unsafe paths and symbolic-link traversal, and avoid exposing host absolute paths.
- Apply consistent HTTP authentication and origin protections to sensitive API and WebSocket routes.
- Add structured file API errors, configurable text/upload size limits, atomic writes, and cleanup of interrupted uploads.
- Keep deletion, rename/move/copy, directory creation, archive extraction, binary editing, search, and filesystem watching out of the initial scope.

## Capabilities

### New Capabilities

- `workspace-file-api`: Securely browse, upload, download, read, and save files beneath a configured workspace root.

### Modified Capabilities

None.

## Impact

- Server configuration and desktop startup configuration gain file-service settings.
- Axum routing and application state gain authenticated file endpoints and a shared file service.
- Existing authentication handling around `/api`, `/token`, and `/ws` is consolidated so file operations are not exposed without the configured protection.
- New filesystem, streaming, hashing, and HTTP integration tests are required, including traversal, symbolic-link, upload-limit, range-download, and concurrent-edit cases.
- The web client can consume the API later; this change defines and implements the server capability without adding the file-tree user interface.
