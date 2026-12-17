# Spec Delta

## ADDED Requirements

### Requirement: The app hosts each kind with its own extensions

The app SHALL start an extension host for each kind that has at least one installed extension resolved to it, and SHALL initialize each host with only the extensions resolved to that kind. A kind with no resolved extension SHALL NOT start.

#### Scenario: Both kinds have extensions

- **WHEN** the scan resolves at least one extension to the worker kind and at least one to the node kind
- **THEN** both extension hosts start, each initialized with only its own extensions

#### Scenario: Only one kind has extensions

- **WHEN** every resolved extension belongs to one kind
- **THEN** only that kind's extension host starts, and no worker and no socket are created for the other

#### Scenario: An unhosted extension is left out

- **WHEN** an installed extension resolves to no kind
- **THEN** it appears in no host's initialization data

#### Scenario: A built-in extension is not hosted

- **WHEN** the scan reports an extension the runtime ships as built-in, whose code lives in the runtime package rather than under the configured extensions directory
- **THEN** it appears in no host's initialization data and in no kind's list

### Requirement: One scan initializes both kinds

The app SHALL obtain the extension descriptions, remote authority and environment data from a single scan before starting any extension host, and SHALL initialize every host from it. When a node session's pipe announces its own scan, the app SHALL compare its authority and environment with the fetched scan and SHALL record a mismatch rather than adopting the pipe's values.

#### Scenario: Hosts start from one scan

- **WHEN** the app starts extension hosts
- **THEN** every host's initialization data is authored from the same fetched scan

#### Scenario: The pipe announces a different scan

- **WHEN** a node session's pipe announces an authority or environment that differs from the fetched scan
- **THEN** the mismatch is recorded and the host keeps the fetched authority and environment

### Requirement: Workspace folders come from ttyx's file root

The app SHALL initialize each extension host with ttyx's configured file root as its workspace folder, minted as a URI under the host's remote authority whose path is that root's real path. The app SHALL accept a list of folders so that further roots can be supplied later.

#### Scenario: The file root becomes the workspace folder

- **WHEN** an extension host is initialized
- **THEN** its workspace holds one folder whose URI path is the configured file root's real path

#### Scenario: A file outside the root has no workspace URI

- **WHEN** an open document lies outside the configured file root
- **THEN** no workspace URI is minted for it and it is not announced to the extension host

### Requirement: Extension resources are served regardless of the host opt-in

The system SHALL serve extension code and the worker extension-host bundle under ttyx's API namespace, behind its configured authentication, whether or not the browser extension-host opt-in is enabled, and SHALL keep confining served paths to the configured extensions directory and to the runtime package's built-in extensions directory. A resource path SHALL name the root it is served from, and a path that leaves the root it names SHALL be refused.

#### Scenario: Resources are served with the opt-in off

- **WHEN** the browser extension-host opt-in is disabled and an authenticated client requests an installed extension's file
- **THEN** the file is served

#### Scenario: A path names the root it is served from

- **WHEN** a resource request names the built-in extensions root rather than the configured extensions directory
- **THEN** the file is served from that root, and a path that leaves the root it names is refused

#### Scenario: Confinement is unchanged

- **WHEN** a resource request resolves outside the extensions directory it names, including through a symbolic link
- **THEN** the request is refused

### Requirement: Extension-host sessions follow the scan and the server

The app SHALL start extension hosts only after a successful scan while the opt-in is on, and SHALL end every session when the opt-in is turned off, the VS Code server stops or restarts, or a later scan fails. After an extension re-sync the app SHALL end the running sessions and bootstrap again.

#### Scenario: The opt-in is off

- **WHEN** the browser extension-host opt-in is disabled
- **THEN** no extension-host session starts

#### Scenario: The server stops

- **WHEN** the VS Code server stops or restarts while sessions are attached
- **THEN** every extension-host session ends with a reported reason and the rest of the app keeps working

#### Scenario: Extensions are re-synced

- **WHEN** the installed extensions are re-synced while sessions are attached
- **THEN** the running sessions end and the app bootstraps again from a fresh scan
