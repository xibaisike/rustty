## Why

The planned workspace file API can browse one directory at a time but explicitly excludes search, forcing clients to crawl the tree to locate a file. A server-side, bounded filename search will let clients find workspace files efficiently while preserving the fixed `file_root` security boundary introduced by the in-flight file-service change.

## What Changes

- Add an authenticated workspace file search endpoint that recursively finds regular files beneath the configured `file_root` or a requested subdirectory within that root.
- Support plain filename queries as substring matches and wildcard queries using `*` and `?`, consistent with the existing session-name filtering behavior.
- Return workspace-relative file metadata through bounded, paginated results with deterministic ordering.
- Reuse the workspace file API's root-scoped traversal, symbolic-link protections, error envelope, and host-path disclosure safeguards rather than introducing a second filesystem boundary.
- Keep content search, regular-expression syntax, fuzzy matching, and filesystem indexing out of scope.

## Capabilities

### New Capabilities

- `workspace-file-search`: Search regular workspace files by filename substring or wildcard pattern within the configured file-service root.

### Modified Capabilities

None.

## Impact

- Extends the in-flight `add-file-server-api` work with a search route, request/response DTOs, and root-scoped recursive traversal in the file service.
- Adds unit and HTTP integration coverage for matching semantics, pagination, traversal boundaries, symbolic links, inaccessible entries, and large directory trees.
- Exposes a new API surface for future file-picker and file-tree clients without adding frontend UI in this change.
- Requires implementation sequencing after, or coordinated with, the `workspace-file-api` capability introduced by `add-file-server-api`.
