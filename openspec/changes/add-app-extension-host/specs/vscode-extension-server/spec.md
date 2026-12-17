# Spec Delta

## ADDED Requirements

### Requirement: Scanned extension descriptions

The integration SHALL expose an authenticated endpoint that reports the runtime's scanned extension descriptions together with its remote authority and environment data, obtained through the runtime's own extension scanner rather than by reading manifests. The endpoint SHALL NOT start an extension-host session.

#### Scenario: The scan reports what hosting needs

- **WHEN** a client requests the scan while the server is running
- **THEN** the response carries the remote authority, the environment data and one description per scanned extension, each with its identifier, version, entry points, declared kind, activation events and location

#### Scenario: No session is started

- **WHEN** a client requests the scan
- **THEN** no extension-host session is created and no extension-host connection is opened

#### Scenario: The server is not available

- **WHEN** the integration is not configured, or the server is not running
- **THEN** the request fails with a reported reason and no scan is attempted

#### Scenario: An unauthenticated scan is rejected

- **WHEN** authentication is configured and a scan request omits or supplies invalid credentials
- **THEN** the request is rejected without contacting the runtime
