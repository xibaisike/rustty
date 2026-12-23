# Spec Delta

## ADDED Requirements

### Requirement: Extension host output reaches the Output panel

Whatever way the extension host records a write, the host SHALL carry the content of every output channel an extension or the extension host itself opens to the Output panel: regular channels, log-kind channels, and the extension host's own log. Each SHALL be listed as a channel the user can select.

#### Scenario: A log-kind channel appears

- **WHEN** an installed extension opens a log-kind output channel and writes a line to it
- **THEN** the Output panel lists that channel by name and shows the line when it is selected

#### Scenario: The extension host's log appears

- **WHEN** the extension host logs an activation error for an extension
- **THEN** the Output panel lists a channel for the extension host's log and the error is readable in it

#### Scenario: A regular channel shows its content

- **WHEN** an extension appends text to a regular output channel
- **THEN** the text is shown in that channel in the Output panel

### Requirement: Extension console output reaches the Output panel

The host SHALL show what an extension writes through `console.log`, `console.info`, `console.warn`, `console.debug` and `console.error` in a dedicated channel of the Output panel, regardless of severity.

#### Scenario: A logged message appears

- **WHEN** an extension calls `console.log` with a message
- **THEN** the message appears in the extension host console channel

#### Scenario: An error-level message appears

- **WHEN** an extension calls `console.error` with a message
- **THEN** the message appears in the extension host console channel

### Requirement: The Output panel lists a session's channels

The Output panel SHALL list the channels of the extension host session serving the editor tab the user last activated, when that session exists.

#### Scenario: A followed editor with channels

- **WHEN** the user opens a file an installed extension claims, the extension host session for it is running, and the user opens the Output panel
- **THEN** the panel lists every channel that session has opened

#### Scenario: No followed editor

- **WHEN** the user opens the Output panel with no editor tab open
- **THEN** the panel lists no channels and shows no error
