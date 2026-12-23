# vscode-extension-server Specification

## Purpose

Defines ttyx's locally owned VS Code extension-hosting backend: an imported runtime that operates independently of Hermes, its configuration and lifecycle, configured `.vsix` installation, and the authenticated management API.

## Requirements

### Requirement: Independently runnable local runtime

The integration SHALL provide a local VS Code runtime and launcher with the metadata, resources, and dependencies needed for extension hosting and extension CLI operations. After import and dependency installation, it SHALL operate without the external `core` checkout, Hermes workspace services, or modules resolved from that checkout.

#### Scenario: External checkout is unavailable
- **WHEN** the imported package and its dependencies are present but the original `core` checkout cannot be accessed
- **THEN** server startup and local `.vsix` installation and inventory operate using only the ttyx-owned package and configured data directories

#### Scenario: No Hermes services are configured
- **WHEN** the local runtime starts without Hermes plugins or configuration services
- **THEN** server initialization succeeds without attempting to initialize those services

#### Scenario: Required runtime resource is missing
- **WHEN** required runtime metadata, resources, or dependencies are missing
- **THEN** the integration reports the failure clearly without falling back to the external checkout

### Requirement: Opt-in server configuration

The integration SHALL activate only when a server package or launcher path is configured. Configuration SHALL name the local package or launcher, Node binary, extensions directory, user-data directory, optional `.vsix` directory, and loopback port, with documented defaults for omitted ancillary inputs.

#### Scenario: Server is not configured
- **WHEN** ttyx starts without a configured package or launcher path
- **THEN** no VS Code server child is spawned and the management API reports the integration as not configured

#### Scenario: Local package path is supplied
- **WHEN** configuration names the imported local package directory
- **THEN** ttyx starts that package's launcher rather than an external Hermes CLI or the loader-only runtime file directly

#### Scenario: Explicit configuration wins over defaults
- **WHEN** the extensions and user-data directories are supplied
- **THEN** the integration uses those directories and does not fall back to the platform defaults

#### Scenario: Platform defaults apply when omitted
- **WHEN** the package or launcher is configured but the extensions, user-data, or `.vsix` directories are omitted
- **THEN** they default to `$HOME/.local/share/rustty/extensions`, `$HOME/.local/share/rustty/data`, and `$HOME/.local/share/rustty/vsix` respectively

### Requirement: Managed server lifecycle

When configured, the server SHALL run as a ttyx-owned child process bound to loopback with authentication disabled, in its own process group, and SHALL be reported as running only after runtime initialization and readiness succeed within the startup timeout. Running SHALL describe server readiness, not extension activation. ttyx shutdown SHALL terminate and reap the child and terminate its process group.

#### Scenario: Readiness gate
- **WHEN** the child is spawned but runtime initialization or readiness has not completed
- **THEN** status reports starting rather than running

#### Scenario: Server becomes ready
- **WHEN** the runtime initializes and its readiness endpoint answers successfully within the startup timeout
- **THEN** status reports running with the bound loopback port

#### Scenario: Server has no compatible client connected
- **WHEN** the server is ready without a compatible VS Code client connection
- **THEN** status reports server readiness without claiming extensions have activated or become available in ttyx's Monaco editor

#### Scenario: Startup never blocks ttyx
- **WHEN** the launcher or Node binary is missing, runtime loading fails, or readiness times out
- **THEN** status reports failed with the reason while the rest of ttyx keeps serving requests

#### Scenario: Shutdown cleans up
- **WHEN** the ttyx server shuts down while the child is running
- **THEN** the child is terminated and reaped and its process group is terminated

### Requirement: Bounded crash recovery

An unexpected child exit SHALL trigger restart attempts with a bounded backoff and a fixed attempt limit. Status SHALL expose the restart count and the last failure reason; once the limit is reached the state SHALL remain failed without further automatic restarts.

#### Scenario: Crash restarts the server
- **WHEN** a running server exits unexpectedly and the attempt limit has not been reached
- **THEN** the integration starts a replacement and increments the reported restart count

#### Scenario: Repeated crashes stop restarting
- **WHEN** the attempt limit is reached
- **THEN** the state remains failed, no further automatic restart is attempted, and status carries the last exit reason

#### Scenario: Requested restart resets recovery
- **WHEN** a client requests a restart and the replacement becomes ready
- **THEN** the state returns to running and the attempt budget is reset

### Requirement: Startup `.vsix` installation

At startup, every regular file with a case-insensitive `.vsix` suffix in the configured or default `.vsix` directory SHALL be installed into the configured extensions directory before server start, in deterministic name order, using the local runtime's extension CLI. A failed file SHALL be reported individually and SHALL NOT abort ttyx startup or the remaining installations.

#### Scenario: All extensions are installed
- **WHEN** the configured directory contains several `.vsix` files
- **THEN** each is installed and the per-file results are reported

#### Scenario: A broken archive does not abort startup
- **WHEN** one file fails to install
- **THEN** the remaining files are still attempted and ttyx continues to start

#### Scenario: Missing or empty directory is a no-op
- **WHEN** the `.vsix` directory is absent or contains no `.vsix` files
- **THEN** no installation command runs and startup proceeds

#### Scenario: Non-vsix files are ignored
- **WHEN** the directory contains files without the `.vsix` suffix
- **THEN** those files are not passed to the installer

### Requirement: Installed extension inventory

The integration SHALL report the extensions installed in the configured extensions directory with their identifiers and, when available, versions, including extensions installed by earlier runs. Inventory SHALL describe installed packages rather than active extension-host processes.

#### Scenario: Inventory reports installed extensions
- **WHEN** a client requests the inventory while extensions are installed
- **THEN** the response lists each extension identifier and its version when available

#### Scenario: Inventory is empty
- **WHEN** no extensions are installed
- **THEN** the response is a successful empty list

### Requirement: Authenticated management API

Every management endpoint SHALL be mounted under the server's base path and protected by configured ttyx authentication, with same-origin validation for POST operations. Status SHALL report configured, state, process id when running, loopback base URL, restart count, last error, and resolved extensions and `.vsix` directories. The API SHALL allow re-syncing the `.vsix` directory and restarting the server.

#### Scenario: Unauthenticated management request is rejected
- **WHEN** authentication is configured and a management request omits or supplies invalid credentials
- **THEN** the request is rejected without touching the child or extensions

#### Scenario: Cross-origin modification is rejected
- **WHEN** a management POST has an origin that does not match an allowed server origin
- **THEN** the request is rejected without changing the server or installed extensions

#### Scenario: Status is available in every state
- **WHEN** a client requests status whether the integration is not configured, starting, running, or failed
- **THEN** the response describes that state without failing the request

#### Scenario: Re-sync installs files without racing the server
- **WHEN** a client requests a re-sync after adding a `.vsix` file while the server is running
- **THEN** the integration stops the server, installs files and reports individual results, and restarts the server without concurrent installation into its data directories

#### Scenario: Restart replaces the process
- **WHEN** a client requests a restart while the server is running
- **THEN** the old child is terminated and a new child is started through the readiness gate

### Requirement: Scanned extension descriptions

The integration SHALL expose an authenticated endpoint that reports the runtime's scanned extension descriptions together with its remote authority, obtained through the runtime's own extension scanner rather than by reading manifests. The endpoint SHALL NOT report the runtime's environment data, which describes the server's own paths, and SHALL NOT start an extension-host session.

#### Scenario: The scan reports what hosting needs

- **WHEN** a client requests the scan while the server is running
- **THEN** the response carries the remote authority and one description per scanned extension, each with its identifier, version, entry points, declared kind, activation events and location

#### Scenario: The scan reports no environment data

- **WHEN** a client requests the scan while the server is running
- **THEN** the response carries no environment data

#### Scenario: No session is started

- **WHEN** a client requests the scan
- **THEN** no extension-host session is created and no extension-host connection is opened

#### Scenario: The server is not available

- **WHEN** the integration is not configured, or the server is not running
- **THEN** the request fails with a reported reason and no scan is attempted

#### Scenario: An unauthenticated scan is rejected

- **WHEN** authentication is configured and a scan request omits or supplies invalid credentials
- **THEN** the request is rejected without contacting the runtime

### Requirement: The scan addresses each extension under the root it lives in

The integration SHALL report each scanned extension's location as the marker of the root the extension lives in — the configured extensions directory, or the runtime package's built-in extensions directory — followed by the path beneath that root, so a client addresses the extension without knowing the server's own paths. A location no root holds SHALL keep the path the runtime reported.

#### Scenario: An installed extension is addressed under the extensions root

- **WHEN** a scanned extension lives in the configured extensions directory
- **THEN** its location names that root's marker and the directory beneath it

#### Scenario: A built-in extension is addressed under the built-in root

- **WHEN** a scanned extension lives in the runtime package's built-in extensions directory
- **THEN** its location names the built-in root's marker and the directory beneath it

#### Scenario: A location no root holds keeps its path

- **WHEN** a scanned extension lives outside every root
- **THEN** its location keeps the path the runtime reported
