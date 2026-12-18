# Spec Delta

## ADDED Requirements

### Requirement: The app hosts the browser kind with the browser extensions

The app SHALL start an extension host only for the browser kind, and SHALL initialize it with only the scanned descriptions that ship a `browser` entry point. The app SHALL NOT start a node extension host. A scan with no description that ships a `browser` entry point SHALL start nothing.

#### Scenario: Browser extensions start in the browser worker

- **WHEN** the scan reports at least one installed extension that ships a `browser` entry point
- **THEN** the browser-kind worker starts, initialized with exactly those descriptions

#### Scenario: A node-kind extension is not hosted

- **WHEN** the scan reports an installed extension that ships no `browser` entry point
- **THEN** no node extension host starts, no socket is opened, and the extension appears in no host's initialization data

#### Scenario: A scan without browser extensions starts nothing

- **WHEN** every installed extension in the scan ships no `browser` entry point
- **THEN** no worker and no socket are created

#### Scenario: An unhosted extension is left out

- **WHEN** an installed extension ships no entry point a kind can load
- **THEN** it appears in no host's initialization data

#### Scenario: A built-in extension is not hosted

- **WHEN** the scan reports an extension the runtime ships as built-in, whose code lives in the runtime package rather than under the configured extensions directory
- **THEN** it appears in no host's initialization data and in no kind's list

### Requirement: One scan initializes the app's host

The app SHALL obtain the extension descriptions and remote authority from a single scan before starting any extension host, and SHALL initialize the host it starts from that scan's browser-kind descriptions. The full scan SHALL remain what the dialog and the configuration defaults read.

#### Scenario: The host starts from one scan

- **WHEN** the app starts an extension host
- **THEN** its initialization data is authored from the same fetched scan the dialog reads

### Requirement: The host is initialized with data the runtime can start from

The app SHALL author every field the runtime dereferences while it starts: the environment's workspace and global storage homes, and an `extensionLocation` whose path the runtime can join an entry point onto. The storage homes SHALL lie inside the workspace folder the host's own file access serves.

#### Scenario: The host resolves its storage paths

- **WHEN** the app initializes an extension host
- **THEN** its initialization data names a workspace storage home and a global storage home inside the workspace folder, and the host creates the workspace storage directory through its own file access

#### Scenario: An extension location the runtime can join

- **WHEN** the app initializes an extension host with a description the scan addresses by a root marker
- **THEN** the `extensionLocation` in its initialization data is a URI whose path begins with a slash and still names that root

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

The app SHALL start extension hosts only after a successful scan while the opt-in is on, and SHALL end every session when the opt-in is turned off, the VS Code server restarts, or the extensions are re-synced. A VS Code server that stops SHALL NOT end the browser-kind session: the worker runs in the page and keeps serving the extensions it has activated, and a call that needs the stopped server fails on its own. After a server restart or an extension re-sync the app SHALL end the running session and bootstrap again from a fresh scan.

#### Scenario: The opt-in is off

- **WHEN** the browser extension-host opt-in is disabled
- **THEN** no extension-host session starts

#### Scenario: The server stops

- **WHEN** the VS Code server stops while a browser-kind session is attached
- **THEN** the session keeps running, the extensions it activated keep answering, and no session ends

#### Scenario: The server restarts

- **WHEN** the VS Code server restarts while sessions are attached
- **THEN** every extension-host session ends with a reported reason and the app bootstraps again from a fresh scan

#### Scenario: Extensions are re-synced

- **WHEN** the installed extensions are re-synced while sessions are attached
- **THEN** the running sessions end and the app bootstraps again from a fresh scan
