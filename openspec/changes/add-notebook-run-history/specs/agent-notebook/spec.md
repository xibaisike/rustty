# Spec Delta

## ADDED Requirements

### Requirement: Persisted run history index
The notebook document SHALL record each agent cell's run files as an ordered per-cell list of explicit document-relative sidecar paths, appended when a run reaches a terminal state (completed, failed, or cancelled) or when open-recovery marks a stranded run interrupted. The document SHALL be the only persistent index of run files, and entries SHALL be literal paths (no glob expansion).

#### Scenario: Run end appends the path
- **WHEN** an agent cell's run reaches a terminal state
- **THEN** the run's sidecar path appears as the last entry in that cell's run list and the document is saved

#### Scenario: Round-trip restores history
- **WHEN** a notebook with recorded run history is persisted and reopened
- **THEN** each cell's run list restores with order and entries intact

#### Scenario: Older documents open cleanly
- **WHEN** a document written before run history existed is opened
- **THEN** cells open with an empty run history and the next save preserves the document's prior content

#### Scenario: Stranded run is recorded
- **WHEN** open-recovery marks a cell's run interrupted
- **THEN** that run's sidecar path is present in the cell's run list so the partial file stays reachable

#### Scenario: Unsafe entry is rejected
- **WHEN** a document's run entry is an absolute path, contains parent traversal, or escapes the notebook's runs directory
- **THEN** decoding fails with a typed error naming the offending entry

### Requirement: Multi-run display with lazy loading
A chat cell SHALL list the runs recorded in its document index — showing each entry's recorded summary without fetching file content — and SHALL load a run's event file from the workspace file API only when the user opens that run. Loaded runs SHALL be cached for the session.

#### Scenario: History lists without fetching files
- **WHEN** a chat cell with recorded runs renders
- **THEN** the list shows one entry per recorded run and no run file content has been requested

#### Scenario: Opening a run loads lazily and caches
- **WHEN** the user opens a listed run
- **THEN** the client fetches that run's file and renders it, and re-opening the same run uses the session cache instead of refetching

#### Scenario: Missing file degrades gracefully
- **WHEN** a listed run's file no longer exists on the server
- **THEN** the entry shows an unavailable state and the rest of the history stays usable

### Requirement: NDJSON replay rendering
Opening a recorded run SHALL render its stored events through the same event pipeline as a live run, producing the same output structure. Events SHALL be applied in frame-coalesced chunks so the replay progresses visibly, and the user SHALL be able to skip to the final state.

#### Scenario: Replay matches the live rendering
- **WHEN** a recorded run file is replayed
- **THEN** the rendered output equals what the live stream produced: same headers, tool blocks, and status footer

#### Scenario: Replay is progressive
- **WHEN** a large run file replays
- **THEN** output appears incrementally across frames rather than only after the whole file is processed

#### Scenario: Skip to the final state
- **WHEN** the user skips an in-progress replay
- **THEN** the run's final rendering is shown immediately

#### Scenario: Corrupt lines fall back without aborting
- **WHEN** the stored file contains lines that fail to parse
- **THEN** the renderer shows a raw-fallback section for them and continues replaying the remaining events

### Requirement: Run deletion
The user SHALL be able to delete a run that is not active: the client SHALL remove the run's entry from the document index and delete its event file through the workspace file API. The finalized markdown output cell materialized from the run SHALL be preserved unchanged, and an active or reattachable run SHALL NOT be deletable.

#### Scenario: Deletion removes file and index entry
- **WHEN** the user confirms deletion of a recorded run
- **THEN** the document no longer lists the run and its event file is absent from the workspace

#### Scenario: Finalized output is preserved
- **WHEN** the deleted run had materialized a markdown output cell
- **THEN** that cell remains in the document unchanged

#### Scenario: Active run is protected
- **WHEN** a run is streaming or attached on its cell
- **THEN** the delete affordance is unavailable for that run

#### Scenario: Delete failure keeps the index truthful
- **WHEN** the file deletion request fails
- **THEN** the document entry is not removed (or is restored) and the failure is surfaced to the user
