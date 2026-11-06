## 1. Configuration and shared HTTP security

- [x] 1.1 Add the opt-in file root, text-size limit, and upload-size limit to `Config`, update desktop-mode construction with file access disabled, and verify CLI parsing plus `cargo check` succeed.
- [x] 1.2 Extract the existing Basic credential and trusted-proxy-header checks into reusable HTTP authentication logic, apply it consistently to session APIs, `/token`, and the WebSocket upgrade, and verify authenticated and unauthenticated route tests preserve intended behavior.
- [x] 1.3 Add same-origin validation for file-modifying requests while allowing authenticated non-browser requests without an `Origin` header, and verify matching, missing, and mismatched origin cases.
- [x] 1.4 Introduce a shared structured API error envelope and explicit status mappings, then verify responses never contain credentials or configured host absolute paths.

## 2. Root-scoped file service

- [x] 2.1 Add the filesystem and hashing dependencies needed for root-relative no-follow operations, streaming, temporary files, and SHA-256 entity tags, and verify dependency resolution and `cargo check`.
- [x] 2.2 Implement file-service startup validation and root capability initialization, including safe cleanup of only service-owned stale temporary files, and verify invalid roots fail startup while an omitted root leaves the service disabled.
- [x] 2.3 Implement normalized relative-path parsing and root-scoped entry resolution that rejects absolute paths, parent components, platform prefixes, encoded separator escapes, and symbolic links; verify unit tests cover traversal and link escape attempts.
- [x] 2.4 Implement common metadata conversion, safe relative-path reporting, entity-tag generation, temporary-file naming, permission preservation, and atomic replacement helpers; verify unit tests cover cleanup and replacement failures.

## 3. Directory and text operations

- [x] 3.1 Implement direct-child directory listing with directory-first name ordering, enforced page limits, and opaque continuation cursors; verify unit tests cover root/nested listings, empty directories, invalid cursor input, and continuation without duplicate entries.
- [x] 3.2 Implement bounded UTF-8 text reads that return content, metadata, encoding, and a strong entity tag; verify tests cover valid Unicode, non-UTF-8 data, non-files, missing files, and `limit + 1` oversized detection.
- [x] 3.3 Implement existing-file text saves requiring `If-Match`, current-content hash comparison, same-directory temporary writes, flush, permission preservation, and atomic replacement; verify tests cover successful save, stale entity tag, target type changes, write failure, and preservation of original content.

## 4. Binary transfer operations

- [x] 4.1 Implement create-only single-file uploads from a streamed HTTP body with incremental size enforcement and same-directory atomic publication; verify tests cover successful binary upload, existing destination conflict, missing parent, disconnect/write failure cleanup, and size-limit cleanup.
- [x] 4.2 Implement streamed downloads for regular files with media type, length, entity tag, safe `Content-Disposition`, and no full-file buffering; verify a large fixture is transferred byte-for-byte.
- [x] 4.3 Implement parsing and serving of one satisfiable `bytes` range, reject unsupported multiple or invalid ranges, and verify status, `Content-Range`, `Content-Length`, and response bytes for prefix, suffix, open-ended, and unsatisfiable cases.

## 5. HTTP routing and integration

- [x] 5.1 Add file API request/response DTOs and handlers for `GET /tree`, `GET|PUT /text`, `PUT /upload`, and `GET /download`, mapping every service failure to the structured error contract; verify handler-level response tests.
- [x] 5.2 Mount the file router beneath `{base_path}/api/files` only when a valid file root is configured and inject the shared `FileService` through application state; verify disabled, root-mounted, and reverse-proxy base-path routing.
- [x] 5.3 Add HTTP integration tests using temporary workspace roots for authenticated access, traversal encodings, symbolic links, pagination, text conflict handling, upload limits, complete downloads, and range downloads; verify the targeted integration suite passes.

## 6. Regression validation and documentation

- [ ] 6.1 Update existing session and WebSocket tests for shared authentication, and verify terminal/session behavior remains unchanged when authentication and file access are not configured.
- [x] 6.2 Document the new CLI options, secure opt-in behavior, endpoint contract, limits, concurrency preconditions, and initial non-goals in the project documentation, and verify examples respect `base_path` and use only relative workspace paths.
- [ ] 6.3 Run formatting, the Rust test suite, targeted frontend API tests affected by authentication, and `cargo clippy` with repository-standard flags; resolve regressions introduced by this change and record any platform-specific filesystem test exclusions.
