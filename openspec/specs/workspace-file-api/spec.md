# workspace-file-api Specification

## Purpose
Provide authenticated, bounded HTTP access to workspace files so clients can browse directories, transfer files, and safely edit text without exposing the host filesystem outside an explicitly configured root.

## Requirements

### Requirement: Explicit workspace root
The server SHALL expose the workspace file API only when an administrator explicitly configures a file root. Every file operation SHALL resolve a client-supplied relative path beneath that root, SHALL reject absolute paths and parent traversal, and SHALL NOT disclose the root's host absolute path.

#### Scenario: File API is disabled by default
- **WHEN** the server starts without a configured file root
- **THEN** workspace file endpoints are unavailable

#### Scenario: Relative path remains inside root
- **WHEN** a client requests a valid relative path beneath the configured file root
- **THEN** the server performs the requested operation against the corresponding workspace entry

#### Scenario: Traversal path is rejected
- **WHEN** a client supplies an absolute path, parent component, platform path prefix, or equivalent encoded traversal
- **THEN** the server rejects the request without accessing a path outside the configured root

#### Scenario: Symbolic link traversal is rejected
- **WHEN** resolving a requested path would traverse or operate on a symbolic link
- **THEN** the server rejects the request without following the link

### Requirement: Protected file endpoints
The server SHALL apply the configured HTTP authentication policy to every workspace file endpoint and SHALL enforce same-origin validation for requests that modify files.

#### Scenario: Authenticated request is accepted
- **WHEN** a client supplies credentials accepted by the configured authentication policy
- **THEN** the server evaluates the requested file operation

#### Scenario: Unauthenticated request is rejected
- **WHEN** authentication is configured and a client omits or supplies invalid credentials
- **THEN** the server returns an authentication error without accessing the requested file

#### Scenario: Cross-origin modification is rejected
- **WHEN** a file-modifying request has an origin that does not match the server host
- **THEN** the server rejects the request without changing workspace content

### Requirement: Directory listing
The server SHALL list the direct children of a requested workspace directory through a paginated HTTP endpoint. Each entry SHALL identify its relative path, name, type, modification time, and file size when applicable.

#### Scenario: Root directory is listed
- **WHEN** a client requests a directory listing without a path
- **THEN** the server returns one page of direct children from the configured file root

#### Scenario: Nested directory is listed
- **WHEN** a client requests a valid nested directory
- **THEN** the server returns only that directory's direct children

#### Scenario: Large directory is paginated
- **WHEN** the number of children exceeds the requested or server-enforced page limit
- **THEN** the response includes a continuation cursor that retrieves the next stable page

#### Scenario: Non-directory listing is rejected
- **WHEN** a client requests a directory listing for a regular file
- **THEN** the server returns a structured path-type error

### Requirement: Text file reading
The server SHALL return the UTF-8 content and metadata of a regular text file whose size does not exceed the configured text limit. The response SHALL include an entity tag suitable for later conflict detection.

#### Scenario: UTF-8 text file is read
- **WHEN** a client requests a valid UTF-8 regular file within the text size limit
- **THEN** the server returns its content, relative path, size, modification time, encoding, and entity tag

#### Scenario: Oversized text file is rejected
- **WHEN** a requested file exceeds the configured text size limit
- **THEN** the server rejects the text read without loading the complete file into memory

#### Scenario: Non-UTF-8 file is rejected as text
- **WHEN** a requested regular file is not valid UTF-8
- **THEN** the server returns an unsupported text encoding error

### Requirement: Conflict-safe text saving
The server SHALL save UTF-8 text only when the client supplies an entity tag matching the current file content. A successful save SHALL atomically replace the file without exposing partially written content and SHALL return updated metadata and a new entity tag.

#### Scenario: Matching version is saved
- **WHEN** a client submits text within the configured limit and its entity tag matches the current file
- **THEN** the server atomically replaces the file and returns the updated entity tag and metadata

#### Scenario: Concurrent modification is detected
- **WHEN** the current file entity tag differs from the client's submitted version
- **THEN** the server returns a conflict response and leaves the current file unchanged

#### Scenario: Interrupted save preserves original
- **WHEN** writing or replacing the new content fails before completion
- **THEN** the original file remains available and no partial destination content is exposed

### Requirement: Streamed file upload
The server SHALL accept a single streamed request body for upload to a specified workspace file path, enforce the configured upload size limit, and atomically publish the completed file.

#### Scenario: New file is uploaded
- **WHEN** a client uploads content to a non-existing path under an existing workspace directory
- **THEN** the server streams the content to temporary storage and atomically publishes the completed file

#### Scenario: Existing destination is protected
- **WHEN** a client requests create-only upload and the destination already exists
- **THEN** the server returns a conflict response and leaves the existing file unchanged

#### Scenario: Upload exceeds limit
- **WHEN** an upload exceeds the configured size limit
- **THEN** the server terminates the upload, removes temporary data, and does not create or replace the destination file

#### Scenario: Upload is interrupted
- **WHEN** the client disconnects or a write fails before upload completion
- **THEN** the server removes temporary data and does not expose a partial destination file

### Requirement: Streamed file download
The server SHALL stream regular workspace files for download, provide safe attachment metadata, and support valid single byte-range requests.

#### Scenario: Complete file is downloaded
- **WHEN** a client requests an existing regular file without a byte range
- **THEN** the server streams the complete file with its length, media type, entity tag, and safely encoded attachment filename

#### Scenario: Byte range is downloaded
- **WHEN** a client requests a satisfiable single byte range
- **THEN** the server returns only that range with the appropriate partial-content metadata

#### Scenario: Invalid range is rejected
- **WHEN** a client requests an unsatisfiable or unsupported byte range
- **THEN** the server returns a range error without streaming unrelated content

### Requirement: Structured and bounded failures
The workspace file API SHALL return structured JSON errors for API failures, SHALL enforce configured request and text limits, and SHALL avoid exposing credentials, file contents, or host absolute paths in responses and routine logs.

#### Scenario: Missing file returns structured error
- **WHEN** a requested workspace entry does not exist
- **THEN** the server returns a not-found status and a stable machine-readable error code

#### Scenario: Filesystem permission failure is bounded
- **WHEN** the operating system denies a requested operation
- **THEN** the server returns a structured permission error without exposing the host absolute path
