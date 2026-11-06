# Spec Delta

## Purpose

Preserve terminal session state as portable, self-contained HTML snapshots — the visible grid (alternate-screen aware) or a full pager scroll-through — persisted server-side and manageable from the web UI.

## ADDED Requirements

### Requirement: Visible-grid HTML snapshot (alternate-screen aware)

The system SHALL capture a session's currently visible terminal grid as a self-contained HTML document by default. When the alternate screen is active, the exported grid SHALL be the alternate screen's visible content; otherwise the normal screen's visible grid. Cell styling (foreground/background colors, bold, dim, italic, underline, inverse) SHALL be preserved, and the HTML SHALL render standalone without external assets.

#### Scenario: Normal screen snapshot exports the visible grid
- **WHEN** a snapshot is created for a session on the normal screen
- **THEN** the HTML contains exactly the rows of the visible grid with their cell text and styles preserved

#### Scenario: Alternate screen snapshot exports the alternate buffer
- **WHEN** a snapshot is created while a full-screen app owns the alternate screen
- **THEN** the HTML contains the alternate screen's visible grid, not the normal screen underneath

#### Scenario: HTML is self-contained
- **WHEN** the snapshot HTML file is opened in a browser with no network access
- **THEN** it renders the captured grid legibly with colors and text attributes intact

### Requirement: Pager deep capture

The system SHALL offer an opt-in deep capture (`?deep=1`) that exports the complete content of a pager session by scrolling it programmatically, and SHALL refuse deep capture unless the session's foreground process is in the pager allowlist (`more`, `man`, `htop`). After capture, the pager SHALL be restored so the user's view is not left displaced.

#### Scenario: Deep capture pages through a allowlisted pager
- **WHEN** deep capture is requested while `more`, `man`, or `htop` is the session's foreground process
- **THEN** the resulting HTML includes content far beyond one screenful, gathered by sending scroll keys until no new content appears, and the snapshot is typed `deep`

#### Scenario: Capture stops at content end without hanging
- **WHEN** scrolling no longer changes the pager's content (stall detected)
- **THEN** the capture terminates, does not wait indefinitely, and the captured HTML reflects everything seen up to the stall

#### Scenario: Pager view is restored after capture
- **WHEN** a deep capture completes or fails partway
- **THEN** the pager is returned to its position before the capture (or the closest achievable equivalent), so the user's live session is unaffected

#### Scenario: Deep capture rejected for non-allowlisted apps
- **WHEN** deep capture is requested while the session's foreground process is not `more`, `man`, or `htop`
- **THEN** the request is rejected with a clear error and no snapshot file is created

### Requirement: Server-side snapshot persistence and metadata

The system SHALL persist snapshots on the server filesystem under a configurable snapshot directory, grouped per session, and record per-snapshot metadata: `name` (defaulting to the creation timestamp), `type` (`full` | `deep`), and `size` (in kb). Listing SHALL reflect the on-disk state and SHALL survive server restarts.

#### Scenario: Snapshots are listed per session with metadata
- **WHEN** a client lists snapshots for a session with existing snapshots
- **THEN** each entry reports its `name`, `type` (`full` or `deep`), and rounded `size` in kb

#### Scenario: Default snapshot name is the creation timestamp
- **WHEN** a snapshot is created without an explicit name
- **THEN** its name is derived from the creation timestamp and is unique within that session

#### Scenario: Snapshots survive server restart
- **WHEN** the server restarts with the same snapshot directory
- **THEN** previously created snapshots are still listed and openable

### Requirement: Snapshot management API

The system SHALL expose authenticated endpoints to create, list, open (as inline HTML), download (as file attachment), rename, and delete a session's snapshots. Snapshot names SHALL be unique per session and filesystem-safe; requests for unknown sessions or snapshots SHALL fail with an appropriate error.

#### Scenario: Open renders inline, download forces attachment
- **WHEN** a client requests the open URL versus the download URL for a snapshot
- **THEN** open serves the HTML inline for direct viewing and download serves it with an attachment disposition and file name

#### Scenario: Rename validates the new name
- **WHEN** a rename request targets an existing snapshot with a name that is empty, not filesystem-safe, or already used by another snapshot of the session
- **THEN** the rename is rejected with a validation error and the on-disk file is unchanged

#### Scenario: Delete removes the file
- **WHEN** a snapshot is deleted
- **THEN** it no longer appears in listings and its file is removed from disk

#### Scenario: Unknown session or snapshot is an error
- **WHEN** an operation targets a session that does not exist or a snapshot name not stored for that session
- **THEN** the API responds with a not-found error and makes no filesystem changes

### Requirement: Snapshots section in the Info panel

The web application SHALL contribute a Snapshots section to the Info panel listing the active session's snapshots (name, type, size) with per-item actions: download, open in a new browser tab, rename, and delete (with confirmation), plus a create-snapshot affordance. Deep capture SHALL be offered in the section only when the session's foreground app is allowlisted. The section SHALL follow the active session and provide distinct empty and error states.

#### Scenario: Section lists the active session's snapshots
- **WHEN** the active session has snapshots
- **THEN** the Snapshots section lists each with name, type badge, and size, and excludes snapshots of other sessions

#### Scenario: Create snapshot button captures the visible grid
- **WHEN** the user activates the create-snapshot action with the session on the normal or alternate screen
- **THEN** a `full` snapshot is created and appears in the list with its timestamp-derived name and size

#### Scenario: Per-item actions behave
- **WHEN** the user chooses download, open, rename, or delete on a listed snapshot
- **THEN** download fetches the file, open shows it in a new browser tab, rename updates the name inline, and delete asks confirmation before removing it from the list

#### Scenario: Deep capture offered only when eligible
- **WHEN** the session's foreground process is in the pager allowlist
- **THEN** the deep-capture control is enabled; otherwise it is disabled or hidden with the reason conveyed

#### Scenario: Section states for no session, empty list, and failures
- **WHEN** there is no active session, a session has no snapshots, or the server request fails
- **THEN** the section shows its no-session, empty, or error state respectively
