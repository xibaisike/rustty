# Spec Delta

## MODIFIED Requirements

### Requirement: Filename search panel
The frontend SHALL register a filename search panel as a surface defaulting to the right zone, sibling to the file explorer. The panel SHALL present a name field querying the filename search endpoint, debounced as the user types, plus optional include and exclude fields that filter results by workspace-relative path. Plain text SHALL behave as a case-sensitive substring match and text containing `*` or `?` SHALL behave as a whole-basename wildcard match, consistent with the search endpoint's contract. Search results SHALL render as a flat list showing each match's workspace-relative path, and activating a match SHALL open it in the editor surface. Replace functionality is not part of this capability.

#### Scenario: Panel is registered
- **WHEN** the application shell initializes its sidebar panels
- **THEN** a search surface with a distinct icon and label is available alongside the files surface, defaulting to the right zone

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
- **THEN** the matched file opens in the editor surface

#### Scenario: Search results are paginated
- **WHEN** a search response includes a continuation cursor
- **THEN** the panel offers a "load more" control that resumes the search with that cursor

#### Scenario: Search is incomplete
- **WHEN** a search response reports the traversal as incomplete
- **THEN** the panel indicates that results may be partial and refining the query may help

#### Scenario: Search endpoint unavailable
- **WHEN** the search endpoint responds that it is not found or unavailable
- **THEN** the search panel shows an inline notice that search is unavailable while the file explorer panel remains fully functional

### Requirement: File preview and text editing
The explorer SHALL open a file into the editor surface when the user activates it. The editor SHALL load UTF-8 text through the text endpoint, display it with syntax highlighting appropriate to the file extension, and track the returned entity tag. Files that fail text loading (oversized, non-UTF-8, or missing) SHALL surface the structured error in the editor tab.

#### Scenario: Open a text file
- **WHEN** a user activates a regular file in the tree or search results
- **THEN** an editor tab opens in the editor surface showing the file content with the workspace-relative path as its title

#### Scenario: Reopening focuses existing tab
- **WHEN** a user activates a file that is already open
- **THEN** the existing editor tab is focused rather than duplicated

#### Scenario: File cannot be loaded as text
- **WHEN** the text endpoint returns a structured error for a file
- **THEN** the editor tab displays the error message and offers download as an alternative
