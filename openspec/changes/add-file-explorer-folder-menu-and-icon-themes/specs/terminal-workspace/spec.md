# Spec Delta

## ADDED Requirements

### Requirement: Terminals spawn in a chosen workspace directory

Session creation SHALL accept an optional workspace-relative directory for the new session's shell. The session's terminal SHALL start with that directory as its working directory, and the session's initial metadata and Git context SHALL resolve from it. A directory that fails the workspace file API's containment discipline SHALL reject the creation with a structured error before any session exists; creations without the directory keep today's behavior.

#### Scenario: A new terminal starts in the folder
- **WHEN** a session is created naming the workspace directory `src/app`
- **THEN** its shell runs with `src/app` (resolved under the workspace root) as the working directory and the session appears like any other new terminal

#### Scenario: An outside directory is rejected
- **WHEN** a session creation names a path that is not a directory inside the workspace root — outside, traversal, symlinked, missing, or a file
- **THEN** the creation fails with a structured error and no session is left behind

#### Scenario: A rejected creation with the file API disabled
- **WHEN** a session creation carries a directory while the workspace file API is disabled
- **THEN** the creation fails with a structured error and no session is left behind

#### Scenario: Plain creation is unchanged
- **WHEN** a session is created without naming a directory
- **THEN** its shell starts in the server's configured spawn directory as before
