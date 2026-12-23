# Spec Delta

## MODIFIED Requirements

### Requirement: Sidebar file explorer panel

The frontend SHALL register a file explorer as a sidebar panel in the activity-bar shell. The panel SHALL display the directory tree rooted at the active session's current working directory when that cwd is within the active project's root. When no active session cwd is available, or the cwd is outside the active project, the panel SHALL display the active project's root instead. The panel SHALL be available whenever the workspace file API is enabled.

#### Scenario: Panel is registered

- **WHEN** the application shell initializes its sidebar panels
- **THEN** a file explorer panel with a distinct icon and label is available alongside the workspace panel

#### Scenario: Panel follows an in-project active cwd

- **WHEN** a user activates a session whose current cwd is within the active project's root
- **THEN** the explorer lists the direct children of that cwd, directories first, then files, sorted by name

#### Scenario: Panel falls back for an outside cwd

- **WHEN** a user activates a session whose current cwd is outside the active project's root
- **THEN** the explorer remains rooted at the active project's root and shows the banner `Current cwd is outside <active project>`, naming the active project by its alias when it has one and by its path otherwise

#### Scenario: Panel has no active cwd

- **WHEN** no session is active or the active session has not reported a cwd
- **THEN** the explorer remains rooted at the active project's root without showing the outside-cwd banner

#### Scenario: Panel shows workspace root on open

- **WHEN** a user opens the file explorer panel without an active in-project cwd
- **THEN** the panel lists the direct children of the active project's root, directories first, then files, sorted by name

#### Scenario: Switching the active project re-roots the panel

- **WHEN** the user selects a different active project
- **THEN** the explorer discards its tree, re-roots at the new project's root, and issues no request against the previous project

### Requirement: Workspace tree view

The explorer SHALL render a single tree rooted at the selected navigation directory: the active session cwd when it is within the active project's root, otherwise the active project's root. It SHALL follow the VS Code file explorer interaction model: clicking a node selects it, directories expose expand/collapse controls, and the selected node is visually highlighted. The tree itself is the navigation mechanism; the explorer SHALL NOT present a breadcrumb bar or a manual path input.

#### Scenario: Select a node

- **WHEN** a user clicks a file or directory row
- **THEN** that node becomes the selection and is highlighted

#### Scenario: Expand and collapse in place

- **WHEN** a user toggles a directory's expand control
- **THEN** the directory's children appear or disappear inline without leaving the tree view

#### Scenario: Root changes with active cwd

- **WHEN** the active session changes or its cwd changes to another in-project directory
- **THEN** the explorer discards the prior navigation tree, watches the new navigation directory, and displays that directory's children as the top level

#### Scenario: Root remains fixed outside workspace

- **WHEN** the active session cwd is outside the active project's root
- **THEN** the explorer keeps the active project's root as its top level and does not request or watch the outside path

#### Scenario: Root is always visible

- **WHEN** the explorer panel is open
- **THEN** the selected navigation directory's children are the top level of the tree and no navigation chrome replaces them
