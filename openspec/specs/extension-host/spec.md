# extension-host Specification

## Purpose

TBD - created by archiving change add-app-extension-host. Update Purpose after archive.

## Requirements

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

### Requirement: Both extension-host kinds are hosted

The system SHALL host extensions in both the web-worker kind and the node-process kind, choosing the kind from each extension's declared `extensionKind` and available entry points, and SHALL answer both kinds from one host surface.

#### Scenario: A web extension runs in the worker kind

- **WHEN** an installed extension declares a `browser` entry point and a kind that resolves to the worker
- **THEN** the system activates it in a web-worker extension host

#### Scenario: A node extension runs in the node kind

- **WHEN** an installed extension declares a `main` entry point and a kind that resolves to the node process
- **THEN** the system activates it in a node extension host

#### Scenario: An extension without a usable entry point is not hosted

- **WHEN** an installed extension declares no entry point for the kind selected for it
- **THEN** the system does not activate it and reports it as not hosted

### Requirement: Worker-kind attachment follows the runtime's bootstrap contract

The system SHALL start a web-worker extension host with a single initialization message carrying its port map, SHALL accept a worker-created message port as the transport, and SHALL exchange readiness, initialization data and acknowledgement over that port before any extension call.

#### Scenario: No work before initialization

- **WHEN** a web-worker extension host has been created but has not received its initialization message
- **THEN** it performs no extension work and sends no protocol frames

#### Scenario: Handshake ordering

- **WHEN** the worker announces readiness
- **THEN** the host sends initialization data and the worker acknowledges it before any extension-host call is made

#### Scenario: Termination is a protocol message

- **WHEN** the host ends a worker extension-host session
- **THEN** it sends the runtime's terminate message over the port and the session ends without affecting other work

### Requirement: Node-kind attachment keeps the server-side handshake

The system SHALL open the local runtime's management and extension-host connections from the server, SHALL perform the control handshake and extension scan there, and SHALL forward the extension-host call leg to the browser host over an authenticated route.

#### Scenario: The browser host authors initialization data

- **WHEN** a node extension-host session becomes ready
- **THEN** the browser host supplies the initialization data and the extension host acknowledges it before any extension-host call is made

#### Scenario: The forwarded leg reaches only the local runtime

- **WHEN** a node extension-host session starts
- **THEN** the server connects only to the configured local runtime address

#### Scenario: Unauthenticated attachment is rejected

- **WHEN** a client attempts to attach to a node extension-host session without ttyx's configured authentication
- **THEN** the request is rejected and no extension-host session starts

### Requirement: One main thread per extension host

An extension host SHALL have exactly one main thread for its lifetime, and a workspace session SHALL be served by one host only.

#### Scenario: A session is claimed by one host

- **WHEN** a workspace session is claimed by the browser host
- **THEN** no other host answers extension-host calls for that session

#### Scenario: The existing language session is unaffected

- **WHEN** a client uses the existing extension-backed language session
- **THEN** it is served exactly as it is before this change

### Requirement: Host answers the extension-host call protocol

The host SHALL speak the proxy-identifier call protocol of the shipped runtime, SHALL answer calls with that protocol's reply kinds, and SHALL support cancellation for calls that declare it.

#### Scenario: A call is answered

- **WHEN** an extension host calls a host service the host implements
- **THEN** the host answers with the protocol reply for that result, including the empty, buffer, JSON and JSON-with-buffers forms

#### Scenario: A cancelled call is released

- **WHEN** a call that declares cancellation is cancelled before it is answered
- **THEN** the host releases the call and does not deliver a late result as an extension-visible failure

#### Scenario: The identifier table matches the runtime

- **WHEN** the host starts against the pinned runtime
- **THEN** its proxy-identifier table matches the order both shipped extension-host bundles create, and a mismatch is reported as drift

### Requirement: Editor-backed host services

The host SHALL answer the editor, document, clipboard, configuration, filesystem, editor-tab, quick-pick, window, status-bar, output and storage services from ttyx's editor and APIs, so an extension observes and changes the same state the user does.

#### Scenario: An extension edits the active document

- **WHEN** an extension applies an edit to the active text editor
- **THEN** the editor's document content and the extension's view of it both reflect the edit

#### Scenario: An extension reads editor state

- **WHEN** an extension reads the active editor, its selections or its visible ranges
- **THEN** the host answers with the editor's current state

#### Scenario: An extension changes configuration

- **WHEN** an extension updates a configuration value
- **THEN** later reads of that configuration return the updated value

#### Scenario: An extension uses workspace files

- **WHEN** an extension reads, writes, lists, creates or deletes a file inside the workspace
- **THEN** the host performs it through ttyx's file access and the result matches the file system state

#### Scenario: An extension uses the clipboard

- **WHEN** an extension writes text to the clipboard and later reads it
- **THEN** the host returns the same text

### Requirement: Workbench commands are executed by the host

The host SHALL execute the commands an extension invokes through the extension-host command service, SHALL activate extensions declaring an `onCommand` activation event for a command before executing it, and SHALL answer commands it does not implement with an error.

#### Scenario: Typing activates an onCommand extension

- **WHEN** the editor inserts text and the host executes the corresponding command
- **THEN** extensions declaring `onCommand` for that command are activated before it is executed

#### Scenario: An unimplemented command fails explicitly

- **WHEN** an extension invokes a command the host does not implement
- **THEN** the call fails with an error naming the command and no extension observes a successful empty result

#### Scenario: A contributed command runs in the extension host

- **WHEN** the host executes a command an installed extension registered
- **THEN** the extension host runs that command and its result is returned to the caller

### Requirement: Startup activation

The host SHALL let the extension host activate extensions that declare `onStartupFinished` after startup, and SHALL supply the configuration and performance-mark answers that activation depends on.

#### Scenario: Startup activation runs

- **WHEN** an extension host finishes initializing and an installed extension declares `onStartupFinished`
- **THEN** that extension is activated without the host sending an activation call for it

#### Scenario: Activation reads configuration

- **WHEN** an extension reads configuration during activation
- **THEN** the host answers from its configuration model instead of failing the activation

### Requirement: Unimplemented value-returning calls fail explicitly

The host SHALL answer an extension-host call it does not implement that returns a value with an error naming the service and method, and SHALL NOT answer it with a successful empty result.

#### Scenario: A value-returning call is rejected

- **WHEN** an extension host calls a value-returning method on a service the host does not implement
- **THEN** the host answers with an error naming the service and method

#### Scenario: The extension observes the failure

- **WHEN** an extension awaits a value-returning call the host does not implement
- **THEN** the extension receives the error instead of an empty value

### Requirement: Unimplemented calls are recorded

The host SHALL record every extension-host call it does not implement by service and method, and SHALL distinguish methods it knows but does not implement from methods absent from its own service table.

#### Scenario: An unimplemented call is recorded

- **WHEN** an extension host calls a method the host does not implement
- **THEN** the host records the service and method

#### Scenario: Never-seen methods are marked as drift

- **WHEN** the host records a method that is absent from its own service table
- **THEN** the record is marked as drift rather than as a known unsupported method

### Requirement: Extension resources are served under ttyx authentication

The system SHALL serve extension code and the worker extension-host bundle from ttyx's own HTTP surface, under its base path and behind its configured authentication, and SHALL confine served paths to the configured extensions directory.

#### Scenario: Extension code is fetched by the worker kind

- **WHEN** a worker extension host asks the host to resolve an extension file
- **THEN** the host answers with a URL under ttyx's base path from which the file can be fetched

#### Scenario: Path traversal is refused

- **WHEN** a request for an extension resource resolves outside the configured extensions directory, including through a symbolic link
- **THEN** the request is refused and no file content is returned

#### Scenario: Unauthenticated resource request is refused

- **WHEN** authentication is configured and an extension resource request omits or supplies invalid credentials
- **THEN** the request is refused

#### Scenario: Only installed extensions are served

- **WHEN** a resource is requested for a directory that is not an installed extension
- **THEN** the request is refused

### Requirement: Extension descriptions come from the host

The host SHALL supply the extension host with extension descriptions obtained from the local runtime's scan, and the extension host SHALL NOT read extension manifests from the file system.

#### Scenario: Descriptions are supplied at initialization

- **WHEN** an extension host is initialized
- **THEN** its initialization data carries the scanned extension descriptions, including identifiers, locations, activation events and contributions

#### Scenario: The extension host does not read manifests

- **WHEN** an extension host activates an installed extension
- **THEN** it obtains that extension's manifest data from the initialization data rather than by reading files

### Requirement: Extension-host failure ends only its session

When a worker or node extension host exits or becomes unreachable, the system SHALL end that extension-host session, report the reason, and keep the rest of ttyx working.

#### Scenario: The worker extension host exits

- **WHEN** a worker extension host terminates unexpectedly during a session
- **THEN** the session ends with a reported reason and ttyx's terminals, files and other sessions keep working

#### Scenario: The node extension host becomes unreachable

- **WHEN** the forwarded node extension-host leg closes during a session
- **THEN** the session ends with a reported reason and no other extension-host session is affected

### Requirement: Extensions run in the page origin

The system SHALL run web-worker extensions in the browser origin that serves ttyx, with ttyx's session attached, and SHALL host only extensions installed in the configured extensions directory.

#### Scenario: Only installed extensions are hosted

- **WHEN** the system starts an extension host
- **THEN** it hosts only the extensions present in the configured extensions directory

#### Scenario: An extension's own requests are authenticated

- **WHEN** a web-worker extension requests a resource from ttyx's own origin
- **THEN** the request carries ttyx's session, as the page's requests do
