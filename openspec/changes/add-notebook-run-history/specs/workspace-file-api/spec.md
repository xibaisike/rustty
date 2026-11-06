# Spec Delta

## ADDED Requirements

### Requirement: File deletion
The server SHALL delete a single regular workspace file through an authenticated HTTP endpoint, resolving the client-supplied relative path beneath the configured root with the same containment and same-origin rules as the other file endpoints. Requests targeting directories, symlink-traversing paths, or missing files SHALL fail with structured errors and without side effects.

#### Scenario: File is deleted
- **WHEN** a client requests deletion of an existing regular file beneath the configured root
- **THEN** the server removes that file and subsequent reads of the path return not-found

#### Scenario: Directory deletion is rejected
- **WHEN** the requested path resolves to a directory
- **THEN** the server rejects the request with a structured path-type error and removes nothing

#### Scenario: Traversal is rejected
- **WHEN** a delete request supplies an absolute path, parent component, or equivalent encoded traversal
- **THEN** the server rejects the request without accessing a path outside the configured root

#### Scenario: Symbolic link traversal is rejected
- **WHEN** resolving the requested path would traverse or operate on a symbolic link
- **THEN** the server rejects the request without following the link

#### Scenario: Cross-origin deletion is rejected
- **WHEN** a delete request has an origin that does not match the server host
- **THEN** the server rejects the request without changing workspace content

#### Scenario: Missing file returns structured error
- **WHEN** the requested file does not exist
- **THEN** the server returns a not-found status with a stable machine-readable error code
