# Spec Delta

## ADDED Requirements

### Requirement: Transport-agnostic LSP client

The kit's editor subpath SHALL export a language-server client built on a JSON-RPC engine over an injected minimal transport, with no knowledge of files, sockets, or any particular server. The client SHALL complete the initialize handshake from caller-provided options before any document synchronization, SHALL keep open documents synchronized incrementally, and SHALL answer server-initiated requests so a server never stalls waiting on the client.

#### Scenario: Handshake precedes synchronization
- **WHEN** a client is constructed against a live transport
- **THEN** it sends initialize with the caller-provided options and starts document synchronization only after the server's initialize result

#### Scenario: Server request answered
- **WHEN** the server sends a request the client handles (configuration lookup, progress creation, capability registration)
- **THEN** the client replies with a well-formed result and the server's startup continues

#### Scenario: Incremental change sync
- **WHEN** a bound document is edited
- **THEN** the client's change notification carries only the incremental edits with the next version number

### Requirement: Monaco language-intelligence wiring

When bound to an editor and its model, the client SHALL register providers against the loaded monaco runtime covering: published diagnostics as model markers, completion with resolve, hover, signature help, definition, references, document formatting, and document symbols. Unbinding SHALL clear the client's markers and dispose its registrations.

#### Scenario: Diagnostics become markers
- **WHEN** the server publishes diagnostics for a bound document
- **THEN** the model's markers reflect them with severity, range, message, and source

#### Scenario: Completion comes from the server
- **WHEN** the user triggers suggestions in a bound editor
- **THEN** the list is served from the language server, including resolve-provided details

#### Scenario: Unbind cleans up
- **WHEN** a bound client is detached from its editor
- **THEN** its markers are cleared and its provider registrations are disposed

### Requirement: CodeEditor LSP binding prop

The code editor component SHALL accept an optional binding prop that attaches one LSP client to the mounted editor and its model. The binding SHALL attach on mount, be released when the prop is removed or replaced, and be released on unmount. The component SHALL stay props-driven: the binding SHALL NOT make the kit fetch, spawn, or persist anything, and an editor without a binding SHALL behave exactly as before.

#### Scenario: Binding attaches on mount
- **WHEN** the code editor mounts with an LSP binding
- **THEN** the client binds to the created model and its language features go live

#### Scenario: Binding released on unmount
- **WHEN** a bound editor unmounts
- **THEN** the client detaches, clearing markers and disposing registrations

#### Scenario: Unbound editor unchanged
- **WHEN** no binding prop is provided
- **THEN** the editor's behavior is identical to its pre-LSP behavior

### Requirement: Built-in services yield to bound servers

For a document bound to an LSP client, the kit SHALL mute the built-in monaco semantic services of that language (TypeScript/JavaScript, JSON, CSS, HTML) so they publish no competing diagnostics; documents without a binding SHALL keep the built-in behavior.

#### Scenario: No duplicate diagnostics
- **WHEN** a TypeScript document is bound to an external language server
- **THEN** only the server's diagnostics appear as markers, not the built-in worker's

#### Scenario: Unbound documents keep built-ins
- **WHEN** a smart-service language document has no LSP binding
- **THEN** monaco's built-in semantic services behave as they do today
