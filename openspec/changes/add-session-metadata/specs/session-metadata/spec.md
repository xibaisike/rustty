# Spec Delta

## Purpose

Deliver authoritative session context — the terminal session's current working directory and its Git repository state (branch and HEAD commit) — to connected clients over the terminal WebSocket, on attach and whenever it changes.

## ADDED Requirements

### Requirement: Session metadata frame on attach

The server SHALL deliver a session metadata frame to every client when it attaches to a session, in every client mode, before live terminal output flows. The frame SHALL carry the session's currently known working directory and Git context. Clients that do not recognize the frame SHALL be able to ignore it without disrupting the connection.

#### Scenario: Attaching client receives metadata
- **WHEN** a client attaches to an existing session in any client mode
- **THEN** the server sends one session metadata frame containing the session's current cwd (or null when unknown) and Git fields before streaming live output

#### Scenario: Unknown frame is ignored
- **WHEN** a client that does not implement session metadata receives the frame
- **THEN** the client's terminal stream and existing protocol handling continue unchanged

### Requirement: Cwd tracking from the session process

The server SHALL track the session's working directory by observing OSC 7 operating system command sequences emitted by the session's shell, accepting both `file://host/path` URIs and bare absolute paths. The tracked cwd SHALL be initialized from the directory the session process was spawned in. When a recognized OSC 7 sequence reports a directory different from the tracked cwd, the server SHALL update the tracked cwd and broadcast updated session metadata.

#### Scenario: Shell reports a new directory
- **WHEN** the session's shell emits an OSC 7 sequence containing `file://host/home/user/project` after the user changes directory
- **THEN** the server updates the tracked cwd to `/home/user/project` and broadcasts an updated session metadata frame

#### Scenario: Bare path form
- **WHEN** the shell emits an OSC 7 sequence containing a bare absolute path such as `/home/user/project`
- **THEN** the server updates the tracked cwd to that path

#### Scenario: Malformed OSC 7 is ignored
- **WHEN** the shell emits an OSC 7 sequence whose payload is neither a parseable URI with a path nor a bare absolute path
- **THEN** the tracked cwd and the broadcast metadata remain unchanged

#### Scenario: Same directory re-reported
- **WHEN** the shell emits an OSC 7 sequence reporting the directory already tracked as cwd
- **THEN** no session metadata frame is broadcast for that report

### Requirement: Git context fields

Session metadata SHALL include the current Git branch name and HEAD commit of the repository containing the cwd when that repository is within the configured workspace root. When the cwd is not inside a Git repository, or the containing repository is outside the workspace root, the Git fields SHALL be null while the cwd field remains populated.

#### Scenario: Cwd inside a repository in the workspace
- **WHEN** the tracked cwd is a directory inside a Git repository rooted within the workspace root
- **THEN** the metadata reports that repository's current branch name and HEAD commit id

#### Scenario: Cwd outside any repository
- **WHEN** the tracked cwd is not inside a Git repository
- **THEN** the metadata reports null branch and null commit with the cwd still populated

#### Scenario: Repository outside the workspace root
- **WHEN** the tracked cwd is inside a Git repository located outside the workspace root
- **THEN** the metadata reports null branch and null commit with the cwd still populated

### Requirement: Broadcast on change with coalescing

The server SHALL broadcast an updated session metadata frame to all attached connections whenever any tracked field changes, and SHALL coalesce pending frames so each connection has at most one undelivered session metadata frame queued at any time. Frames with unchanged content SHALL NOT be broadcast.

#### Scenario: Cwd change triggers Git re-evaluation
- **WHEN** the tracked cwd changes from one repository to another with a different branch
- **THEN** attached connections receive a single metadata frame reflecting both the new cwd and the new branch and commit

#### Scenario: Commit advances
- **WHEN** the repository HEAD moves (for example, the user commits or checks out another branch) and the server re-evaluates the Git context
- **THEN** attached connections receive an updated metadata frame with the new commit

#### Scenario: Coalescing in the outbound queue
- **WHEN** multiple metadata changes occur before a connection's queue is drained
- **THEN** the connection receives only the latest metadata frame, not one frame per change

### Requirement: Frontend consumption of session metadata

The frontend terminal client SHALL decode the session metadata frame and expose the session's cwd, branch, and commit to the application. The frontend SHALL derive the session cwd exclusively from session metadata frames; client-side cwd detection SHALL NOT feed session cwd state. The branch and commit SHALL be available for display in terminal UI surfaces.

#### Scenario: Status surfaces render Git context
- **WHEN** a session reports branch `feature-x` and a HEAD commit
- **THEN** terminal UI surfaces (status bar / navigator) display the branch and commit for that session

#### Scenario: Client-side cwd detection is retired
- **WHEN** the session's shell emits an OSC 7 sequence that a terminal addon previously used to derive a cwd
- **THEN** the shared session cwd state does not change; only a session metadata frame updates it
