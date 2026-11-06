# Spec Delta

## ADDED Requirements

### Requirement: Language-server attachment on monaco editor surfaces

When a file opens in a monaco editor surface, the app SHALL bind an LSP session to the editor if a detected, enabled preset from the served catalog claims the file's extension; otherwise the editor SHALL keep today's syntax-only behavior. Sessions SHALL be refcounted across the tab's open editors, released when the last editor closes, and SHALL live no longer than the tab.

#### Scenario: Attach on open
- **WHEN** the user opens a file whose extension a detected, enabled preset claims
- **THEN** the editor connects its session and server-driven language features go live in that editor

#### Scenario: Editors of one root share a session
- **WHEN** two files under the same workspace root and preset are open
- **THEN** they share one server session, and closing one editor leaves the other's session connected

#### Scenario: Last close releases
- **WHEN** the last editor bound to a session closes
- **THEN** the session's socket closes and the server-side child process is killed

#### Scenario: Disabled preset stays syntax-only
- **WHEN** the preset for a file's extension is disabled in settings
- **THEN** opening that file attaches no session and the editor keeps its syntax-only behavior

#### Scenario: Catalog absent degrades quietly
- **WHEN** the server reports an empty catalog or the catalog request fails
- **THEN** every file opens syntax-only and the rest of the editor is unaffected

### Requirement: Save notifies the attached session

After a save succeeds through the text endpoint, the app SHALL notify the file's attached session that the document was saved; a failed or conflicted save SHALL NOT notify.

#### Scenario: Successful save notifies
- **WHEN** the user saves an attached document and the save succeeds
- **THEN** the session receives the save notification and any republished diagnostics replace the document's markers

#### Scenario: Conflicted save does not notify
- **WHEN** a save ends in a conflict or error
- **THEN** no save notification is sent for that document

### Requirement: Document symbols feed the editor breadcrumbs

For a document attached to a session, the app SHALL request its document symbols and provide them to the editor's breadcrumb symbol trail, with the trail tracking the symbol enclosing the cursor; choosing a symbol SHALL reveal its range. Documents without attachment SHALL leave the breadcrumbs as they are today.

#### Scenario: Symbols populate the trail
- **WHEN** an attached document finishes its initial synchronization
- **THEN** the breadcrumb symbol trail lists the document's symbols and follows the cursor's enclosing symbol

#### Scenario: Breadcrumb navigation
- **WHEN** the user picks a symbol from the breadcrumb menu
- **THEN** the editor reveals and focuses that symbol's range
