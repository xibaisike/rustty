# Spec Delta

## Purpose
The client-side translation layer between headless engines and the notebook: a versioned engine-agnostic cell event contract, per-engine adapters that map raw engine streams onto it (DSH headless first, mock replay for development), engine session-id capture for persistent cells, and the raw-byte persistence discipline that keeps reconnect offsets valid.

## ADDED Requirements

### Requirement: Cell event contract
The notebook SHALL consume engine output only through a versioned, engine-agnostic event contract covering: run start (with engine session identifier and working directory), lifecycle status, message chunks, tool calls and tool-call updates, subagent start and end, final answer, and run end (with status and structured error detail). An event failing validation SHALL be preserved as raw fallback content in the run's output and SHALL never crash the notebook or interrupt streaming.

#### Scenario: Malformed event contained
- **WHEN** an engine stream line fails contract validation
- **THEN** it is preserved as raw fallback content in the output and streaming continues

#### Scenario: Unknown event type preserved
- **WHEN** an engine emits an event type the contract does not define
- **THEN** the event is preserved as raw content without interrupting the run

### Requirement: Engine adapter interface
Each engine SHALL integrate as an adapter that builds run requests from notebook configuration, the cell's session reference, and the composed prompt, and that normalizes the engine's raw stream bytes into contract events. Adding an engine SHALL require only a new adapter and a server-side template, with no change to the notebook model or views.

#### Scenario: A new engine plugs in
- **WHEN** a new adapter is registered for an engine present in the server registry
- **THEN** its cells run, stream, and finalize through the same notebook UI without model or view changes

### Requirement: DSH headless adapter
The DSH adapter SHALL split received bytes into lines, strip carriage returns, parse newline-delimited JSON, and map events: the session event to run start carrying the session identifier and working directory; status events to lifecycle; the final event to the final answer; a turn end carrying an error reason to run end with that error's code and message. The session identifier from run start SHALL be recorded on the cell for later resume.

#### Scenario: Session event captured
- **WHEN** a DSH run emits its leading session event
- **THEN** the adapter produces run start carrying the session identifier and the cell records it

#### Scenario: Error turn ends the run
- **WHEN** a DSH run emits a turn end with an error reason
- **THEN** the adapter produces run end carrying the error code and message and the cell shows the failure

### Requirement: Mock replay adapter
A mock adapter SHALL replay recorded raw engine fixtures through the same normalization and persistence path as a real engine, so streaming, reconnect, and finalization behavior is exercisable without a live engine.

#### Scenario: Fixture-driven run
- **WHEN** a notebook bound to the mock engine runs a cell against a recorded fixture
- **THEN** the fixture's bytes flow through the contract into the same output materialization as a real run

### Requirement: Raw-byte persistence discipline
Bytes received for a run SHALL be persisted exactly as received, before any normalization; line splitting, carriage-return stripping, and JSON parsing SHALL occur only above the persistence layer, so the persisted byte length always remains a valid replay offset into the server's run log.

#### Scenario: Persisted equals received
- **WHEN** a client has persisted every byte of a run's stream
- **THEN** its sidecar is byte-identical to the received stream and its length is accepted by the server as a replay offset
