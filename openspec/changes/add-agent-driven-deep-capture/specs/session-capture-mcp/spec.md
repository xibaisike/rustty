# Spec Delta

## Purpose

Expose a session-scoped MCP tool surface through which a capture agent drives deep capture of a terminal session, with all safety guarantees (key vocabulary, foreground gating, restore, bounds) enforced server-side rather than entrusted to the agent.

## ADDED Requirements

### Requirement: Session-scoped capture MCP endpoint

The system SHALL expose an MCP endpoint (streamable HTTP) serving the capture tools for exactly one terminal session per capture, authorized by an unguessable per-capture token issued when the capture job starts. Requests without a valid token SHALL be rejected, and a token SHALL NOT grant access to any session other than the one its capture was created for.

#### Scenario: Valid token discovers the capture tools
- **WHEN** an MCP client connects with the token issued for a running capture
- **THEN** the tool list includes the capture tools and calls operate on that capture's session only

#### Scenario: Missing or wrong token is rejected
- **WHEN** an MCP request arrives without a token or with a token that does not match a running capture
- **THEN** the request is rejected and no session state is read or modified

#### Scenario: Token cannot address another session
- **WHEN** a client presents a valid token for session A
- **THEN** no tool input can redirect the call to session B; the target session is fixed by the token

### Requirement: Capture context tool

The system SHALL provide a context tool returning the session's foreground app name and command line, its working directory, the terminal dimensions, and the current visible screen text, without writing anything to the PTY.

#### Scenario: Agent inspects the session before acting
- **WHEN** the agent calls the context tool
- **THEN** it receives foreground app, command line, cwd, size, and visible screen text, and the session's screen and scroll position are unchanged

### Requirement: Named-key sending with server-side settle

The system SHALL provide a key-sending tool that accepts only a fixed vocabulary of named keys (at minimum: space, enter, up, down, page_up, page_down, home, end, g, G, q, esc), maps them to bytes server-side, waits for the grid to settle, accumulates the resulting frame server-side, and returns the new screen text, pages captured so far, and remaining budget. Raw byte sequences and names outside the vocabulary SHALL be rejected without any PTY write.

#### Scenario: Paging returns a settled screen
- **WHEN** the agent sends `page_down` while a pager owns the foreground
- **THEN** the server writes the mapped bytes, waits for the grid to settle, stores the frame, and returns the new screen text and updated page count

#### Scenario: Raw bytes are not expressible
- **WHEN** a tool call supplies a key name outside the vocabulary or any raw byte/escape sequence
- **THEN** the call is rejected and nothing is written to the PTY

#### Scenario: Captured content stays server-side
- **WHEN** frames accumulate across many key sends
- **THEN** the stitched document is built from the server-stored frames at finalization, not from content echoed through the agent's output

### Requirement: Sanitized pager search

The system SHALL provide a search tool that sends the pager's search command with the agent-supplied text, rejecting any text containing control characters before anything is written.

#### Scenario: Search navigates the pager
- **WHEN** the agent searches for a plain-text term
- **THEN** the search keystrokes are sent, the grid settles, and the resulting screen is returned like a key send

#### Scenario: Control characters are rejected
- **WHEN** the search text contains control characters (e.g. CR, ESC, Ctrl-C)
- **THEN** the call is rejected and nothing is written to the PTY

### Requirement: Foreground gate on every PTY write

Before every PTY write initiated by a capture tool (key send, search, or restore), the server SHALL verify the session's foreground process is still the original non-shell app recorded at capture start. If the foreground has become the session's shell or a different app, the write SHALL NOT happen and the change SHALL be reported to the caller.

#### Scenario: Keys never land in a shell
- **WHEN** the pager exits mid-capture (foreground becomes the shell) and the agent sends another key
- **THEN** the write is refused, the app change is reported, and the shell receives no injected input

#### Scenario: Restore is gated too
- **WHEN** capture terminates after the foreground app has already exited
- **THEN** registered restore keys are not written and the restore outcome is reported as skipped

### Requirement: Agent-registered restore, fail-closed

The system SHALL require restore keys (same named vocabulary) to be registered via a restore-registration tool before any key send or search is accepted; registration SHALL be replaceable at any time. The server SHALL execute the currently registered keys on every capture termination path — normal finish, abort, agent crash or exit, and server-enforced timeout — subject to the foreground gate.

#### Scenario: No scrolling before restore is registered
- **WHEN** the agent's first key send arrives before any restore registration
- **THEN** the call is rejected with an error directing the agent to register restore first

#### Scenario: Crash still restores
- **WHEN** the agent process dies mid-capture with restore keys registered and the original app still foreground
- **THEN** the server executes the registered keys and releases the session's capture lock

#### Scenario: Registration can evolve
- **WHEN** the agent replaces its restore registration after changing strategy
- **THEN** the newest registration is the one executed at termination

### Requirement: Server-enforced capture bounds

The system SHALL enforce a maximum page count and an overall capture deadline regardless of agent behavior, and SHALL report remaining budget in tool responses. When a bound is exceeded or the agent stops responding within the deadline, the capture SHALL fail, registered restore SHALL execute (gated), and the capture lock SHALL be released.

#### Scenario: Page bound terminates a runaway agent
- **WHEN** accumulated pages reach the server's page cap
- **THEN** further key sends are refused, the capture fails with a bounds error, and restore executes

#### Scenario: Unresponsive agent cannot hold the session
- **WHEN** the agent makes no tool calls until the overall deadline elapses
- **THEN** the server terminates the capture, executes gated restore, and releases the lock without waiting for the agent

### Requirement: Single capture per session

The system SHALL allow at most one active deep capture per session; a second request while one is active SHALL be rejected without disturbing the running capture.

#### Scenario: Concurrent deep request is turned away
- **WHEN** a deep capture is requested for a session that already has one running
- **THEN** the request is rejected with an in-progress error and the running capture continues

### Requirement: Capture finalization and abort

The system SHALL provide a finish tool that stitches the server-accumulated frames, renders and persists a `deep`-typed HTML snapshot, executes gated restore, releases the capture lock, and returns the snapshot identity; and an abort tool that discards accumulated frames, executes gated restore, releases the lock, and records the agent's reason. Neither tool SHALL require the captured content to pass through the agent's output.

#### Scenario: Finish produces the snapshot
- **WHEN** the agent calls finish after paging through content
- **THEN** a `deep` snapshot built from the accumulated frames is persisted and listed, restore executes, and the lock is released

#### Scenario: Abort leaves no snapshot
- **WHEN** the agent calls abort with a reason (e.g. content not capturable)
- **THEN** no snapshot file is created, gated restore executes, the lock is released, and the reason is reported in the capture result