## Context

See `proposal.md` for motivation and `specs/workspace-file-search/spec.md` for observable behavior.

The current server already implements case-sensitive session-name filtering in `src/api.rs`: plain text is a substring match, while `*` and `?` select an anchored wildcard match built from an escaped regular expression. The in-flight `add-file-server-api` change introduces an authenticated, root-scoped `FileService`, a paginated directory API, structured file errors, and an opt-in `/api/files` router, but explicitly leaves search out of scope.

This change depends on that file-service boundary. Search must not fall back to direct path joining or the existing static-file handler, and it must remain bounded even when a workspace contains a large tree or few matching files. The search root is the configured `file_root`; a terminal `cwd` is only UI navigation metadata and never a second authorization root.

## Goals / Non-Goals

**Goals:**

- Reuse one filename-matching contract across session and file search where practical.
- Traverse directories without following symbolic links or exposing host paths.
- Bound response size and filesystem work per request.
- Resume traversal with an opaque cursor and deterministic ordering.
- Keep the endpoint compatible with `base_path`, authentication, and structured file API errors.

**Non-Goals:**

- File-content search, fuzzy scoring, regular expressions, ignore-file semantics, or repository-aware filtering.
- A persistent filesystem index, watcher, cache, or search job.
- Snapshot isolation while files are concurrently created, removed, or renamed.
- Returning directories or symbolic links as search matches.
- Frontend search UI.

## Decisions

### 1. Add a dedicated file-search resource

Add `GET {base_path}/api/files/search` with query fields `name`, optional `path`, optional `limit`, and optional `cursor`. Mount it inside the same conditional file router and authentication layer planned by `add-file-server-api`.

Request paths remain workspace-relative and always resolve against the configured `file_root`; they never accept absolute paths or path values derived from a terminal `cwd` outside that root. The response contains `files`, `complete`, and an optional `nextCursor`. Each file uses the same relative-path metadata representation as directory listing entries: path, basename, size, and modification time.

**Alternatives considered:**

- Extend `/tree` with a recursive filter: rejected because listing direct children and recursively searching a tree have different cost, pagination, and completion semantics.
- Accept the pattern as a wildcard route segment: rejected because query encoding is clearer for spaces, Unicode, separators, and reverse-proxy base paths.

### 2. Share compiled filename matching semantics

Extract or introduce a small `NameMatcher` helper used by session filtering and file search. If the query contains neither `*` nor `?`, it performs a case-sensitive substring match. Otherwise it escapes all input, expands only `*` to zero-or-more and `?` to exactly one character, anchors the expression, and compiles it once per request.

An empty file-search query is invalid. Matching applies to the basename only; returned relative paths provide context but do not participate in matching.

**Alternatives considered:**

- Add a glob crate: rejected because the current semantics are intentionally small, the project already depends on `regex`, and filesystem-glob path semantics would introduce separators, character classes, and escaping rules not requested here.
- Match the whole relative path: rejected because the requested capability is filename search and path matching would make separators and wildcard behavior platform-sensitive.
- Case-insensitive matching: rejected because it would diverge from existing session search and produce platform-dependent expectations.

### 3. Traverse incrementally through the root-scoped service

Add a search operation to `FileService` rather than traversing in the HTTP handler. Use an explicit iterative depth-first traversal. Read each directory through the same root-relative, no-follow primitives chosen by `add-file-server-api`; sort each directory's child names before visiting them so traversal order is deterministic.

Reject the requested starting path if it is invalid, missing, not a directory, or resolves through a symbolic link. During traversal, inspect entries without following links: skip symbolic links, recurse into real directories, evaluate regular-file basenames, and ignore unsupported filesystem object types. A permission or I/O error that prevents reading a required directory fails the request explicitly.

**Alternatives considered:**

- `walkdir` over a host absolute path: rejected because it does not automatically preserve the file service's capability boundary and no-follow race protections.
- Recursive async functions: rejected because an explicit stack avoids recursion depth risk and naturally serializes continuation state.
- Silently skip unreadable directories: rejected because clients could mistake incomplete results for a complete search.

### 4. Bound both matches and examined entries

Clamp `limit` to the file API's configured maximum page size. Separately enforce a server-defined maximum number of directory entries examined per request. Stop when the result limit, traversal budget, or end of traversal is reached.

If traversal stops early, return any matches found, set `complete` to `false`, and include a continuation cursor. This permits progress through sparse-match trees without an unbounded request and makes partial completion explicit. If traversal finishes, set `complete` to `true` and omit the cursor.

**Alternatives considered:**

- Limit only returned matches: rejected because a query with no matches could scan the entire workspace in one request.
- Fail when the traversal budget is reached: rejected because repeated failures could make sparse or late matches unreachable.
- Impose a global maximum tree depth: rejected as an unnecessary user-visible restriction once traversal is iterative and work is budgeted.

### 5. Encode resumable traversal state in an opaque cursor

Encode a versioned cursor containing the normalized starting path, normalized query, traversal stack, and the last examined child for each active directory. Cursor data contains workspace-relative names only. Validate its version, structure, depth, component lengths, and equality with the request's `name` and `path` before any traversal.

The cursor is opaque but not secret. Use URL-safe base64 over a compact serialized structure and enforce a maximum encoded size. Invalid or mismatched cursors map to the file API's stable invalid-cursor error. Concurrent filesystem changes may cause an entry to be missed or repeated between pages; this is documented as eventual consistency rather than snapshot behavior.

**Alternatives considered:**

- Store cursor state in server memory: rejected because it adds expiry, cleanup, affinity, and restart behavior for a stateless HTTP API.
- Store only the last matched path and rescan from the root: rejected because later pages could repeatedly exceed the traversal budget before reaching the resume point.
- Sign or encrypt the cursor: deferred because it contains no authority or host path; strict validation and root-scoped resolution are still mandatory.

### 6. Test at matcher, service, and HTTP boundaries

Matcher tests cover substring behavior, wildcard anchoring, `?`, literal regex metacharacters, Unicode names, and empty-query rejection. Service tests use temporary directory trees to cover deterministic traversal, basename-only matching, pagination, traversal-budget continuation, cursor mismatch, symbolic links, unsupported entry types, and permission failures where the platform supports them.

HTTP tests cover conditional route mounting, authentication, `base_path`, encoded traversal attempts, response metadata, structured failures, and continuation across requests. Regression tests preserve existing session-name filtering behavior after matcher extraction.

## Risks / Trade-offs

- **[Concurrent tree changes can shift paginated results]** -> Define cursors as best-effort continuation rather than snapshots and avoid claiming exactly-once results under mutation.
- **[Client-controlled cursors can amplify parsing work]** -> Cap cursor length and decoded collection sizes before filesystem access.
- **[Deep or broad trees require many requests]** -> Return explicit completion state and continuation while keeping each request bounded.
- **[Sorted directory reads consume memory proportional to one directory]** -> Reuse the file API's directory-entry limit strategy and reject directories that exceed any configured safe read bound rather than allocate without limit.
- **[Filesystem metadata behavior differs by platform]** -> Keep traversal behind `FileService` and conditionally test symbolic-link and permission behavior.

## Migration Plan

1. Implement or land `add-file-server-api` so the root-scoped service, shared errors, authentication, and conditional file router exist.
2. Extract the shared name matcher while preserving session-list behavior.
3. Add search traversal and cursor support to `FileService`, then expose the HTTP route.
4. Deploy without client changes; the additive endpoint remains unavailable whenever the file API is disabled.
5. Roll back by removing the search route and service method; existing file operations and session-name filtering remain intact.
