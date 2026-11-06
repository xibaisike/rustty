# Spec Delta

## Purpose
The server-side agent run channel: named engine templates with server-side secret injection, piped non-PTY spawn, verbatim byte streaming over a dedicated WebSocket, an append-only per-run log with byte-offset reconnect replay, and run lifecycle management behind the existing authentication.

## ADDED Requirements

### Requirement: Engine template registry
The server SHALL expose agent engines only as named templates from its own configuration, each defining command, arguments, environment with server-side-resolved secret references, the prompt delivery channel, and resume-flag placement. Clients SHALL select an engine by name only; the server SHALL reject a run request naming an engine absent from the registry, and no API response SHALL expose a secret value.

#### Scenario: Unknown engine rejected
- **WHEN** a run request names an engine absent from the registry
- **THEN** the server rejects the request and spawns nothing

#### Scenario: Secrets stay server-side
- **WHEN** a client lists engines or reads any agent-run API response
- **THEN** it receives engine names and non-secret template fields but never a secret value

### Requirement: Piped run spawn
A run creation request carrying engine name, working directory, prompt, and optional session identifier SHALL spawn the templated command as a child process with piped standard streams — no pseudo-terminal — in the requested working directory, deliver the prompt through the template's channel, apply the template's resume flag when a session identifier is present, inject the template's resolved environment, and return a run identifier.

#### Scenario: Spawn with resume
- **WHEN** a run request includes a session identifier
- **THEN** the spawned command carries the template's resume flag with that identifier and receives the prompt via the template's channel

#### Scenario: No PTY artifacts
- **WHEN** a run streams output to attached clients
- **THEN** the delivered bytes contain no control sequences or line breaks introduced by a pseudo-terminal

### Requirement: Verbatim byte streaming
The server SHALL forward a run's stdout bytes to attached clients exactly as received and in order, tagged with the run identifier, and SHALL forward stderr on a separately tagged channel; the server SHALL NOT parse, reframe, or alter stream bytes. Child process exit SHALL be reported to attached clients with its exit code.

#### Scenario: Bytes pass through unchanged
- **WHEN** an engine emits newline-delimited JSON lines longer than any terminal width
- **THEN** clients receive the identical bytes with no added wrapping or reframing

#### Scenario: Stderr separated
- **WHEN** the engine writes diagnostics to stderr while emitting events on stdout
- **THEN** clients receive the diagnostics on the stderr channel and the stdout channel stays parseable

#### Scenario: Exit reported
- **WHEN** the child process exits
- **THEN** attached clients receive an exit notification carrying the exit code

### Requirement: Append-only run log
The server SHALL append each run's stdout bytes to a durable per-run log as they are produced, so the log equals the streamed byte sequence exactly. The log SHALL outlive client connections and remain available for replay after the run exits, until removed by the server's cleanup policy.

#### Scenario: Log equals stream
- **WHEN** a run has streamed N stdout bytes to its clients
- **THEN** its log contains exactly those N bytes in order

#### Scenario: Log outlives disconnection
- **WHEN** every client detaches while a run continues
- **THEN** the run keeps executing and its log keeps growing

### Requirement: Reconnect replay from byte offset
A client attaching to a run's stream SHALL supply the count of log bytes it has already persisted; the server SHALL replay the log tail from that offset and then continue with live frames, so a reconnecting client receives every byte exactly once. An offset equal to the log length SHALL attach live-only; an offset beyond the log length SHALL be rejected.

#### Scenario: Mid-run reattach
- **WHEN** a client reattaches with an offset below the log length while the run is live
- **THEN** it receives the log bytes after that offset followed by the live stream, without gaps or duplication

#### Scenario: Invalid offset rejected
- **WHEN** a client attaches with an offset greater than the log length
- **THEN** the server rejects the attachment

### Requirement: Run lifecycle and survival
The server SHALL list runs with their identifiers, engines, states, and exit codes once exited. A delete request SHALL terminate the run's child process and report its exit. Runs SHALL survive client disconnection and browser reload; they die with the server process, and the run registry SHALL start empty after a server restart.

#### Scenario: Listing runs
- **WHEN** a client lists agent runs
- **THEN** each run shows its identifier, engine, state, and exit code if exited

#### Scenario: Killing a run
- **WHEN** a client deletes a running run
- **THEN** its child process is terminated and attached clients receive the exit notification

#### Scenario: Server restart clears the registry
- **WHEN** the server restarts
- **THEN** no runs are listed and previously issued run identifiers are unknown

### Requirement: Authenticated agent-run access
Every agent-run HTTP route and the run WebSocket SHALL require the same authentication as the existing session APIs; unauthenticated requests SHALL be rejected without spawning or attaching to any run.

#### Scenario: Unauthenticated rejected
- **WHEN** a request without valid credentials reaches any agent-run route
- **THEN** it is rejected and no run is created or attached
