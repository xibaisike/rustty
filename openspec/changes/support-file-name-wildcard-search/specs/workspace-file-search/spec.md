## Purpose

Provide bounded, root-confined discovery of regular workspace files by filename substring or simple wildcard pattern.

## ADDED Requirements

### Requirement: Filename search endpoint
The server SHALL expose filename search only when the workspace file API is enabled. The endpoint SHALL accept a non-empty `name` query, an optional workspace-relative directory `path` resolved beneath the configured `file_root`, a bounded result `limit`, and an optional continuation `cursor`.

#### Scenario: Search from workspace root
- **WHEN** an authenticated client searches without a directory path
- **THEN** the server searches regular files recursively beneath the configured workspace root

#### Scenario: Search within a subdirectory
- **WHEN** an authenticated client supplies a valid workspace-relative directory path beneath the configured file root
- **THEN** the server searches regular files recursively only beneath that directory

#### Scenario: Empty search is rejected
- **WHEN** a client supplies an empty `name` query
- **THEN** the server returns a structured invalid-query error without traversing the workspace

#### Scenario: File API is disabled
- **WHEN** the server has no configured workspace file root
- **THEN** the filename search endpoint is unavailable

### Requirement: Filename matching
The server SHALL match only the basename of each regular file. A query containing neither `*` nor `?` SHALL be a case-sensitive substring match. A query containing either wildcard SHALL be a case-sensitive whole-basename match in which `*` matches zero or more characters, `?` matches exactly one character, and every other character is literal.

#### Scenario: Plain filename query
- **WHEN** a client searches for `config`
- **THEN** files whose basenames contain the exact case-sensitive text `config` are returned

#### Scenario: Star wildcard query
- **WHEN** a client searches for `*.rs`
- **THEN** files whose complete basenames match zero or more characters followed by `.rs` are returned

#### Scenario: Question-mark wildcard query
- **WHEN** a client searches for `test-?.txt`
- **THEN** files such as `test-1.txt` are returned and files such as `test-10.txt` are not returned

#### Scenario: Pattern metacharacters are literal
- **WHEN** a query contains characters meaningful to regular expressions but other than `*` and `?`
- **THEN** those characters are matched literally

### Requirement: Safe recursive traversal
The server SHALL confine search to the configured workspace file root, SHALL reject an invalid or symbolic-link starting path, and SHALL neither follow nor return symbolic links encountered during traversal. Search results SHALL contain workspace-relative paths and SHALL NOT disclose host absolute paths. A terminal `cwd` may drive UI navigation but does not widen the search root or grant access outside the configured file root.

#### Scenario: Traversal path is rejected
- **WHEN** a client supplies an absolute path, parent component, platform path prefix, or equivalent encoded traversal
- **THEN** the server rejects the search without accessing a path outside the configured root

#### Scenario: Symbolic-link starting path is rejected
- **WHEN** the requested search directory resolves through or to a symbolic link
- **THEN** the server returns a structured path error without following the link

#### Scenario: Symbolic link is encountered
- **WHEN** recursive traversal encounters a symbolic-link entry beneath a valid search directory
- **THEN** the server skips that entry without following or returning it

#### Scenario: Host paths remain private
- **WHEN** search succeeds or fails
- **THEN** the response and routine logs do not expose the configured host absolute path

### Requirement: Bounded paginated results
The server SHALL return matching files in a deterministic traversal order, SHALL enforce server-defined result and traversal limits for each request, and SHALL include an opaque continuation cursor whenever more traversal remains. Each result SHALL include its workspace-relative path, basename, size, and modification time.

#### Scenario: Result limit is reached
- **WHEN** the requested result limit is reached before traversal completes
- **THEN** the server returns that page of matches with a continuation cursor

#### Scenario: Traversal budget is reached without filling a page
- **WHEN** the server-defined traversal budget is exhausted before the requested number of matches is found
- **THEN** the server returns the matches found so far, marks the search incomplete, and includes a continuation cursor

#### Scenario: Search completes
- **WHEN** the traversal reaches the end of the requested directory tree
- **THEN** the response marks the search complete and omits the continuation cursor

#### Scenario: Search resumes
- **WHEN** a client submits a valid continuation cursor with the same search parameters
- **THEN** the server continues after the last examined entry without intentionally repeating prior results

#### Scenario: Cursor is invalid or mismatched
- **WHEN** a cursor is malformed, unsupported, or used with different search parameters
- **THEN** the server returns a structured invalid-cursor error

### Requirement: Explicit search failures
The server SHALL apply the workspace file API's authentication policy and structured error envelope to filename search. Filesystem failures that prevent a reliable search page SHALL produce an explicit error rather than a successful empty result.

#### Scenario: Authentication fails
- **WHEN** authentication is configured and a client omits or supplies invalid credentials
- **THEN** the server rejects the request without traversing the workspace

#### Scenario: Search directory is missing
- **WHEN** the requested workspace-relative directory does not exist
- **THEN** the server returns a structured not-found error

#### Scenario: Search path is not a directory
- **WHEN** the requested search path identifies a regular file
- **THEN** the server returns a structured path-type error

#### Scenario: Directory cannot be read
- **WHEN** a filesystem permission or I/O failure prevents traversal from producing a reliable page
- **THEN** the server returns a structured error without reporting the search as complete
