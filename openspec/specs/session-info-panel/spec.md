# session-info-panel Specification

## Purpose
Gives the user a right-rail inspector for the terminal session they are working in: one column that always answers "where am I, on which branch, with what uncommitted work" for the active session, and a sectioned layout that other capabilities (processes, ports) can contribute to.

## Requirements

### Requirement: Info panel registration
The shell SHALL register an Info surface defaulting to the right zone, labelled "Info", as the workspace's default surface so the right zone opens with it when no persisted zone state exists.

#### Scenario: Info is the right rail's default
- **WHEN** the app starts without persisted right-side zone state
- **THEN** the right zone opens with the Info surface active

### Requirement: Active session tracking
The Info panel SHALL display the context of the terminal session that currently has user focus, SHALL update when the active session changes, and SHALL show an explicit empty state when no terminal session is active.

#### Scenario: Switching terminals switches context
- **WHEN** the user activates a different terminal in the work area
- **THEN** the Info panel re-renders its rows from the newly active session's metadata

#### Scenario: No active session
- **WHEN** no terminal session is active (for example only a file editor has focus)
- **THEN** the Info panel shows a "no active session" placeholder instead of stale rows

### Requirement: Session section fields
The Session section SHALL show the active session's working directory, shell, git branch, and change counts for the repository at that directory. The shell row SHALL appear only when session metadata reports a shell. When the working directory is unknown or outside a git repository, the affected rows SHALL show an explicit unknown/not-a-repository state rather than stale or invented values.

#### Scenario: Full context renders
- **WHEN** the active session has reported its cwd, shell, branch, and uncommitted change counts
- **THEN** the Session section lists all four rows with those values

#### Scenario: Directory outside a repository
- **WHEN** the active session's cwd is not inside a git repository visible to the git service
- **THEN** the branch and change-count rows show a not-a-repository state while the cwd row still shows the directory

#### Scenario: Shell not yet reported
- **WHEN** session metadata has not reported a shell for the active session
- **THEN** no shell row is shown and the remaining rows are unaffected

### Requirement: Session change counts
The change-counts row SHALL summarize the repository's uncommitted state for the session's cwd (at minimum the number of changed files) and SHALL keep its values in sync with the data the git changes view shows for the same repository.

#### Scenario: Counts match the changes view
- **WHEN** the user compares the Info panel's change counts with the git changes view for the same repository
- **THEN** both present the same underlying status at the same time

### Requirement: Session row interactions
The cwd and branch rows SHALL offer a copy affordance. Activating the change-counts row SHALL open the git changes view for the active session's repository.

#### Scenario: Copy working directory
- **WHEN** the user activates the copy affordance on the cwd row
- **THEN** the session's working directory is placed on the clipboard

#### Scenario: Open the repository's changes
- **WHEN** the user activates the change-counts row
- **THEN** the UI presents the git changes view scoped to the repository at the session's cwd

### Requirement: Sectioned panel layout
The Info panel SHALL organize its content into titled, vertically stacked sections with the Session section first, and SHALL host the Processes and Ports sections contributed by the process-and-port feature below the Session section. Each contributed section SHALL own its own loading, empty, and error presentation within its section.

#### Scenario: Contributed sections appear below Session
- **WHEN** process and port data is available for the active session
- **THEN** the panel renders Session first, followed by the Processes and Ports sections with their own titles

#### Scenario: Contributed section failure stays local
- **WHEN** process data fails to load for the active session
- **THEN** the Processes section shows its own error/empty state while the Session section remains fully rendered
