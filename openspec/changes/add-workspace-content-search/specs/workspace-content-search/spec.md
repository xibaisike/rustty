# Spec Delta

## Purpose

Provide bounded, root-confined search over workspace file text content with case, whole-word, and regular-expression interpretation, plus a reviewed, entity-tag-verified multi-file replace operation.

## ADDED Requirements

### Requirement: Content search endpoint
The server SHALL expose content search only when the workspace file API is enabled. The endpoint SHALL accept a non-empty query, an optional workspace-relative directory `path` resolved beneath the configured `file_root`, optional match-case, whole-word, and regular-expression flags, optional include and exclude patterns matched against workspace-relative paths, a bounded result limit, and an optional continuation cursor.

#### Scenario: Search from workspace root
- **WHEN** an authenticated client searches without a directory path
- **THEN** the server searches the text content of regular files recursively beneath the configured workspace root

#### Scenario: Search within a subdirectory
- **WHEN** an authenticated client supplies a valid workspace-relative directory path beneath the configured file root
- **THEN** the server searches only files beneath that directory

#### Scenario: Empty query is rejected
- **WHEN** a client supplies an empty query
- **THEN** the server returns a structured invalid-query error without traversing the workspace

#### Scenario: File API is disabled
- **WHEN** the server has no configured workspace file root
- **THEN** the content search endpoint is unavailable

#### Scenario: Include and exclude patterns filter candidates
- **WHEN** a client supplies include and exclude patterns
- **THEN** only files whose workspace-relative paths satisfy every include pattern and no exclude pattern are searched

### Requirement: Content matching semantics
By default the server SHALL match the query literally and case-insensitively against file content interpreted as UTF-8 text. When match-case is set the match SHALL be case-sensitive; when whole-word is set the match SHALL require non-word boundaries around the literal query; when the regular-expression flag is set the query SHALL be compiled as a regular expression and invalid expressions SHALL produce a structured invalid-query error.

#### Scenario: Default literal match
- **WHEN** a client searches for `todo` without flags
- **THEN** occurrences such as `TODO` and `Todo` are returned

#### Scenario: Match case
- **WHEN** a client searches for `Todo` with match-case enabled
- **THEN** `TODO` and `todo` occurrences are not returned

#### Scenario: Whole word
- **WHEN** a client searches for `log` with whole-word enabled
- **THEN** occurrences inside longer identifiers such as `logger` are not returned

#### Scenario: Regular expression
- **WHEN** a client searches for `user_\d+` with the regular-expression flag
- **THEN** occurrences matching that pattern are returned

#### Scenario: Invalid regular expression
- **WHEN** a client supplies a regular-expression query that does not compile
- **THEN** the server returns a structured invalid-query error without traversing the workspace

### Requirement: Skipped and unreadable files
The server SHALL skip binary files and files that exceed a server-defined size limit, SHALL report aggregate skipped counts in the response, and SHALL traverse without following symbolic links, reusing the file API's root confinement, traversal rejection, and host-path disclosure safeguards.

#### Scenario: Binary file is skipped
- **WHEN** traversal encounters a file whose contents are not valid UTF-8 text
- **THEN** the file contributes no matches and is counted as skipped

#### Scenario: Oversized file is skipped
- **WHEN** traversal encounters a file larger than the server-defined content-search size limit
- **THEN** the file contributes no matches and is counted as skipped

#### Scenario: Host paths remain private
- **WHEN** content search succeeds or fails
- **THEN** responses and routine logs contain workspace-relative paths only

### Requirement: Grouped bounded results
The server SHALL return matches grouped by file in deterministic traversal order, SHALL enforce server-defined match and traversal budgets per request, and SHALL include an opaque continuation cursor while traversal remains incomplete. Each match SHALL include its workspace-relative path, line number, column offset, the full line text, and the matched text with its position within the line.

#### Scenario: Results are grouped by file
- **WHEN** multiple files contain matches
- **THEN** each file group carries its workspace-relative path, its match count up to a per-file cap, and its ordered matches

#### Scenario: Budget is exhausted
- **WHEN** the server-defined match or traversal budget is reached before the end of traversal
- **THEN** the server returns the groups found so far, marks the search incomplete, and includes a continuation cursor

#### Scenario: Search completes
- **WHEN** traversal reaches the end of the searched tree
- **THEN** the response marks the search complete and omits the continuation cursor

#### Scenario: Cursor is invalid or mismatched
- **WHEN** a cursor is malformed, unsupported, or used with different search parameters
- **THEN** the server returns a structured invalid-cursor error

### Requirement: Verified replace endpoint
The server SHALL expose a replace operation that accepts a workspace-relative file path, the file's entity tag captured at search or read time, and a list of edit ranges with replacement text. The server SHALL refuse to modify a file whose current entity tag differs from the supplied tag and SHALL report per-file outcomes without partially applying a rejected file's edits.

#### Scenario: Replace is applied
- **WHEN** a client submits edits whose entity tag matches the file's current tag
- **THEN** the server applies all listed edits to a temporary copy, writes the result atomically, and reports the file as replaced with its new entity tag

#### Scenario: Stale file is rejected
- **WHEN** a client submits edits with an entity tag that no longer matches the file
- **THEN** the server rejects that file's edits with a structured conflict error and leaves the file unchanged

#### Scenario: Mixed batch outcome
- **WHEN** a batch contains edits for several files and some fail verification
- **THEN** the server reports successful and failed files separately so the client can refresh and retry failures

### Requirement: Content search error policy
The server SHALL apply the workspace file API's authentication policy and structured error envelope to content search and replace. Filesystem failures that prevent a reliable search page SHALL produce an explicit error rather than a successful empty result, and same-origin validation SHALL apply to the state-changing replace endpoint.

#### Scenario: Authentication fails
- **WHEN** authentication is configured and a client omits or supplies invalid credentials
- **THEN** the server rejects the request without traversing the workspace

#### Scenario: Search directory is missing
- **WHEN** the requested workspace-relative directory does not exist
- **THEN** the server returns a structured not-found error

#### Scenario: Unreadable directory blocks a reliable page
- **WHEN** a filesystem permission or I/O failure prevents traversal from producing a reliable page
- **THEN** the server returns a structured error without reporting the search as complete
