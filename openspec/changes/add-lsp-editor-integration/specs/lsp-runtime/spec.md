# Spec Delta

## Purpose

The server-side language-server runtime: named LSP presets loaded from server configuration, PATH detection and catalog publication to clients, and the WebSocket stdio bridge that spawns, streams, and reaps language-server child processes on behalf of connected editors.

## ADDED Requirements

### Requirement: Language-server registry from server configuration

The server SHALL load language-server presets from the `lsp` key of the JSON document named by `--lsp-config`, ignoring other keys. Preset ids SHALL follow the engine-name charset rules, every preset SHALL carry a non-empty command, and an unreadable or invalid named file SHALL fail startup fast. With no flag the registry SHALL be empty and every LSP route SHALL stay mounted and reject work. Unknown keys inside a preset SHALL be tolerated so newer documents keep loading.

#### Scenario: Valid document loads
- **WHEN** `--lsp-config` names a document whose `lsp` section parses and validates
- **THEN** every preset becomes spawnable by id and keys outside `lsp` are ignored

#### Scenario: Invalid file fails startup
- **WHEN** the named file is missing, unreadable, or holds an invalid preset (empty command, bad id)
- **THEN** the server exits during startup with an error naming the file

#### Scenario: No flag means no servers
- **WHEN** the server runs without `--lsp-config`
- **THEN** the catalog endpoint reports an empty list and every spawn request is rejected

#### Scenario: Newer document keeps loading
- **WHEN** a preset contains keys this build does not know
- **THEN** the preset loads and spawns using the fields this build understands

### Requirement: Catalog and PATH detection endpoint

`GET /api/lsp/servers` SHALL sit behind the shared auth middleware and return one entry per preset: id, display name, the extension → language-id map, initialization options, install hint, and the detection result — the absolute path where the preset's command was found on the server's `PATH`, or null. All presets SHALL be detected within the one request. Environment variable values SHALL never be serialized.

#### Scenario: Detected server reports its path
- **WHEN** a preset's command exists on the server's `PATH`
- **THEN** its entry carries the resolved absolute path as the detection result

#### Scenario: Missing server reports null
- **WHEN** a preset's command is not on the server's `PATH`
- **THEN** its entry's detection result is null and the remaining fields are still complete

#### Scenario: Env values never serialized
- **WHEN** a preset declares environment variables, including secret references
- **THEN** the response contains no environment variable values

#### Scenario: Unauthenticated caller rejected
- **WHEN** a request arrives without valid credentials
- **THEN** the endpoint rejects it exactly like every other authenticated API route

### Requirement: Spawn by preset id only

The LSP WebSocket route SHALL sit behind the shared auth middleware and accept a preset id and a workspace-relative file path. The spawned child SHALL come solely from the registry entry — command, arguments, environment with secret references resolved from the server environment, and working directory. A request SHALL NOT be able to contribute any part of the command line or environment. An unknown preset id SHALL be answered with an error frame and a close, without spawning.

#### Scenario: Known preset spawns
- **WHEN** an authenticated socket names a registered preset and a valid workspace path
- **THEN** the child launches from the registry template and the bridge begins streaming

#### Scenario: Unknown preset rejected
- **WHEN** the socket names a preset id absent from the registry
- **THEN** the socket receives an error frame and closes and no process is spawned

#### Scenario: Client fields cannot inject argv
- **WHEN** a spawn request carries extra command, argument, or environment fields
- **THEN** they have no effect on the spawned process

### Requirement: Workspace root resolution

Before spawning, the server SHALL resolve the workspace root by walking up from the opened file's directory for the preset's root markers, never above the file root. When no marker is found within the file root, the file root itself SHALL be the workspace root. A request whose path resolves outside the file root SHALL be rejected. The resolved root SHALL be the child's working directory and SHALL be reported to the client.

#### Scenario: Marker ancestor wins
- **WHEN** the opened file's directory has no marker but an ancestor inside the file root does
- **THEN** that ancestor becomes the workspace root

#### Scenario: File-root fallback
- **WHEN** no ancestor within the file root contains any of the preset's markers
- **THEN** the child spawns with the file root as its workspace root

#### Scenario: Containment enforced
- **WHEN** the request path resolves outside the file root
- **THEN** the request is rejected without spawning

### Requirement: Framed stdio bridge

The bridge SHALL translate between the child's `Content-Length`-framed stdio and the WebSocket: every complete JSON-RPC message from the child SHALL be sent as exactly one text frame without header framing, and every text frame from the client SHALL reach the child's stdin with valid header framing. Messages SHALL NOT be reordered, merged, or split.

#### Scenario: Child message becomes one frame
- **WHEN** the child emits a header-framed JSON-RPC message on stdout
- **THEN** the socket delivers exactly one text frame containing that message

#### Scenario: Client frame becomes framed stdin
- **WHEN** the client sends a text frame
- **THEN** the child's stdin receives that message with a correct `Content-Length` header

#### Scenario: Batched output stays separated
- **WHEN** the child emits several framed messages within one stdout read
- **THEN** each message is delivered as its own text frame

### Requirement: Session lifecycle and exit reporting

Child exit SHALL be reported to the client as an exit frame carrying the exit code or signal and a bounded tail of the child's stderr, after which the socket SHALL close. Socket closure for any reason — including a vanished tab — SHALL kill a still-running child and reap it, so a language server never outlives the connection that spawned it.

#### Scenario: Crash is reported
- **WHEN** the language server exits while the socket is open
- **THEN** the client receives an exit frame with the code or signal and the stderr tail before the socket closes

#### Scenario: Disconnect kills the child
- **WHEN** the WebSocket closes while the child is running
- **THEN** the child is killed and reaped and no orphaned process remains

#### Scenario: Stderr stays bounded
- **WHEN** a child writes large volumes to stderr before exiting
- **THEN** the exit frame carries only a bounded tail, not the whole stream
