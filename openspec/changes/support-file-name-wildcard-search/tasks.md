## 1. Prerequisite and shared matching

- [x] 1.1 Land or apply the `add-file-server-api` change and verify the root-scoped `FileService`, structured file errors, authenticated conditional file router, and file metadata DTOs are available for extension.
- [x] 1.2 Confirm the search change is layered on the same fixed `file_root` boundary and not a second root; verify the root-scoped path rules remain unchanged for file search.
- [x] 1.3 Extract the existing session-name matching behavior into a reusable compiled matcher that treats plain text as a case-sensitive substring and expands only `*` and `?`; verify existing session tests plus new literal-metacharacter, anchoring, Unicode, and empty-input unit tests pass.

## 2. Search traversal and cursors

- [x] 2.1 Define validated search inputs and response models, including default and maximum result limits, a per-request traversal budget, explicit completion state, and workspace-relative result metadata; verify serialization and limit-clamping tests using the shared file API contract.
- [x] 2.2 Implement a versioned, size-bounded, URL-safe continuation cursor containing only validated relative traversal state and bound search parameters; verify round-trip, malformed, oversized, unsupported-version, and query/path-mismatch tests.
- [x] 2.3 Implement deterministic iterative depth-first traversal in `FileService` using root-relative no-follow operations, sorted directory entries, regular-file basename matching, and symbolic-link skipping; verify tests cover root and subdirectory searches, basename-only matching, nested order, unsupported entry types, and no link traversal.
- [x] 2.4 Stop traversal at the result limit or examined-entry budget and resume from the cursor without intentional duplication; verify multi-page, sparse-match, zero-match, deep-tree, and traversal-budget continuation tests.
- [x] 2.5 Map missing, non-directory, invalid, symbolic-link, permission, and I/O failures to the shared file API errors without host-path disclosure; verify service tests assert explicit failures rather than successful empty results.

## 3. HTTP API integration

- [x] 3.1 Add the `GET /api/files/search` handler for `name`, optional `path`, optional `limit`, and optional `cursor`, returning `files`, `complete`, and optional `nextCursor`; verify handler tests cover valid substring and wildcard requests plus empty-query and invalid-cursor errors while preserving the file API's root-relative path contract.
- [x] 3.2 Mount the search route under `{base_path}/api/files` only when the workspace file API is enabled and protect it with the existing authentication policy; verify disabled, authenticated, unauthenticated, and reverse-proxy base-path integration cases.
- [x] 3.3 Add HTTP integration fixtures for nested files, wildcard metacharacters, encoded traversal attempts, symbolic links, pagination, traversal-budget continuation, concurrent tree changes, and inaccessible directories; verify response ordering, metadata, completion state, and structured error bodies.

## 4. Documentation and regression validation

- [x] 4.1 Document the filename-search endpoint, query semantics, wildcard syntax, pagination cursor, completion flag, security boundary, and non-goals, and verify examples use workspace-relative paths and the configured `base_path`.
- [x] 4.2 Run repository formatting, targeted matcher/file-service/HTTP tests, the complete Rust test suite, `cargo check`, and repository-standard `cargo clippy`; resolve only regressions introduced by this change and record any platform-specific filesystem test exclusions.
