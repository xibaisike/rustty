# Spec Delta

## ADDED Requirements

### Requirement: File-suffix editor rules

The app SHALL keep a per-device list of file-suffix rules mapping a suffix to one of `monaco`, `vim`, or `notebook`. A rule SHALL match case-insensitively when a file's basename equals the suffix or ends with a dot followed by the suffix; when several rules match, the longest suffix SHALL win. A file with no matching rule SHALL open in Monaco.

#### Scenario: Extension rule selects an editor
- **WHEN** the user configures suffix `py` to open in vim and activates `script.py`
- **THEN** the file opens through the vim path instead of a Monaco tab

#### Scenario: Longest suffix wins
- **WHEN** rules exist for `md` (Monaco) and `spec.md` (notebook) and the user activates `feature.spec.md`
- **THEN** the notebook rule wins

#### Scenario: Basename rule matches extensionless files
- **WHEN** a rule names `Makefile` and the user activates a file named `Makefile`
- **THEN** the rule applies

#### Scenario: Unmatched file keeps the current behavior
- **WHEN** a file matches no rule
- **THEN** it opens in Monaco in the configured default open area

#### Scenario: Rule change applies to the next activation
- **WHEN** the user changes a suffix's editor while a file with that suffix is already open
- **THEN** the open tab is unchanged and the next activation of a matching file uses the new editor

### Requirement: Routing rule validation

A rule SHALL be rejected when its suffix is empty, longer than 64 characters, contains a path separator, whitespace, or a wildcard, or duplicates an existing suffix case-insensitively. The list SHALL hold at most 100 rules. A rejected rule SHALL leave the stored list unchanged and show an inline error.

#### Scenario: Invalid rule is not stored
- **WHEN** a suffix is empty, contains a path separator, whitespace, or a wildcard
- **THEN** the rule is rejected with an inline message and existing rules are unchanged

#### Scenario: Duplicate suffix is rejected
- **WHEN** the user adds a rule for a suffix that already has a rule
- **THEN** the add is rejected and the existing rule is kept

#### Scenario: Rule count is capped
- **WHEN** the list already holds 100 rules and the user adds another
- **THEN** the add is rejected with a message naming the limit

### Requirement: Configurable default open area

An opened Monaco editor, vim terminal, or notebook SHALL be homed in the configured default open area unless the open request names an explicit home. The default SHALL be `right`, an unrecognized stored area SHALL fall back to `right`, and moving a surface afterward SHALL NOT change the preference.

#### Scenario: Default area is applied
- **WHEN** the default open area is `bottom` and the user activates an unmatched file
- **THEN** its editor tab is homed in the bottom zone

#### Scenario: Explicit home wins
- **WHEN** a code path opens a file with an explicit center home
- **THEN** the file opens in the center regardless of the preference

#### Scenario: Moving a tab does not change the preference
- **WHEN** the user drags an opened file to another zone
- **THEN** the default open area setting is unchanged and later opens still use it

## MODIFIED Requirements

### Requirement: Filename search panel
The frontend SHALL register a filename search panel as a surface defaulting to the right zone, sibling to the file explorer. The panel SHALL present a name field querying the filename search endpoint, debounced as the user types, plus optional include and exclude fields that filter results by workspace-relative path. Plain text SHALL behave as a case-sensitive substring match and text containing `*` or `?` SHALL behave as a whole-basename wildcard match, consistent with the search endpoint's contract. Search results SHALL render as a flat list showing each match's workspace-relative path, and activating a match SHALL open it through the configured editor routing. Replace functionality is not part of this capability.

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
- **THEN** the matched file opens through the configured editor routing for its suffix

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
Activating a file in the tree or search results SHALL resolve the configured editor routing for its suffix. A `monaco` result SHALL open a file into the editor surface; the editor SHALL load UTF-8 text through the text endpoint, display it with syntax highlighting appropriate to the file extension, and track the returned entity tag. A `vim` result SHALL open a terminal session as specified by the terminal workspace capability. A `notebook` result SHALL open the notebook surface for that path. Files that fail text loading (oversized, non-UTF-8, or missing) SHALL surface the structured error in the editor tab.

#### Scenario: Open a text file
- **WHEN** a user activates a regular file with no matching vim or notebook rule
- **THEN** an editor tab opens in the configured default open area showing the file content with the workspace-relative path as its title

#### Scenario: Reopening focuses existing tab
- **WHEN** a user activates a file that is already open in the resolved editor
- **THEN** the existing tab is focused rather than duplicated

#### Scenario: File cannot be loaded as text
- **WHEN** the text endpoint returns a structured error for a file
- **THEN** the editor tab displays the error message and offers download as an alternative

#### Scenario: Vim rule opens a terminal
- **WHEN** the user activates a file whose suffix resolves to vim
- **THEN** no Monaco tab is created and a vim terminal session opens for that file

#### Scenario: Notebook rule opens the notebook
- **WHEN** the user activates a file whose suffix resolves to notebook
- **THEN** the notebook surface opens for that path with the file's contents decoded as a notebook document
