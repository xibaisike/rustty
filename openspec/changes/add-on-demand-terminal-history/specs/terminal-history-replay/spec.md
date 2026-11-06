## Purpose

Provide fast, faithful terminal restoration and backend-authoritative display updates for retained terminal history and redraw-heavy terminal applications.

## ADDED Requirements

### Requirement: Current-screen-first restoration

When a client connects or reconnects to an existing session, the system SHALL provide metadata describing the terminal dimensions, retained display-row range, current-screen position, and history generation before providing the current screen. The system SHALL make the current screen interactive without requiring the complete retained history to be transferred or rendered.

#### Scenario: Reconnect to a session with retained history

- **WHEN** a client reconnects to a session whose retained history exceeds the visible screen
- **THEN** the client receives history metadata and the current screen before requesting or receiving older history pages

#### Scenario: Session has no retained history

- **WHEN** a client connects to a session containing only its current screen
- **THEN** the client renders the current screen without issuing a history request

### Requirement: On-demand history retrieval

The system SHALL retrieve retained display history in bounded pages when the user scrolls toward rows that are not loaded. Returned pages SHALL identify their generation and display-row range so the client can place them without gaps or duplication.

#### Scenario: User reaches the oldest loaded row

- **WHEN** the user scrolls toward an unloaded range of retained history
- **THEN** the client requests a bounded page ending at or before the oldest loaded row
- **AND** the backend returns the available rows and their exact range

#### Scenario: Repeated scroll events target the same range

- **WHEN** multiple scroll events occur while a history request for that range is pending
- **THEN** the client sends at most one active request for that range

#### Scenario: Requested rows have expired

- **WHEN** a requested range is no longer retained by the session
- **THEN** the backend reports the currently available range without returning incorrectly indexed rows

### Requirement: Faithful xterm history insertion

The client SHALL insert loaded history into the existing terminal scrollback while preserving text, cell width, wrapping, colors, and text attributes. Inserting a page SHALL preserve the user's visible content and SHALL NOT interrupt terminal input or live output.

#### Scenario: History page arrives while viewing history

- **WHEN** a history page is inserted before the oldest loaded row
- **THEN** the row visible at the top of the viewport remains visible at the same viewport position

#### Scenario: Live output arrives during history loading

- **WHEN** PTY output arrives while a history page is pending or being inserted
- **THEN** the output is applied in protocol order and remains on the live screen without corrupting the inserted history

#### Scenario: Styled and wrapped content is loaded

- **WHEN** a history page contains styled text, wide characters, combining characters, or wrapped rows
- **THEN** the inserted rows match the backend terminal state at the advertised dimensions

### Requirement: Generation-safe history

The system SHALL associate terminal history metadata and pages with a generation that changes whenever existing display-row coordinates or contents are invalidated. The client SHALL discard responses and cached pages from prior generations.

#### Scenario: Stale page arrives after invalidation

- **WHEN** a history page from an earlier generation arrives after the client has accepted newer metadata
- **THEN** the client discards the page without modifying the terminal buffer or viewport

#### Scenario: Retained history is destructively changed
- **WHEN** history truncation, eviction, reset, or another operation invalidates advertised row coordinates
- **THEN** the backend advances the generation and provides a consistent replacement snapshot before accepting further history requests for that client

### Requirement: Backend-authoritative screen frames

The backend SHALL produce current-screen snapshots and incremental diffs from its authoritative terminal state. Every screen frame SHALL identify the active history generation and a monotonically increasing sequence within that generation. The client SHALL serialize screen-frame application with history-page insertion and other terminal-buffer mutations. Applying a frame SHALL update the live screen without corrupting loaded history or its viewport position. The client SHALL discard frames from stale generations and recover from a sequence gap using a current-screen snapshot.

#### Scenario: Screen diff arrives during history insertion

- **WHEN** a screen diff arrives while a history page is being inserted
- **THEN** the client applies the page insertion and screen diff as serialized terminal-buffer operations
- **AND** the live screen and inserted history remain intact

#### Scenario: Screen snapshot arrives after history has loaded

- **WHEN** the backend sends a current-screen snapshot for the active generation
- **THEN** the client replaces or reconciles only the live-screen state represented by that snapshot
- **AND** previously loaded history remains intact and correctly positioned

#### Scenario: Screen frame is stale or out of sequence

- **WHEN** the client receives a frame from an older generation or detects a gap in the active generation's frame sequence
- **THEN** it discards the stale frame or requests/accepts a replacement current-screen snapshot before applying later diffs

### Requirement: Full history reflow on resize

When the terminal dimensions change, the backend SHALL fully reflow retained normal-buffer history at the new column count before advertising the replacement history layout. It SHALL resize the PTY, invalidate the previous history generation, instruct the client to clear obsolete content using OSC133R, and then restore metadata and the current screen for the new generation.

#### Scenario: Terminal width changes

- **WHEN** the client changes the terminal column count
- **THEN** retained logical lines are rewrapped for the new width
- **AND** the backend advertises a new generation and recalculated current-screen position

#### Scenario: Terminal height changes

- **WHEN** the client changes the terminal row count
- **THEN** the backend recalculates the current-screen boundary and advertises the resulting layout in a new generation

#### Scenario: Client has loaded historical pages before resize

- **WHEN** a resize creates a new history generation
- **THEN** the client clears the prior screen and loaded history before applying the replacement metadata and current screen

### Requirement: Recoverable history paging

Failure to load an older history page SHALL NOT disconnect the live terminal or prevent terminal input. The client SHALL be able to retry a failed range while the generation remains valid.

#### Scenario: History request fails

- **WHEN** a history page cannot be delivered but the terminal connection remains active
- **THEN** the current screen and terminal input remain usable
- **AND** the missing range can be requested again
