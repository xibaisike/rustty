# terminal-keepalive Specification

## Purpose
Keeps a live but quiet terminal WebSocket warm through intermediaries that reap idle connections, by having the client send application-level heartbeats only while the connection is idle in both directions, at an interval the server configures.

## Requirements

### Requirement: Heartbeats only while the connection is silent
The client SHALL send idle-heartbeat frames over an open terminal WebSocket only while neither direction has carried traffic since the previous beat; any keystroke sent or any server output received SHALL postpone heartbeating.

#### Scenario: Typing user produces no heartbeat
- **WHEN** the user types, resizes, or pages history continuously
- **THEN** the client sends no heartbeat frames, because real traffic already keeps the connection warm

#### Scenario: Server output alone counts as activity
- **WHEN** the user types nothing for minutes but the session keeps producing output
- **THEN** the client sends no heartbeat frames

#### Scenario: Fully idle connection beats periodically
- **WHEN** both directions have been silent for at least one heartbeat interval and the connection stays open
- **THEN** the client sends exactly one heartbeat frame per interval for as long as the silence continues

### Requirement: Heartbeat interval is configured by the server
The server SHALL deliver its configured WebSocket ping interval, in seconds, to every client in the initial preferences payload, and the client SHALL pace idle heartbeats at that interval. An interval of 0, or a server that does not deliver the value, SHALL disable heartbeats entirely.

#### Scenario: Server interval drives the cadence
- **WHEN** a server started with a 5-second ping interval accepts a connection that then goes silent
- **THEN** the client sends one heartbeat frame every 5 seconds while idle

#### Scenario: Interval of zero disables the feature
- **WHEN** the server's ping interval is 0
- **THEN** the client never sends heartbeat frames, matching the pre-existing behavior

#### Scenario: Old server without the field keeps legacy behavior
- **WHEN** a new client attaches to a server whose preferences payload carries no ping interval
- **THEN** the client sends no heartbeats and the connection behaves as before this change

### Requirement: Server ignores heartbeat frames without responding
The server SHALL accept heartbeat frames on any attached connection regardless of session writability, SHALL NOT interpret their contents, SHALL NOT emit any response frame for them, and SHALL NOT count them as terminal input.

#### Scenario: Heartbeat is invisible to the session
- **WHEN** a heartbeat frame arrives at the server for a running shell session
- **THEN** the server sends nothing back for it and the PTY receives no input bytes

#### Scenario: Read-only clients can still beat
- **WHEN** a client attached to a non-writable server sends a heartbeat frame
- **THEN** the connection remains open and no permission error is raised

### Requirement: Heartbeats live and die with the connection
The client SHALL run its idle timer only for the lifetime of one WebSocket connection, SHALL re-read the interval from preferences on every (re)connect, and SHALL stop beating immediately when the socket closes.

#### Scenario: Disconnect stops the timer
- **WHEN** the WebSocket closes while the connection is idle
- **THEN** no further heartbeat frames are sent on that socket

#### Scenario: Reconnect adopts refreshed preferences
- **WHEN** the socket reconnects and the server reports a different ping interval
- **THEN** subsequent idle heartbeats are paced at the new interval
