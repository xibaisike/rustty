# Spec Delta

<!-- Dependency: these requirements are currently defined by the active change
     add-session-html-snapshots (implemented, not yet archived). Sync/archive that
     change before or together with this one so the MODIFIED blocks apply to the
     main spec. -->

## MODIFIED Requirements

### Requirement: Pager deep capture

The system SHALL offer an opt-in deep capture (`?deep=1`) as an asynchronous, agent-driven job: a CLI agent decides the capture strategy through the session-capture MCP tool surface, and the complete content is exported as a `deep` snapshot built from server-accumulated frames. Deep capture SHALL be refused unless the server is writable and the session's foreground process is not the session's shell. On every termination path the agent-registered restore SHALL execute when the original app is still foreground, and the capture result SHALL report the restore outcome honestly.

#### Scenario: Deep capture gathers content beyond one screenful
- **WHEN** deep capture is requested while a pager or other full-screen app (other than the shell) owns the session's foreground
- **THEN** an agent run drives the capture through the MCP tools and the resulting HTML includes content far beyond one screenful, typed `deep`

#### Scenario: Deep capture is an async job
- **WHEN** a `?deep=1` request is accepted
- **THEN** the response returns immediately with a capture job handle, and the snapshot appears in the session's list when the job finishes

#### Scenario: Capture stops at content end without hanging
- **WHEN** the agent determines the content end is reached (or server bounds are hit)
- **THEN** the job terminates within the server's bounds, and on success the captured HTML reflects everything accumulated

#### Scenario: Pager view is restored after capture
- **WHEN** a deep capture completes or fails partway
- **THEN** the registered restore keys execute if the original app is still foreground (otherwise they are skipped and reported), and no capture keystrokes are ever delivered to the session's shell

#### Scenario: Deep capture rejected for shell foreground or read-only server
- **WHEN** deep capture is requested while the session's foreground process is the session's shell, or the server is read-only
- **THEN** the request is rejected with a clear error, no agent run is started, and no snapshot file is created

### Requirement: Snapshot management API

The system SHALL expose authenticated endpoints to create, list, open (as inline HTML), download (as file attachment), rename, and delete a session's snapshots. Snapshot names SHALL be unique per session and filesystem-safe; requests for unknown sessions or snapshots SHALL fail with an appropriate error. Deep creation (`?deep=1`) SHALL respond with `202` and a capture job handle instead of a created snapshot, and the list response SHALL carry the session's current deep-capture state (idle, running, or failed with reason) alongside eligibility.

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

#### Scenario: Deep create returns a job handle
- **WHEN** a client posts `?deep=1` for an eligible session
- **THEN** the response is `202` with the capture job id and state, and no snapshot entry exists yet

#### Scenario: List reports capture state
- **WHEN** a client lists snapshots while a deep capture is running, or after one failed
- **THEN** the response includes the capture state (running, or failed with its reason) next to the deep eligibility

### Requirement: Snapshots section in the Info panel

The web application SHALL contribute a Snapshots section to the Info panel listing the active session's snapshots (name, type, size) with per-item actions: download, open in a new browser tab, rename, and delete (with confirmation), plus a create-snapshot affordance. Deep capture SHALL be offered in the section only when the server is writable and the session's foreground process is not the session's shell. While a deep-capture job runs, the section SHALL show a pending state, and a failed job SHALL surface its reason. The section SHALL follow the active session and provide distinct empty and error states.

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
- **WHEN** the server is writable and the session's foreground process is not the session's shell
- **THEN** the deep-capture control is enabled; otherwise it is disabled or hidden with the reason conveyed

#### Scenario: Pending and failed deep captures are visible
- **WHEN** a deep-capture job is running or has failed
- **THEN** the section shows a capturing indicator while running, or the failure reason when failed, and a successful job's snapshot appears in the list without a manual refresh