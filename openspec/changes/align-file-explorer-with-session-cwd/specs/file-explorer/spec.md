## MODIFIED Requirements

### Requirement: Sidebar file explorer panel
The frontend SHALL register a file explorer as a sidebar panel in the activity-bar shell. The panel SHALL display the directory tree rooted at the active session's current working directory when that cwd is within the configured workspace root. When no active session cwd is available, or the cwd is outside the workspace root, the panel SHALL display the configured workspace root instead. The panel SHALL be available whenever the workspace file API is enabled.

#### Scenario: Panel is registered
- **WHEN** the application shell initializes its sidebar panels
- **THEN** a file explorer panel with a distinct icon and label is available alongside the sessions panel

#### Scenario: Panel follows an in-workspace active cwd
- **WHEN** a user activates a session whose current cwd is within the configured workspace root
- **THEN** the explorer lists the direct children of that cwd, directories first, then files, sorted by name

#### Scenario: Panel falls back for an outside cwd
- **WHEN** a user activates a session whose current cwd is outside the configured workspace root
- **THEN** the explorer remains rooted at the configured workspace root and shows the banner `Current cwd is outside file_root`

#### Scenario: Panel has no active cwd
- **WHEN** no session is active or the active session has not reported a cwd
- **THEN** the explorer remains rooted at the configured workspace root without showing the outside-cwd banner

#### Scenario: Panel shows workspace root on open
- **WHEN** a user opens the file explorer panel without an active in-workspace cwd
- **THEN** the panel lists the direct children of the configured workspace root, directories first, then files, sorted by name

### Requirement: Workspace tree view
The explorer SHALL render a single tree rooted at the selected navigation directory: the active session cwd when it is within the configured workspace root, otherwise the configured workspace root. It SHALL follow the VS Code file explorer interaction model: clicking a node selects it, directories expose expand/collapse controls, and the selected node is visually highlighted. The tree itself is the navigation mechanism; the explorer SHALL NOT present a breadcrumb bar or a manual path input.

#### Scenario: Select a node
- **WHEN** a user clicks a file or directory row
- **THEN** that node becomes the selection and is highlighted

#### Scenario: Expand and collapse in place
- **WHEN** a user toggles a directory's expand control
- **THEN** the directory's children appear or disappear inline without leaving the tree view

#### Scenario: Root changes with active cwd
- **WHEN** the active session changes or its cwd changes to another in-workspace directory
- **THEN** the explorer discards the prior navigation tree, watches the new navigation directory, and displays that directory's children as the top level

#### Scenario: Root remains fixed outside workspace
- **WHEN** the active session cwd is outside the configured workspace root
- **THEN** the explorer keeps the configured workspace root as its top level and does not request or watch the outside path

#### Scenario: Root is always visible
- **WHEN** the explorer panel is open
- **THEN** the selected navigation directory's children are the top level of the tree and no navigation chrome replaces them

## ADDED Requirements

### Requirement: Shared active-session cwd state
The application SHALL expose the active session identity and its latest reported cwd through shared UI state so terminal widgets, session activation controls, and the file explorer observe the same active session context. A cwd update from the active terminal SHALL be associated with that session and SHALL NOT overwrite another session's cwd.

#### Scenario: Session activation updates shared state
- **WHEN** a user selects a session from the session list
- **THEN** shared state identifies that session as active and the explorer evaluates its latest known cwd

#### Scenario: Terminal tab activation updates shared state
- **WHEN** a user activates another session's terminal tab in a host's tab strip instead of the session list
- **THEN** shared state identifies that session as active and every panel reading the active session follows it, exactly as after a session-list selection

#### Scenario: Terminal reports cwd
- **WHEN** a terminal widget reports a cwd update
- **THEN** shared state stores the cwd for that terminal's session and notifies the explorer

#### Scenario: Inactive session update is retained but not applied
- **WHEN** a non-active terminal widget reports a cwd update
- **THEN** shared state retains the update for that session but the explorer does not change its root

#### Scenario: Active session is deleted
- **WHEN** the active session is deleted
- **THEN** shared state clears the active session and the explorer returns to the configured workspace root
