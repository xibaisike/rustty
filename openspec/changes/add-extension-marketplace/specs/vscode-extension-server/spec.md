# Spec Delta

## ADDED Requirements

### Requirement: Gallery endpoints

The integration SHALL expose authenticated endpoints that report the configured registry's search results and an extension's detail, SHALL refuse them with a reported reason when the integration is not configured or the server is not running, and SHALL NOT start an extension-host session to answer them.

#### Scenario: A search is answered

- **WHEN** a client requests a gallery search while the server is running
- **THEN** the response carries the registry's results for that query, each with its identifier, display name, publisher, version, description and icon location

#### Scenario: A detail is answered

- **WHEN** a client requests a listed extension's detail while the server is running
- **THEN** the response carries that version's download location, its manifest's entry points and engine range, and its declared dependencies

#### Scenario: The server is not available

- **WHEN** the integration is not configured, or the server is not running
- **THEN** the request fails with a reported reason and no registry request is made

#### Scenario: An unauthenticated gallery request is rejected

- **WHEN** authentication is configured and a gallery request omits or supplies invalid credentials
- **THEN** the request is rejected without contacting the registry

#### Scenario: No session is started

- **WHEN** a gallery request is answered
- **THEN** no extension-host session is created and no extension-host connection is opened

### Requirement: Extension installation and removal by identifier

The integration SHALL expose authenticated endpoints that install an extension by identifier together with its uninstalled dependencies, and remove an installed extension by identifier, through the running runtime. A mutation SHALL NOT restart the VS Code server and SHALL report each extension's outcome without exposing child process output.

#### Scenario: An install is answered

- **WHEN** a client requests an install while the server is running
- **THEN** the extension and its uninstalled dependencies are installed and the response reports the outcome of each

#### Scenario: A removal is answered

- **WHEN** a client requests the removal of an installed extension
- **THEN** the extension is removed and the response reports it

#### Scenario: A refused removal is reported

- **WHEN** the runtime refuses a removal because another installed extension depends on the target
- **THEN** the response reports the refusal and the extension stays installed

#### Scenario: Cross-origin mutation is rejected

- **WHEN** an install or removal request carries an origin that does not match an allowed server origin
- **THEN** the request is rejected without changing the installed extensions

#### Scenario: An unauthenticated mutation is rejected

- **WHEN** authentication is configured and an install or removal request omits or supplies invalid credentials
- **THEN** the request is rejected without contacting the runtime

#### Scenario: The server is not available

- **WHEN** the integration is not configured, or the server is not running
- **THEN** the request fails with a reported reason and no extension is installed or removed

#### Scenario: A failure exposes no child output

- **WHEN** a mutation fails
- **THEN** the response carries a bounded reason and none of the runtime's own process output
