## Context

See `proposal.md` for motivation and `specs/workspace-file-api/spec.md` for observable behavior.

The Rust server uses Axum 0.7 with a single `AppState`. Session REST routes are defined in `src/api.rs`; WebSocket, token, index, and static-file handlers are assembled in `src/lib.rs`. Authentication is currently duplicated across the WebSocket upgrade and WebSocket initialization, while session REST routes have no shared authentication middleware. Static serving uses string path concatenation and a `..` substring check, which is not sufficient for a writable filesystem API.

The application supports a reverse-proxy base path and a bundled Tauri desktop mode. `--cwd` currently controls only the PTY child process working directory and must not implicitly become a remotely writable filesystem root. Session cwd is treated as UI navigation state for the file explorer: it may be used to open or focus the current directory inside the configured file root, but never to widen the file service boundary or authorize access outside that root.

## Goals / Non-Goals

**Goals:**

- Establish one file-service boundary that every list, read, save, upload, and download operation must pass through.
- Keep memory use bounded for uploads, downloads, oversized text checks, and large directories.
- Prevent traversal and symbolic-link races rather than relying only on lexical path checks.
- Preserve existing terminal behavior while making authentication reusable across sensitive HTTP and WebSocket routes.
- Make write failures and concurrent edits explicit and recoverable.

**Non-Goals:**

- A file-tree or text-editor user interface.
- General host filesystem access or selection of arbitrary roots per HTTP request.
- File deletion, rename, move, copy, directory creation, archive extraction, binary editing, search, or change notifications.
- Multi-range download responses or resumable/chunk-session uploads.
- Compatibility guarantees for the current unauthenticated session API when authentication is configured; protecting it is an intentional security correction.

## Decisions

### 1. Use a separate opt-in file root

Add `file_root: Option<PathBuf>` to server configuration and a `--file-root <PATH>` CLI option. Add configurable text and upload limits with conservative defaults of 2 MiB and 100 MiB. The server validates and opens the root during startup; an invalid configured root is a startup error. If no root is configured, the file router is not mounted.

The file-service root remains fixed for the entire process lifetime. A session's current working directory is only a navigation hint for the client UI: when it falls within the configured root, the explorer can auto-focus that directory; when it falls outside, the explorer stays anchored to the file root and indicates that the terminal cwd is outside the workspace. `cwd` never becomes a second root or a permission grant.

Desktop mode supplies no file root initially, so it does not silently expose the process directory. A later UI can explicitly select and pass a workspace.

**Alternatives considered:**

- Reuse `--cwd`: rejected because PTY execution location and remotely accessible file scope are independent security decisions.
- Default to the process current directory: rejected because enabling the server would unexpectedly expose files.
- Accept absolute paths in each request: rejected because it removes a stable authorization boundary.
- Treat session cwd as a second root: rejected because it makes the file API depend on terminal state and undermines the fixed workspace boundary.

### 2. Route all operations through a root-scoped `FileService`

Introduce a `FileService` held as `Option<Arc<FileService>>` in `AppState`. HTTP handlers perform transport parsing and map service errors to responses; they do not join or directly open client paths.

The service accepts normalized relative path components only. It rejects empty components where ambiguous, `.`/`..`, absolute roots, Windows prefixes, NUL bytes, and separator variants before filesystem access. Operations are performed relative to an already-open root directory and reject symbolic links for every traversed component and final entry.

Prefer a capability-oriented directory API that supports relative, no-follow operations. If the selected crate cannot provide race-resistant no-follow traversal on every supported platform, document the platform limitation and keep the conservative behavior of rejecting links rather than falling back to string concatenation.

**Alternatives considered:**

- `root.join(path).canonicalize()` followed by a prefix test: rejected as the sole defense because an attacker can replace components between validation and use.
- Reusing the static-file handler: rejected because its checks and full-buffer reads do not satisfy writable API requirements.

### 3. Use explicit resource endpoints with query paths

Mount the router beneath `{base_path}/api/files`:

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/tree?path=&limit=&cursor=` | List direct directory children |
| `GET` | `/text?path=` | Read bounded UTF-8 text and metadata |
| `PUT` | `/text?path=` | Save an existing text file with `If-Match` |
| `PUT` | `/upload?path=` | Stream one file upload; `If-None-Match: *` means create-only |
| `GET` | `/download?path=` | Stream a file, including a single byte range |

Paths remain workspace-relative and are carried in query parameters instead of wildcard route segments, avoiding ambiguity for nested paths, Unicode, spaces, and encoded separators. `path` is always resolved against the fixed `file_root`; a terminal session `cwd` may be included as optional UI metadata for navigation and is never used as an authorization input. The API contract includes `sessionId` when the client needs to correlate a file-tree view to the terminal that produced the cwd, but the server still enforces the same root-scoped path validation for every request. JSON field names follow the existing API's camel-case convention where exposed to clients.

Directory listing sorts directories before files and names within each group. The cursor is opaque and carries enough information to continue after the last returned sort key; clients must treat a changed directory between pages as eventually consistent rather than a snapshot.

**Alternatives considered:**

- One polymorphic `/files/*path` endpoint: rejected because method and response semantics become difficult to validate and document.
- Fully recursive tree responses: rejected because a large or cyclic-looking hierarchy can create unbounded latency and payload size.
- Multipart multi-file uploads: deferred; one raw streamed body per target is simpler to bound, retry, and report.

### 4. Consolidate authentication and origin checks

Create shared request authentication logic used by protected REST routes, `/token`, and the WebSocket upgrade. It supports the existing Basic credential and configured trusted-proxy header. Authentication configuration is evaluated consistently before handlers access state.

Apply the middleware to `/api/sessions`, `/api/files/*`, `/token`, and `/ws`. Preserve the WebSocket protocol-level token check as defense in depth and compatibility with the existing client handshake. File-modifying methods additionally require a matching `Origin` and `Host`; when deployments legitimately omit `Origin` for non-browser clients, authenticated requests without the header remain allowed, while a present mismatched origin is rejected.

The static application shell remains reachable according to existing behavior. Errors do not echo credentials.

**Alternatives considered:**

- Protect only file routes: rejected because session mutation and token disclosure would remain inconsistent under the same configured credential.
- Use the WebSocket token as a bearer token for REST: rejected because `/token` currently returns the encoded Basic credential and is not an independent scoped session token.
- Require origin for every write regardless of client: rejected because it would break authenticated CLI/API clients that do not send browser origin headers.

### 5. Use content hashes for optimistic concurrency

Text reads calculate a strong SHA-256 entity tag while reading the bounded file. Text saves require `If-Match`; immediately before replacement the service reads and hashes the current bounded file through the root-scoped path. A mismatch returns `409 file_changed` without writing.

The replacement is written to a uniquely named temporary file in the destination directory, flushed, assigned the destination's existing permissions where supported, and atomically renamed over the destination. Temporary names are internal and never accepted from clients. Cleanup runs on every error path.

This is optimistic concurrency, not a cross-process lock. A final no-follow identity check and same-directory atomic replacement minimize the remaining race window; callers receive an explicit error if the target changes type or disappears.

**Alternatives considered:**

- Modification timestamps: rejected because their resolution and update behavior are not reliable enough for conflict detection.
- Server-side edit sessions or locks: rejected as unnecessary state and poor interoperability with terminal editors.
- Blind overwrite: rejected because it silently loses external changes.

### 6. Stream binary transfers and bound text operations

Uploads read body frames incrementally, count bytes, and stop once the configured limit is exceeded. They write to a same-directory temporary file and publish via atomic rename only after successful completion. Create-only upload is the initial contract; replacement is available only when a future explicit precondition is defined.

Downloads open a regular file through `FileService`, derive metadata before responding, and stream the selected range. The initial implementation supports no range or one valid `bytes` range; multiple ranges return an error. `Content-Disposition` uses standards-compliant encoding and sanitized fallback names.

Text reads inspect metadata before allocation, read at most `limit + 1`, validate UTF-8, and hash the same bytes returned. Text saves reject oversized request bodies before writing.

### 7. Use a stable API error envelope

Define a shared serializable error body containing a stable `error` code, a non-sensitive message, and the workspace-relative path when useful. Map invalid input, authentication, conflict, size, media, range, path-type, not-found, and permission failures to explicit HTTP status codes. Unexpected I/O errors are logged with internal context but return a generic response.

Do not turn filesystem errors into successful empty results. Routine logs record operation, outcome, peer context where available, and relative path, but never file content, authorization values, or the configured absolute root.

### 8. Test through both service and HTTP boundaries

Unit tests cover relative-path parsing, link rejection, atomic-write cleanup, content hashing, range parsing, and pagination cursors. HTTP integration tests use temporary roots and exercise base-path mounting, disabled behavior, authentication, traversal encodings, listing, text conflicts, upload interruption/limits, and complete/ranged downloads.

Platform-specific link and atomic-replacement tests are conditionally compiled where filesystem semantics differ. Existing session and WebSocket tests are updated to prove behavior is unchanged without authentication and consistently protected when authentication is configured.

## Risks / Trade-offs

- **[Cross-platform no-follow behavior differs]** -> Use root-relative filesystem primitives, isolate platform-specific code, and run link-escape tests on supported CI platforms.
- **[Hashing adds I/O before every text save]** -> Keep text editing size-bounded; correctness is preferred over timestamp-based shortcuts.
- **[Directory contents can change during pagination]** -> Define cursors as continuation aids rather than snapshot guarantees and avoid unstable numeric offsets.
- **[Atomic rename and durability guarantees vary by filesystem]** -> Use same-directory temporary files, flush before rename, report failures explicitly, and document that remote filesystems may provide weaker durability.
- **[Protecting existing session APIs can affect authenticated deployments]** -> Keep unauthenticated deployments behaviorally unchanged and add coverage for browser Basic-auth and trusted-proxy configurations.
- **[Temporary files can survive process termination]** -> Use an identifiable private naming convention and remove stale temporary files under the root during service initialization without touching unrelated files.

## Migration Plan

1. Add configuration and initialize the optional service without mounting routes when disabled.
2. Introduce shared authentication and verify existing unauthenticated and authenticated terminal flows.
3. Mount and test file routes only when a valid root is configured.
4. Update desktop configuration construction with the new fields while keeping file access disabled.
5. Roll back by removing `--file-root` from deployment configuration; file endpoints then disappear while terminal service remains available.
