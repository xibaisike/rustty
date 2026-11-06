# Spec Delta

## ADDED Requirements

### Requirement: Vim file session creation

A terminal session MAY be created for editing a workspace file with vim instead of the server's default shell command. The creation request SHALL name only the editor kind `vim` and a file path; the client SHALL NOT supply a command or argv. On a server that is not writable, vim SHALL start with its read-only flag. The request SHALL be rejected when no vim executable is available or when the file API is disabled, and a rejected request SHALL create no session.

#### Scenario: Create a vim session
- **WHEN** the user activates a file whose configured editor is vim and the server is writable
- **THEN** a session starts running vim on that file, its terminal opens in the configured default open area, and keyboard input goes to vim

#### Scenario: Read-only server edits read-only
- **WHEN** a vim session is created on a server that is not writable
- **THEN** vim starts with its read-only flag for that file

#### Scenario: Missing vim is reported up front
- **WHEN** the server cannot find a vim executable
- **THEN** the creation request fails with an error naming the missing editor and no session is created

#### Scenario: File API disabled
- **WHEN** the server runs without a workspace root and a vim session is requested
- **THEN** the request fails with an error explaining that file editing is unavailable

### Requirement: Vim session path safety

The server SHALL resolve a vim request's file path beneath the workspace root and SHALL reject a path that is missing, is not a regular file, or escapes the root through traversal or a symlink. The check SHALL use the same containment rules as the workspace file API. A rejected request SHALL create no session and SHALL return a typed error.

#### Scenario: Path outside the workspace is rejected
- **WHEN** a creation request names an absolute path, a path with parent traversal, or a symlink that resolves outside the workspace root
- **THEN** the request fails with a typed error and no session is created

#### Scenario: Missing file is rejected
- **WHEN** a creation request names a path that does not exist or is a directory
- **THEN** the request fails with a typed error and no session is created

### Requirement: Vim sessions are ordinary terminal tabs

Once created, a vim session SHALL behave as a terminal session: it SHALL appear in the host's tab strip, SHALL keep its live view across tab switches and moves, SHALL count toward the terminal visibility cap, and SHALL reattach after reload when the server-side session survives.

#### Scenario: Vim shares a strip with a shell
- **WHEN** a vim session and a shell terminal are homed in the same zone
- **THEN** both appear as tabs and switching between them preserves each session's screen

#### Scenario: Reload reattaches vim
- **WHEN** the app reloads while a vim session is still alive on the server
- **THEN** its tab restores and shows the same vim screen

#### Scenario: Vim honors the visibility cap
- **WHEN** a zone already shows an active terminal and a vim session opens in that zone
- **THEN** the vim session joins as a tab rather than becoming a second visible terminal
