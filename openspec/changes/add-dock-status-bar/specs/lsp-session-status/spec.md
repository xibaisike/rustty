# Spec Delta

## Purpose

App-side observation and control of the language-server sessions behind ttyx's editors: which server serves the file the user is working on, what state its session is in, and how the user restarts, stops, starts, and inspects it.

## ADDED Requirements

### Requirement: Server for the focused file

The status item SHALL show the language server serving the file the user is working on, resolved from the served catalog exactly as the editor attaches: the first detected, enabled entry claiming the file's extension. When no editor tab is active or no entry claims the file, the item SHALL render nothing.

#### Scenario: The focused file's server is shown

- **WHEN** a detected, enabled catalog entry claims the focused file's extension
- **THEN** the item names that entry

#### Scenario: An unclaimed file shows nothing

- **WHEN** no catalog entry claims the focused file's extension
- **THEN** the item renders nothing

#### Scenario: No editor tab shows nothing

- **WHEN** no editor tab is active
- **THEN** the item renders nothing

### Requirement: Session state exposure

The app SHALL expose the live state of every language-server session — connecting, ready, dead, or stopped by the user — together with the preset and workspace root that identify it and the editors attached to it, and SHALL notify observers whenever any of that changes.

#### Scenario: State follows the session lifecycle

- **WHEN** a session connects, becomes ready, or dies
- **THEN** observers see the new state without asking again

#### Scenario: Every live session is enumerable

- **WHEN** several sessions are live
- **THEN** each appears with its preset, workspace root, and attached editors

### Requirement: Unattached states are explained

When the focused file's server exists in the catalog but no session is attached, the item SHALL say why: the server's command was not found on the server host, with the entry's install hint, or the entry is switched off in settings, with an action that enables it.

#### Scenario: A missing server reports its install hint

- **WHEN** the claiming entry's command was not detected
- **THEN** the item reports the server as not installed and offers its install hint

#### Scenario: A disabled server offers enabling

- **WHEN** the claiming entry is switched off in settings
- **THEN** the item reports it as disabled and offers to enable it

### Requirement: Restart a session

The user SHALL be able to restart the session serving the focused file. Restart SHALL end the current session and start a replacement for the same preset and workspace root, and every editor attached to that session SHALL reattach to the replacement.

#### Scenario: Restart replaces a ready session

- **WHEN** the user restarts a ready session
- **THEN** the current session ends and a replacement starts for the same preset and workspace root

#### Scenario: Every attached editor reattaches

- **WHEN** two editors share a session and the user restarts it
- **THEN** both reattach to the replacement

#### Scenario: Restart revives a dead session

- **WHEN** the user restarts a dead session
- **THEN** a replacement starts and the item leaves the dead state

#### Scenario: A failed restart is reported

- **WHEN** the replacement cannot start
- **THEN** the item reports the failure and the editors stay syntax-only

### Requirement: Stop and start a session

The user SHALL be able to stop the session serving the focused file. A stopped session SHALL end its server process and detach its editors, and SHALL stay stopped while the app runs — across closing and reopening files — until the user starts it again. The stopped state SHALL NOT survive a reload.

#### Scenario: Stop ends the session

- **WHEN** the user stops a ready session
- **THEN** the session ends, its editors fall back to syntax-only, and the item shows the session as stopped

#### Scenario: A stopped session does not reattach

- **WHEN** a session is stopped and the user opens another file of that type under the same workspace root
- **THEN** no session starts and the file opens syntax-only

#### Scenario: Start reattaches the open editors

- **WHEN** the user starts a stopped session
- **THEN** a session starts and every still-open editor of that workspace root reattaches

#### Scenario: Reload clears the stopped state

- **WHEN** the app reloads after a session was stopped
- **THEN** the stop no longer applies and the next opened file attaches normally

### Requirement: Session log buffer

The app SHALL keep a bounded log buffer per session holding the server's stderr stream and the messages it sends to the client. The buffer SHALL stay within a fixed capacity by dropping its oldest entries, and SHALL remain readable after the session dies.

#### Scenario: Entries accumulate while the session runs

- **WHEN** the server writes to stderr or sends a message to the client
- **THEN** the entry appears in that session's buffer

#### Scenario: The buffer stays bounded

- **WHEN** a server produces more than the buffer's capacity
- **THEN** the oldest entries are dropped and the newest entries are kept

#### Scenario: Logs survive the session's death

- **WHEN** a session dies
- **THEN** its buffer stays readable until the session is started again or the app reloads

#### Scenario: A session without log output says so

- **WHEN** a session produced no stderr and no client messages
- **THEN** the menu states that the session logged nothing

### Requirement: Status item actions

The item's menu SHALL offer the actions valid for the session's current state — restart and stop for a live session, start for a stopped one, restart for a dead one — together with that session's log.

#### Scenario: A ready session offers restart and stop

- **WHEN** the focused file's session is ready
- **THEN** the menu offers restart, stop, and the session log

#### Scenario: A stopped session offers start

- **WHEN** the focused file's session is stopped by the user
- **THEN** the menu offers start and the session log

#### Scenario: A dead session offers restart

- **WHEN** the focused file's session is dead
- **THEN** the menu offers restart and the session log
