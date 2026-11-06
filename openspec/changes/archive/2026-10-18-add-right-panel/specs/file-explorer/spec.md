# Spec Delta

## MODIFIED Requirements

### Requirement: Sidebar file explorer panel

The frontend SHALL register a file explorer in the shell's sidebar panel system; by default it is registered on the right rail alongside the info and search panels. The panel SHALL display the workspace directory tree rooted at the configured workspace root and SHALL be available whenever the workspace file API is enabled.

#### Scenario: Panel is registered
- **WHEN** the application shell initializes its sidebar panels
- **THEN** a file explorer panel with a distinct icon and label is available in the shell's sidebar panel system, by default on the right rail

#### Scenario: Panel shows workspace root on open
- **WHEN** a user opens the file explorer panel
- **THEN** the panel lists the direct children of the workspace root, directories first, then files, sorted by name

### Requirement: Filename search panel

The frontend SHALL register a filename search panel as a sidebar panel sibling to the file explorer, by default on the right rail. The panel SHALL present a name field querying the filename search endpoint, debounced as the user types, plus optional include and exclude fields that filter results by workspace-relative path. Plain text SHALL behave as a case-sensitive substring match and text containing `*` or `?` SHALL behave as a whole-basename wildcard match, consistent with the search endpoint's contract. Search results SHALL render as a flat list showing each match's workspace-relative path, and activating a match SHALL open it in the editor dock widget. Replace functionality is not part of this capability.

#### Scenario: Panel is registered
- **WHEN** the application shell initializes its sidebar panels
- **THEN** a search panel with a distinct icon and label is available alongside the files panel, by default on the right rail

#### Scenario: Debounced search
- **WHEN** a user types in the name field
- **THEN** the panel issues a search request after a short debounce rather than on every keystroke

#### Scenario: Search within a folder scope
- **WHEN** a user enters a valid workspace-relative directory in the folder-scope field
- **THEN** the search is scoped recursively to that directory beneath the workspace root

#### Scenario: Search from workspace root
- **WHEN** a user runs a search with an empty folder-scope field
- **THEN** the search runs from the workspace root

#### Scenario: Invalid folder scope is rejected
- **WHEN** a user enters an absolute path, a path with parent components, or a platform-prefixed path as the folder scope
- **THEN** the panel rejects the input with a visible message and does not issue a request

#### Scenario: Include filter narrows results
- **WHEN** a user supplies an include pattern
- **THEN** only matches whose workspace-relative paths satisfy the pattern are displayed

#### Scenario: Exclude filter hides results
- **WHEN** a user supplies an exclude pattern
- **THEN** matches whose workspace-relative paths satisfy the pattern are not displayed

#### Scenario: Open a match
- **WHEN** a user activates a search result
- **THEN** the matched file opens in the editor dock widget

#### Scenario: Search results are paginated
- **WHEN** a search response includes a continuation cursor
- **THEN** the panel offers a "load more" control that resumes the search with that cursor

#### Scenario: Search is incomplete
- **WHEN** a search response reports the traversal as incomplete
- **THEN** the panel indicates that results may be partial and refining the query may help

#### Scenario: Search endpoint unavailable
- **WHEN** the search endpoint responds that it is not found or unavailable
- **THEN** the search panel shows an inline notice that search is unavailable while the file explorer panel remains fully functional
