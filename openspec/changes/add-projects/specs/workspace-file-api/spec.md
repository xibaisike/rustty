# Spec Delta

## MODIFIED Requirements

### Requirement: Explicit workspace root

The server SHALL expose the workspace file API only when an administrator explicitly configures a file root. That configured root SHALL be the default project's root, and every file operation SHALL resolve a client-supplied relative path beneath the root of the project the request names. The server SHALL reject absolute paths and parent traversal and SHALL NOT disclose a project's host absolute path in path-bearing responses.

#### Scenario: File API is disabled by default

- **WHEN** the server starts without a configured file root
- **THEN** workspace file endpoints are unavailable

#### Scenario: Relative path remains inside root

- **WHEN** a client requests a valid relative path beneath the named project's root
- **THEN** the server performs the requested operation against the corresponding workspace entry

#### Scenario: Traversal path is rejected

- **WHEN** a client supplies an absolute path, parent component, platform path prefix, or equivalent encoded traversal
- **THEN** the server rejects the request without accessing a path outside the named project's root

#### Scenario: Symbolic link traversal is rejected

- **WHEN** resolving a requested path would traverse or operate on a symbolic link
- **THEN** the server rejects the request without following the link

#### Scenario: A project outside the permitted parent is refused

- **WHEN** a client registers a project whose path lies outside the permitted parent
- **THEN** the server refuses the registration and holds no such project

### Requirement: Directory listing

The server SHALL list the direct children of a requested project directory through a paginated HTTP endpoint. Each entry SHALL identify its relative path, name, type, modification time, and file size when applicable.

#### Scenario: Root directory is listed

- **WHEN** a client requests a directory listing without a path
- **THEN** the server returns one page of direct children from the named project's root

#### Scenario: Nested directory is listed

- **WHEN** a client requests a valid nested directory
- **THEN** the server returns only that directory's direct children

#### Scenario: Large directory is paginated

- **WHEN** the number of children exceeds the requested or server-enforced page limit
- **THEN** the response includes a continuation cursor that retrieves the next stable page

#### Scenario: Non-directory listing is rejected

- **WHEN** a client requests a directory listing for a regular file
- **THEN** the server returns a structured path-type error

## ADDED Requirements

### Requirement: Project-scoped file requests

A workspace file request SHALL name the project it applies to, and the server SHALL resolve it against that project's root. A request naming a project the server does not hold SHALL fail with a structured error and SHALL NOT fall back to another project's root. The server SHALL report the canonical path of a named project's root through the root endpoint, and that path SHALL be the one the VS Code runtime is given as its workspace folder.

#### Scenario: The named project scopes the request

- **WHEN** a client issues a file request naming a registered project
- **THEN** the operation resolves beneath that project's root

#### Scenario: An unknown project is refused

- **WHEN** a client issues a file request naming a project the server does not hold
- **THEN** the server returns a structured error and performs no filesystem operation

#### Scenario: The root endpoint reports the named project

- **WHEN** a client requests the root of a registered project
- **THEN** the server returns that project's canonical root path
