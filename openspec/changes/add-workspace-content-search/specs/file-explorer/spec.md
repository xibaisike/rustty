# Spec Delta

## ADDED Requirements

### Requirement: Workspace content search controls
The workspace search panel SHALL present a content query field with match-case, whole-word, and regular-expression toggle controls, plus files-to-include and files-to-exclude fields, and SHALL send the query, toggles, and patterns to the content search endpoint, debounced as the user types.

#### Scenario: Toggle interpretation applies to the request
- **WHEN** a user runs a query with match case or whole word or regular expression enabled
- **THEN** the outgoing search request carries the corresponding flag and the results reflect that interpretation

#### Scenario: Literal default search
- **WHEN** a user runs a query with no toggles enabled
- **THEN** the search behaves as a case-insensitive literal content match

#### Scenario: Invalid regular expression feedback
- **WHEN** the server rejects a regular-expression query as invalid
- **THEN** the panel displays the error inline beside the query field and keeps previous results available

#### Scenario: Include and exclude fields narrow content search
- **WHEN** a user supplies include or exclude patterns
- **THEN** the request is narrowed to files whose workspace-relative paths satisfy the include patterns and none of the exclude patterns

#### Scenario: Debounced content search
- **WHEN** a user types in the query field
- **THEN** the panel issues a search request after a short debounce rather than on every keystroke

### Requirement: Grouped results and navigation
The search panel SHALL render content results grouped by file with each group's match count and collapsible matching lines, SHALL visually highlight the matched text within each line preview, and SHALL open the file in the editor surface at the match's position when a match is activated.

#### Scenario: Results group by file
- **WHEN** a content search returns matches across several files
- **THEN** the panel shows one collapsible group per file labeled with its path and match count

#### Scenario: Matches show highlighted context
- **WHEN** a file group is expanded
- **THEN** each matching line is shown with the match text highlighted

#### Scenario: Open a match at its position
- **WHEN** a user activates a matching line
- **THEN** the file opens in the editor surface scrolled to the match's line and column while the result list remains visible in the side bar

#### Scenario: Collapse a busy group
- **WHEN** a user collapses a file group
- **THEN** its matches are hidden while other groups remain expanded

### Requirement: Search feedback states
The search panel SHALL visibly communicate when a search is running, when it completes with no matches, when results are truncated by a per-file cap or an exhausted budget, and when the content search endpoint is unavailable.

#### Scenario: Search is running
- **WHEN** a search request is in flight
- **THEN** the panel indicates that the search is still running rather than showing an empty state

#### Scenario: No matches found
- **WHEN** a search completes with zero matches
- **THEN** the panel states that there are no results for the current query and filters

#### Scenario: Results are partial
- **WHEN** a search response reports an exhausted budget or skipped files
- **THEN** the panel indicates that results may be partial and refining the query may help

#### Scenario: Content search unavailable
- **WHEN** the content search endpoint responds that it is not found or unavailable
- **THEN** the panel shows an inline notice that content search is unavailable while other panels remain functional

### Requirement: Reviewed replace in the search panel
The search panel SHALL offer a collapsed replace field that expands on demand, SHALL let the user select matches or file groups for replacement, and SHALL apply replacements through the verified replace endpoint, reporting per-file success, conflict, or failure without losing the result list.

#### Scenario: Replace field stays out of the way
- **WHEN** the search panel opens or a new search runs
- **THEN** the replace field is collapsed until the user expands it

#### Scenario: Replace in one file
- **WHEN** a user expands replace, enters replacement text, and applies it to one file group
- **THEN** only that file's selected matches are replaced and the group updates to reflect the outcome

#### Scenario: Replace all reviewed matches
- **WHEN** a user applies replace across all result groups
- **THEN** every selected match is submitted with its file's captured entity tag and each group reports replaced, conflicted, or failed

#### Scenario: Conflict offers refresh
- **WHEN** the replace endpoint rejects a file because its content changed after the search
- **THEN** the panel marks that file as conflicted and offers to refresh the file's matches before retrying

#### Scenario: Regex replace uses capture expansion
- **WHEN** a regular-expression search is replaced with a pattern referencing capture groups
- **THEN** the server-expanded replacement text is applied to each match

### Requirement: Search view keyboard entry
The application SHALL bind `Ctrl+Shift+F` (and the platform-equivalent command chord) to reveal and focus the workspace search panel, and SHALL NOT bind it to editor-local find, which remains on `Ctrl+F`.

#### Scenario: Shortcut focuses the search view
- **WHEN** a user presses the workspace search shortcut from any surface
- **THEN** the search panel is revealed in its zone and its query field gains focus

#### Scenario: Editor find is unchanged
- **WHEN** a user presses `Ctrl+F` while an editor has focus
- **THEN** only the active editor's in-file find opens

## MODIFIED Requirements

### Requirement: Filename search panel
The frontend SHALL register a workspace search panel as a surface defaulting to the right zone, sibling to the file explorer. The panel SHALL default to content search and SHALL retain a filename search mode presenting a name field querying the filename search endpoint, debounced as the user types, plus optional include and exclude fields that filter results by workspace-relative path. In filename mode, plain text SHALL behave as a case-sensitive substring match and text containing `*` or `?` SHALL behave as a whole-basename wildcard match, consistent with the search endpoint's contract. Filename search results SHALL render as a flat list showing each match's workspace-relative path, and activating a match SHALL open it in the editor surface. The panel SHALL also provide content search and reviewed replace as specified by this capability's content search requirements.

#### Scenario: Panel is registered
- **WHEN** the application shell initializes its sidebar panels
- **THEN** a search surface with a distinct icon and label is available alongside the files surface, defaulting to the right zone

#### Scenario: Filename mode is preserved
- **WHEN** a user switches the search panel to filename mode
- **THEN** the panel presents the name and folder-scope fields and searches files by name as before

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
