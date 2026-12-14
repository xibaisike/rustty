# vscode-language-features Specification

## Purpose

Defines how ttyx's editor obtains language features from extensions installed in ttyx's local VS Code runtime: when extension-backed sessions are offered, how the workspace is opened, which features and diagnostics they provide, and how those sessions report failure and clean up.

## Requirements

### Requirement: Extension-backed catalog entry

When the VS Code server is configured, reports running, and ttyx's facade extension is installed, the language-server catalog SHALL list a reserved entry with id `vscode` before the registry presets. Its language map SHALL contain only languages contributed by installed extensions. In every other case the entry SHALL be absent and no extension-backed session SHALL start.

#### Scenario: Entry is offered when the backend is ready
- **WHEN** the VS Code server is configured and running and the facade extension is installed
- **THEN** the catalog lists the `vscode` entry first, with a detected status, a language map limited to languages contributed by installed extensions, and no initialization options or install hint

#### Scenario: Server is not running
- **WHEN** the VS Code server is not configured, is still starting, has failed, or the facade extension is not installed
- **THEN** the catalog omits the `vscode` entry and opening a file opens no extension-backed session

#### Scenario: No installed extension contributes a language
- **WHEN** the backend is ready but no installed extension contributes a language
- **THEN** the catalog omits the `vscode` entry

#### Scenario: Entry takes precedence and can be turned off
- **WHEN** both the `vscode` entry and a registry preset claim a file type
- **THEN** the file is served by the `vscode` entry, and the user's choice to disable that entry in Settings makes the file fall back to the registry preset

#### Scenario: Registry-only behavior is unchanged
- **WHEN** the `vscode` entry is absent
- **THEN** file lookup and session attachment behave exactly as they do without a VS Code server

### Requirement: Extension-backed session routing

A `/ws/lsp` request naming the `vscode` entry SHALL be served by a session bound to the extension host instead of a registry child process, using the same wire protocol and control frames as registry sessions. Such a request SHALL NOT spawn a registry preset and SHALL NOT let client-supplied fields select executables, arguments, or environment.

#### Scenario: Session starts for a claimed file
- **WHEN** a client opens `/ws/lsp` for the `vscode` entry with a workspace-relative path inside the file root
- **THEN** the server answers with a `ready` frame carrying the resolved workspace root and file root, and forwards JSON-RPC messages between the client and the extension-backed session

#### Scenario: Invalid path is rejected
- **WHEN** the requested path is empty, absolute, or outside the file root
- **THEN** the server answers an `invalid_path` error frame and closes the socket without starting a session

#### Scenario: Backend is unavailable
- **WHEN** a client requests the `vscode` entry while the VS Code server is not running or ttyx's relay is unreachable
- **THEN** the server answers an error frame and closes the socket without attempting a registry preset

### Requirement: Workspace root for extension-backed sessions

An extension-backed session's workspace root SHALL be the nearest ancestor directory of the opened file, at or below the file root, that contains a project marker; when no ancestor contains one, the file root SHALL be the workspace root. The resolved workspace root SHALL never be outside the file root.

#### Scenario: Nearest project marker wins
- **WHEN** the opened file lies under a directory containing a project marker
- **THEN** that directory is the session's workspace root

#### Scenario: No marker found
- **WHEN** no ancestor of the opened file at or below the file root contains a project marker
- **THEN** the file root is the session's workspace root

### Requirement: Trusted workspace and extension settings

An extension-backed session SHALL open its workspace root as a trusted workspace without prompting, and SHALL supply extension settings from the settings file in ttyx's VS Code user-data directory. Settings changes SHALL apply to sessions started after the change.

#### Scenario: Extension requiring trust runs
- **WHEN** an installed extension declares that it does not support untrusted workspaces
- **THEN** it runs in the session without any trust prompt

#### Scenario: Settings file is applied
- **WHEN** the settings file in the user-data directory contains values for an installed extension's settings
- **THEN** a session started afterwards uses those values

#### Scenario: Settings file is absent or unreadable
- **WHEN** the settings file does not exist or cannot be parsed
- **THEN** the session starts with default settings and the condition is reported in ttyx's server logs

### Requirement: Language features from installed extensions

An extension-backed session SHALL answer requests for completion, hover, signature help, definition, references, document symbols, and document formatting using the providers registered by installed extensions for the document's language. It SHALL advertise only the capabilities it supports.

#### Scenario: A provider answers
- **WHEN** the client requests a supported feature for a document whose language is served by an installed extension
- **THEN** the session returns that extension's result, or an empty result when the provider finds nothing

#### Scenario: No extension serves the language
- **WHEN** the client requests a supported feature for a document whose language has no installed extension provider
- **THEN** the session returns an empty result without failing the session

#### Scenario: Unsupported feature is not advertised
- **WHEN** the client performs the initialize handshake
- **THEN** the advertised capabilities are limited to the supported features

### Requirement: Editor content is what extensions see

Requests SHALL be evaluated against the editor's current unsaved document content, including changes made since the file was opened, without writing the file to disk.

#### Scenario: Unsaved edit is visible
- **WHEN** the user edits a document in the editor and requests a feature before saving
- **THEN** the result reflects the edited content

#### Scenario: Document is closed
- **WHEN** the editor closes the document or the user undoes the change
- **THEN** later requests reflect the closed state or the reverted content

### Requirement: Diagnostics from extensions

An extension-backed session SHALL publish diagnostics reported by installed extensions for open documents, and SHALL withdraw them when the extension clears them.

#### Scenario: Diagnostics are published
- **WHEN** an installed extension reports diagnostics for an open document
- **THEN** the client receives them as document diagnostics with their locations, severity, message, and related information

#### Scenario: Diagnostics are cleared
- **WHEN** the extension reports no diagnostics for a previously diagnosed document
- **THEN** the client receives an empty diagnostic set for that document

### Requirement: Session failure reporting

When an extension-backed session ends because the extension host, ttyx's relay, or the VS Code server exits or becomes unreachable, the client SHALL receive an exit frame carrying a bounded description of the reason, followed by a socket close. The session SHALL NOT be restarted automatically.

#### Scenario: VS Code server stops
- **WHEN** the VS Code server exits or is restarted while an extension-backed session is live
- **THEN** the client receives an exit frame with a bounded reason and the socket closes

#### Scenario: Extension host exits
- **WHEN** the extension host process of a live session exits unexpectedly
- **THEN** the client receives an exit frame with a bounded reason, the socket closes, and ttyx's terminals, files, and other sessions keep working

### Requirement: Session cleanup

Releasing the last editor claim on an extension-backed session SHALL end that session and its extension host. ttyx shutdown SHALL leave no extension host or relay listener running.

#### Scenario: Last editor leaves
- **WHEN** the last editor using an extension-backed session releases it or its socket closes
- **THEN** the session ends and its extension host process is terminated

#### Scenario: ttyx shuts down
- **WHEN** ttyx shuts down while extension-backed sessions are live
- **THEN** no extension host process and no relay listener survive

### Requirement: Facade extension installation

ttyx SHALL build its facade extension from source and install it into the configured extensions directory through the local extension CLI before other `.vsix` files, repeating the installation when the installed version differs from the built one. A failed installation SHALL be reported in status and SHALL NOT block ttyx startup or the remaining installations.

#### Scenario: Facade is installed at startup
- **WHEN** ttyx starts with the VS Code server configured and the facade is not installed or has a different version
- **THEN** the facade is installed through the local extension CLI before other `.vsix` files are installed

#### Scenario: Installation fails
- **WHEN** the facade installation fails
- **THEN** status reports the failure, ttyx continues to start, and the `vscode` catalog entry is absent

### Requirement: Relay is loopback-only

The relay that connects ttyx to the VS Code runtime SHALL listen on a literal loopback address only, SHALL accept only ttyx's framed language-protocol sessions, and SHALL connect only to the configured local VS Code server.

#### Scenario: Non-loopback address is refused
- **WHEN** configuration names a non-loopback relay address
- **THEN** startup fails with a clear reason instead of binding the address

#### Scenario: Relay reaches only the local server
- **WHEN** a session starts
- **THEN** the relay connects to the loopback address of ttyx's own VS Code server and to no other host

### Requirement: Toolchain environment for the extension host

The VS Code server process and the extension hosts it spawns SHALL inherit a `PATH` that includes the toolchain directories ttyx uses for its own language servers.

#### Scenario: Toolchain is reachable
- **WHEN** ttyx is started with a `PATH` that omits the toolchain directories
- **THEN** an extension can still run the toolchain's build tools from inside an extension-backed session
