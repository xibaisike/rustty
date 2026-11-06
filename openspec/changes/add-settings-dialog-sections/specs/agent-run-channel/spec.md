# Spec Delta

## ADDED Requirements

### Requirement: Runtime engine registry editing

When the server was started with an engines configuration path, it SHALL expose an authenticated route that returns the current public registry and accepts a whole-registry replacement. A replacement SHALL be validated as a unit before anything is written; invalid input SHALL leave both the stored file and the live registry unchanged. A valid replacement SHALL be written atomically, SHALL preserve every non-engine key in the document, and SHALL apply to runs created afterward without a restart.

#### Scenario: Replacing the registry
- **WHEN** an authenticated client replaces the registry with a valid document
- **THEN** the route returns the stored public registry and a run created afterward uses the new templates

#### Scenario: Invalid replacement is rejected whole
- **WHEN** any engine in the replacement has an empty name or command, an invalid prompt channel, or a malformed base URL
- **THEN** the request fails with a field-specific error and neither the file nor the live registry changes

#### Scenario: Non-engine keys survive
- **WHEN** the engines document also contains unrelated top-level keys
- **THEN** those keys retain their values after a replacement

#### Scenario: In-flight runs are unaffected
- **WHEN** the registry is replaced while a run is executing
- **THEN** that run continues with the template it started with

#### Scenario: Editing unavailable without a config path
- **WHEN** the server was started without an engines configuration path
- **THEN** the read route still reports the empty registry, writes are rejected with an explanation, and no file is created

### Requirement: Engine public configuration

Each engine's public configuration SHALL include an ordered list of model identifiers, an optional base URL, and an optional API-key environment-variable name, plus whether the server currently holds a non-empty value for that variable. No response SHALL include the variable's value or any other secret.

#### Scenario: Public listing shows configuration
- **WHEN** a client lists engines
- **THEN** each engine shows its models in order, its base URL or null, and its API-key variable name or null

#### Scenario: Key presence is visible without the value
- **WHEN** an engine's API-key variable is set on the server
- **THEN** the listing reports it as set and contains no key material

#### Scenario: Unset key is reported
- **WHEN** an engine's API-key variable is unset or empty on the server
- **THEN** the listing reports it as unset and a run requiring it is rejected

### Requirement: Run-time model substitution

A run template MAY reference `{model}` inside an argument or environment value. The server SHALL replace it with the run's resolved model. When the template lists models, a requested model MUST be one of them; an omitted model SHALL resolve to the first listed model. An unmatched model, or a template that references `{model}` without a resolvable model, SHALL reject the run before spawning.

#### Scenario: Requested model is substituted
- **WHEN** a run requests a model listed by its engine and the template's arguments contain `{model}`
- **THEN** the spawned argument carries the requested model

#### Scenario: Omitted model uses the first listed
- **WHEN** a run omits the model and the template lists models and references `{model}`
- **THEN** the first listed model is substituted

#### Scenario: Unknown model is rejected
- **WHEN** a run requests a model that the engine does not list
- **THEN** the request is rejected and nothing is spawned

#### Scenario: Missing referenced model rejects the run
- **WHEN** a template references `{model}` and neither the run nor the template supplies one
- **THEN** the run is rejected before spawning

### Requirement: Run-time base URL substitution

A run template MAY reference `{baseUrl}` inside an argument or environment value. The server SHALL replace it with the template's base URL. A template that references `{baseUrl}` without defining a base URL SHALL cause the run to be rejected before spawning.

#### Scenario: Base URL is substituted
- **WHEN** the template has a base URL and an environment value contains `{baseUrl}`
- **THEN** the child receives the base URL in that environment value

#### Scenario: Missing base URL rejects the run
- **WHEN** a template references `{baseUrl}` but defines no base URL
- **THEN** the run is rejected before spawning

## MODIFIED Requirements

### Requirement: Engine template registry

The server SHALL expose agent engines only as named templates from its own configuration, each defining command, arguments, environment with server-side-resolved secret references, the prompt delivery channel, and resume-flag placement. Clients SHALL select an engine by name only; the server SHALL reject a run request naming an engine absent from the registry, and no API response SHALL expose a secret value. When an engines configuration path is configured, the named-template set SHALL be replaceable at runtime through the authenticated editing route, and the editing route's validation SHALL be at least as strict as startup loading: names non-empty, commands non-empty, argument and environment values strings, and every secret reference well-formed. Saving a reference whose variable is unset SHALL be allowed; the run that needs it is what fails.

#### Scenario: Unknown engine rejected
- **WHEN** a run request names an engine absent from the registry
- **THEN** the server rejects the request and spawns nothing

#### Scenario: Secrets stay server-side
- **WHEN** a client lists engines or reads any agent-run API response
- **THEN** it receives engine names and non-secret template fields but never a secret value

#### Scenario: Edited engine is immediately selectable
- **WHEN** a client adds an engine through the editing route
- **THEN** a subsequent run request naming that engine is accepted without a server restart

### Requirement: Piped run spawn

A run creation request carrying engine name, working directory, prompt, optional session identifier, optional model, and optional skill ids SHALL spawn the templated command as a child process with piped standard streams — no pseudo-terminal — in the requested working directory, deliver the prompt through the template's channel, apply the template's resume flag when a session identifier is present, inject the template's resolved environment, and return a run identifier. The model SHALL be resolved and substituted as specified for run-time substitution; skill ids SHALL be resolved as specified by the agent skills capability. An unresolvable model, skill id, or secret SHALL reject the request before any process starts.

#### Scenario: Spawn with resume
- **WHEN** a run request includes a session identifier
- **THEN** the spawned command carries the template's resume flag with that identifier and receives the prompt via the template's channel

#### Scenario: No PTY artifacts
- **WHEN** a run streams output to attached clients
- **THEN** the delivered bytes contain no control sequences or line breaks introduced by a pseudo-terminal

#### Scenario: Model and skills travel with the run
- **WHEN** a run request includes a model and skill ids
- **THEN** the model is substituted into the template and the resolved skill index is part of what the engine receives, without changing the run's engine selection
