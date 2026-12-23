# Spec Delta

## Purpose

Let a user organize several codebases as named projects, choose which one the workspace surfaces and the VS Code runtime act on, see which sessions work in which project, and keep the administrator's lever over where those projects may live.

## ADDED Requirements

### Requirement: Project registry and default project

The server SHALL hold the set of known projects, each identified by an opaque identifier and carrying a single absolute path that is the project's own file root. The configured file root SHALL be registered as the default project, and a workspace request that names no project SHALL resolve against that default project. A client SHALL be able to list the registered projects.

#### Scenario: The configured root is the default project

- **WHEN** a client lists the registered projects
- **THEN** the list contains a project whose path is the configured file root

#### Scenario: The default project serves an unnamed request

- **WHEN** a client issues a workspace request that names no project
- **THEN** the operation resolves against the default project's root

#### Scenario: Projects are listed

- **WHEN** a client requests the project list
- **THEN** the response lists each registered project's identifier and path

#### Scenario: The registry exists only when the workspace file API is enabled

- **WHEN** the server runs without a configured file root
- **THEN** it holds no projects and refuses project registration

### Requirement: Permitted project parent

The server SHALL accept a client-registered project path only when the path names an existing directory that, after canonicalization, lies at or under the server's permitted parent. The permitted parent SHALL default to the filesystem root and SHALL be narrowable by the administrator. A path outside the permitted area SHALL be refused, and the server SHALL NOT register a project whose root it did not verify.

#### Scenario: A path inside the permitted area is accepted

- **WHEN** a client registers a project whose path canonicalizes to a location at or under the permitted parent
- **THEN** the server registers the project with that canonical path as its root

#### Scenario: A path outside the permitted area is refused

- **WHEN** a client registers a project whose path canonicalizes outside the permitted parent
- **THEN** the server refuses the registration and registers no project

#### Scenario: A path that names no directory is refused

- **WHEN** a client registers a project whose path does not name an existing directory
- **THEN** the server refuses the registration with a structured error

#### Scenario: The default permitted area is the filesystem root

- **WHEN** the server runs without an explicitly configured permitted parent
- **THEN** a client may register any existing directory and the server pins its canonical path as the project's root

### Requirement: Session's owning project

The server SHALL report, for every session it lists, the identifier of the project that owns it: the project whose root contains the session's current working directory, choosing the longest root when several contain it; the project the session was created in when it has reported no working directory; and no project when neither applies.

#### Scenario: A session's project follows its working directory

- **WHEN** a client lists the sessions and a session's working directory lies inside a registered project's root
- **THEN** that session reports that project's identifier

#### Scenario: The longest root owns the session

- **WHEN** a session's working directory lies inside two registered project roots
- **THEN** that session reports the identifier of the project whose root is longest

#### Scenario: A session without a working directory

- **WHEN** a session has reported no working directory and was created in a project
- **THEN** that session reports the project it was created in

#### Scenario: A session outside every project

- **WHEN** a session's working directory lies outside every registered project root
- **THEN** that session reports no project

### Requirement: Workspace panel lists projects and their sessions

The frontend SHALL register one left-rail sidebar panel that lists the registered projects and the terminal sessions together. Each project SHALL appear as a group header carrying its alias and path, and the sessions it owns SHALL be listed beneath it. A session that owns no project SHALL appear in a trailing group.

#### Scenario: The panel is registered

- **WHEN** the application shell initializes its sidebar panels
- **THEN** one left-rail panel listing projects and sessions is available, and no second panel registers projects

#### Scenario: Projects and their sessions are listed

- **WHEN** a user opens the panel
- **THEN** each registered project appears with its alias and path, the active project is marked, and every session appears under the project it owns

#### Scenario: A session outside every project

- **WHEN** a session owns no project
- **THEN** it appears in the trailing group and offers the same actions as any other session row

#### Scenario: A project without sessions

- **WHEN** a project owns no session
- **THEN** its group header appears with no session rows beneath it

### Requirement: Project management in the panel

The panel SHALL let the user add a project by giving it an alias and a path, rename an alias, remove a project, and choose the active project. It SHALL show the server's reason when a registration is refused and add no project.

#### Scenario: A project is added

- **WHEN** a user adds a project with an alias and a path the server accepts
- **THEN** the project appears as a group in the panel and the server has registered it

#### Scenario: A refused project is reported

- **WHEN** a user adds a project whose path the server refuses
- **THEN** the panel shows the server's reason and adds no project

#### Scenario: A project is renamed

- **WHEN** a user renames a project's alias
- **THEN** the group header shows the new alias for that project

#### Scenario: A project is removed

- **WHEN** a user removes a project
- **THEN** its group leaves the panel and the server no longer holds it

#### Scenario: A removed project's sessions move to the trailing group

- **WHEN** a user removes a project that owns sessions
- **THEN** those sessions keep running and appear in the trailing group

### Requirement: Starting a session in a project

The panel SHALL let the user start a session inside a project. The server SHALL create that session in the named project with its working directory at that project's root, and SHALL record the project on the session.

#### Scenario: A session starts in a project

- **WHEN** a user starts a session from a project's group
- **THEN** the session is created in that project with its working directory at the project's root and appears under that group

#### Scenario: A refused start is reported

- **WHEN** the server refuses the creation
- **THEN** the panel shows the server's reason and no session is added

### Requirement: Active project selection

The client SHALL hold at most one active project at a time and SHALL persist the user's project list and the active project per device. Choosing a project SHALL make every subsequent workspace request name that project, and SHALL NOT alter the sessions that are already running.

#### Scenario: Choosing a project

- **WHEN** a user chooses a project's group in the panel
- **THEN** that project becomes the active one and the panel marks it as active

#### Scenario: The selection is restored

- **WHEN** the user reloads the application
- **THEN** the persisted project list and the active project are restored

#### Scenario: Running sessions are unaffected

- **WHEN** a user chooses a different project while terminal sessions are running
- **THEN** those sessions keep running with their own working directories

#### Scenario: A stale project is dropped

- **WHEN** a persisted project is no longer registered on the server
- **THEN** the client drops it and selects a remaining project
