# Spec Delta

## ADDED Requirements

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
