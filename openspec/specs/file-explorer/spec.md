# File Explorer Specification

## Purpose

Provide a sidebar file explorer and dock-hosted editor in the web UI so users can browse, search, preview, edit, upload, and download files beneath the configured workspace root through the workspace file API.

## Requirements

### Requirement: Sidebar file explorer panel
The frontend SHALL register a file explorer in the shell's sidebar panel system as a surface defaulting to the right zone, alongside the info and search surfaces. The panel SHALL display the workspace directory tree rooted at the configured workspace root and SHALL be available whenever the workspace file API is enabled.

#### Scenario: Panel is registered
- **WHEN** the application shell initializes its sidebar panels
- **THEN** a file explorer surface with a distinct icon and label is available in the shell's surface set, defaulting to the right zone

#### Scenario: Panel shows workspace root on open
- **WHEN** a user opens the file explorer panel
- **THEN** the panel lists the direct children of the workspace root, directories first, then files, sorted by name

### Requirement: Lazy directory tree navigation

The explorer SHALL render directories as expandable nodes and SHALL fetch a directory's children only when the user first expands it. Each directory listing SHALL honor the tree endpoint's cursor pagination and SHALL offer a "load more" affordance while a continuation cursor exists.

#### Scenario: Expand a directory
- **WHEN** a user expands a directory that has not been loaded
- **THEN** the explorer requests that directory's children and displays them beneath the node

#### Scenario: Collapse preserves loaded state
- **WHEN** a user collapses and re-expands an already loaded directory
- **THEN** the explorer displays the cached children without a redundant request

#### Scenario: Paginated directory
- **WHEN** a directory listing response includes a continuation cursor
- **THEN** the explorer shows a "load more" control for that directory and appends the next page when activated

#### Scenario: Directory load fails
- **WHEN** a directory listing request fails
- **THEN** the explorer shows an inline error on that node and allows retry without discarding other loaded directories

### Requirement: Workspace tree view

The explorer SHALL render a single tree rooted at the workspace root, following the VS Code file explorer interaction model: clicking a node selects it, directories expose expand/collapse controls, and the selected node is visually highlighted. The tree itself is the navigation mechanism; the explorer SHALL NOT present a breadcrumb bar or a manual path input.

#### Scenario: Select a node
- **WHEN** a user clicks a file or directory row
- **THEN** that node becomes the selection and is highlighted

#### Scenario: Expand and collapse in place
- **WHEN** a user toggles a directory's expand control
- **THEN** the directory's children appear or disappear inline without leaving the tree view

#### Scenario: Root is always visible
- **WHEN** the explorer panel is open
- **THEN** the workspace root's children are the top level of the tree and no navigation chrome replaces them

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

### Requirement: Live refresh via file watch

The explorer SHALL maintain a single watch stream for the workspace root and SHALL use change events to invalidate cached directory listings. After a create, delete, rename, or modify event, the explorer SHALL refetch the affected parent directory only if it is currently expanded or loaded. After a resync-required or watcher error event, the explorer SHALL refetch all expanded directories. When the watch stream cannot be established or is lost, the explorer SHALL indicate that live updates are off while keeping manual refresh available.

#### Scenario: File created in expanded directory
- **WHEN** a create event arrives for a path whose parent directory is expanded
- **THEN** the explorer refetches that parent directory and displays the new entry

#### Scenario: Change in collapsed directory
- **WHEN** an event arrives for a path whose parent directory is not loaded
- **THEN** the explorer marks the cached entry stale without issuing a request

#### Scenario: Resync required
- **WHEN** a resync-required event arrives
- **THEN** the explorer refetches every expanded directory before trusting further events

#### Scenario: Watch stream fails
- **WHEN** the watch stream errors or closes unexpectedly
- **THEN** the explorer shows a "live updates off" indicator and continues to support manual refresh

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

### Requirement: Save with optimistic concurrency

The editor SHALL save through the text endpoint using the loaded entity tag as the `If-Match` precondition. On success the editor SHALL record the new entity tag. On a conflict response the editor SHALL present a conflict bar offering Reload (discard local changes, load current content) and Overwrite (refetch the current entity tag and save again).

#### Scenario: Clean save
- **WHEN** a user saves an edited file whose content has not changed on the server
- **THEN** the file is written and the editor clears its modified indicator

#### Scenario: Conflicting save
- **WHEN** a save is rejected with a conflict because the file changed on the server
- **THEN** the editor shows a conflict bar and keeps the user's local edits intact

#### Scenario: User chooses reload
- **WHEN** a user chooses Reload from the conflict bar
- **THEN** the editor discards local edits and loads the current server content and entity tag

#### Scenario: User chooses overwrite
- **WHEN** a user chooses Overwrite from the conflict bar
- **THEN** the editor refetches the current entity tag and saves the local content with it

### Requirement: Download and upload

The explorer SHALL offer download for a selected file, using the download endpoint. The explorer SHALL offer upload into the selected directory (or a selected file's parent directory, or the workspace root when nothing is selected), streaming the chosen file to the upload endpoint and refreshing the affected directory on completion.

#### Scenario: Download a file
- **WHEN** a user chooses download on a file
- **THEN** the browser receives the file as an attachment

#### Scenario: Upload into selected directory
- **WHEN** a user selects a local file for upload while a directory is selected
- **THEN** the file is uploaded into that directory and its listing is refreshed

#### Scenario: Upload with no selection
- **WHEN** a user selects a local file for upload with nothing selected
- **THEN** the file is uploaded into the workspace root and the root listing is refreshed

#### Scenario: Upload fails
- **WHEN** an upload is rejected (for example, exceeding the server limit)
- **THEN** the explorer surfaces the structured error and leaves the directory listing unchanged
