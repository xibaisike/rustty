# Workspace File API

## Purpose

The workspace file API exposes a bounded, authenticated file service rooted at a configured workspace directory. All paths are resolved beneath that root; terminal `cwd` values are treated as UI navigation metadata only and are never used as an authorization boundary.

## Base path

All endpoints are mounted under:

- `{base_path}/api/files`

The server MUST expose the router only when `file_root` is configured.

## Core invariants

- `file_root` is the fixed security boundary for all operations.
- Every requested `path` is relative to `file_root`.
- Absolute paths, `..`, platform-prefixed paths, encoded traversal, and symlink escapes are rejected.
- `sessionId` may be included as UI metadata for explorer state, but it does not widen access.
- `cwd` may be used by the frontend to locate the active terminal directory within the workspace, but it must never be accepted by the server as a second root or as a permission grant.

## Common headers

### Required auth

- `Authorization: Basic ...` or configured auth mechanism as defined by the server's global auth policy.

### Optional browser origin enforcement

For file-modifying methods, the server MAY require origin validation when `Origin` is present and MUST reject mismatched browser origins.

## Error envelope

All API errors use the same structured shape:

```json
{
  "error": "not_found",
  "message": "The requested file was not found.",
  "path": "src/app.tsx"
}
```

Fields:

- `error`: stable machine-readable error code
- `message`: safe, non-sensitive human summary
- `path`: workspace-relative path when useful

## Endpoint: `GET /api/files/tree`

List the direct children of a directory.

### Query parameters

- `path` (optional): workspace-relative directory path, empty for the file root
- `limit` (optional): page size, server-enforced maximum
- `cursor` (optional): opaque continuation token
- `sessionId` (optional): terminal/session correlation id for UI state

### Success response

```json
{
  "path": "",
  "entries": [
    {
      "name": "src",
      "path": "src",
      "type": "directory",
      "size": null,
      "mtime": "2026-09-17T12:00:00Z"
    },
    {
      "name": "README.md",
      "path": "README.md",
      "type": "file",
      "size": 412,
      "mtime": "2026-09-17T12:00:00Z"
    }
  ],
  "nextCursor": "opaque-token"
}
```

### Behavior

- Returns only direct children.
- Sort order: directories first, then files, then by name.
- If there are more entries than the page limit, `nextCursor` is returned.
- Requests against a file return a structured path-type error.

## Endpoint: `GET /api/files/text`

Read a UTF-8 text file and return metadata plus an entity tag.

### Query parameters

- `path` (required): workspace-relative path to a regular text file
- `sessionId` (optional): terminal/session correlation id for UI state

### Success response

```json
{
  "path": "src/app.tsx",
  "content": "export const x = 1;\n",
  "encoding": "utf-8",
  "size": 19,
  "mtime": "2026-09-17T12:00:00Z",
  "etag": "sha256:abcd..."
}
```

### Rules

- The file MUST be a regular file.
- The file size MUST be within the configured text limit.
- Content MUST be valid UTF-8.
- The response MUST include an `etag` computed from the bytes returned.
- Oversized or non-UTF-8 files return a structured error and do not load the full content into memory.

## Endpoint: `PUT /api/files/text`

Save a UTF-8 text file atomically using optimistic concurrency.

### Query parameters

- `path` (required): workspace-relative path
- `sessionId` (optional): terminal/session correlation id for UI state

### Headers

- `If-Match: <etag>` (required)

### Request body

UTF-8 text content as the request body.

### Success response

```json
{
  "path": "src/app.tsx",
  "size": 20,
  "mtime": "2026-09-17T12:00:00Z",
  "etag": "sha256:efgh..."
}
```

### Rules

- If `If-Match` does not match the current file content, return `409 file_changed`.
- The server writes via temporary file + atomic rename.
- Partial writes are not exposed.
- The target file must exist before save; create-only semantics are not part of the initial contract.

## Endpoint: `PUT /api/files/upload`

Upload a single file stream to a workspace path.

### Query parameters

- `path` (required): destination workspace-relative path
- `sessionId` (optional): terminal/session correlation id for UI state

### Headers

- `If-None-Match: *` (optional): create-only semantics

### Request body

Raw file bytes stream.

### Success response

```json
{
  "path": "artifacts/build.tar.gz",
  "size": 4096,
  "mtime": "2026-09-17T12:00:00Z",
  "etag": "sha256:ijkl..."
}
```

### Rules

- Uploads are bounded by the configured upload limit.
- The server streams to a same-directory temporary file and renames atomically on success.
- If the destination already exists and create-only is requested, return a conflict.
- Interrupted uploads remove temporary data and leave no partial destination file behind.

## Endpoint: `GET /api/files/download`

Download a regular file.

### Query parameters

- `path` (required): workspace-relative file path
- `sessionId` (optional): terminal/session correlation id for UI state
- `range` (optional): single `bytes=start-end` range

### Success response

- `200 OK`: full file stream
- `206 Partial Content`: single valid byte range
- `Content-Type`: mime type or binary fallback
- `Content-Disposition`: safe attachment filename
- `ETag`: strong hash of the file payload

### Rules

- Supports either a full file or one satisfiable byte range.
- Multiple ranges are rejected.
- Unsatisfiable ranges return a structured range error.

## Navigation semantics for session cwd

The API does not use terminal cwd as an authorization root. Instead:

- The frontend MAY read the terminal's current `cwd` from OSC 7 parsing.
- The frontend MAY pass `sessionId` and `cwd` as navigation metadata to the explorer.
- The backend MUST resolve all `path` values against `file_root` only.
- If a terminal `cwd` is outside `file_root`, the explorer stays anchored to the configured root and indicates the scope mismatch without exposing host paths.

## Status codes

The API uses conventional HTTP status codes with structured error payloads.

- `200 OK` — success
- `206 Partial Content` — valid byte-range response
- `400 bad_request` — invalid query/path encoding
- `401 unauthorized` — invalid/missing credentials
- `403 forbidden` — cross-origin or authorization mismatch
- `404 not_found` — missing workspace entry
- `409 conflict` — entity tag mismatch or create-only collision
- `413 payload_too_large` — text or upload exceeds limits
- `416 range_not_satisfiable` — invalid or unsupported byte-range
- `500 internal_error` — unexpected server failure, hidden behind generic response

## Non-goals

This API intentionally does not include:

- recursive tree snapshots
- deletion, rename, move, copy
- directory creation
- archive extraction
- binary editing APIs
- search or watching
- resumable multi-part uploads
- arbitrary host filesystem selection via request-provided absolute paths
