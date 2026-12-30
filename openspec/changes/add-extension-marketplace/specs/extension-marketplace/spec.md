# Spec Delta

## Purpose

Lets a user browse an extension registry's gallery from inside ttyx and install, update or remove an extension in a single action, with a second tab listing the extensions ttyx is known to run.

## ADDED Requirements

### Requirement: The gallery lists extensions from the configured registry

The system SHALL list extensions from the configured registry's gallery, defaulting to Open VSX, and SHALL let the user search the gallery and page through its results. Each listed extension SHALL carry the identifier, display name, publisher, version and description the registry reports for it.

#### Scenario: Gallery results are listed

- **WHEN** the user opens the marketplace
- **THEN** the gallery lists extensions from the configured registry, each with its identifier, display name, publisher, version and description

#### Scenario: A search narrows the gallery

- **WHEN** the user searches the gallery for a term
- **THEN** the gallery lists the registry's results for that term

#### Scenario: Results page forward

- **WHEN** the user asks for the next page of results
- **THEN** the gallery lists the following page the registry reports for the same query

#### Scenario: A configured registry is used

- **WHEN** the registry's base URL is configured to another host
- **THEN** the gallery lists extensions from that host and not from the default registry

### Requirement: A row shows the publisher verification the registry reports

Each listed extension SHALL show the publisher verification the registry reports for it, and the system SHALL NOT present any gallery-installed extension's code as verified.

#### Scenario: A verified publisher is marked

- **WHEN** the registry reports a listed extension's publisher as verified
- **THEN** its row shows that mark

#### Scenario: An unverified publisher is not marked

- **WHEN** the registry does not report a listed extension's publisher as verified
- **THEN** its row shows no verification mark and still offers installation

### Requirement: A row reports the installed state

Each listed extension SHALL report whether it is installed and at which version, read from the same scan the app's extension host reads, and SHALL offer removal instead of installation for an installed extension.

#### Scenario: An installed extension offers removal

- **WHEN** a listed extension is present in the scan the app's host reads
- **THEN** its row reports it as installed at the scanned version and offers removal

#### Scenario: An extension that is not installed offers installation

- **WHEN** a listed extension is absent from the scan
- **THEN** its row reports it as not installed and offers installation

### Requirement: The compatible tab lists the curated catalog

A second tab of the marketplace SHALL list the extensions from the curated catalog at `packages/vscode/extension.json`, keyed by host kind and `publisher.name`, and each row SHALL offer install or removal by its identifier. A row SHALL report the declared version range as text only; the install SHALL resolve to the registry's latest version, and the declared range SHALL NOT be parsed or enforced. Whether a catalog extension is listed as installed SHALL come from the hosts' own scan, the same state the registry tab reads.

#### Scenario: The catalog tab lists the known extensions

- **WHEN** the user switches to the catalog tab
- **THEN** the tab lists each catalog entry with its publisher, its declared version range, and install or removal by identifier

#### Scenario: A catalog row's installed state follows the scan

- **WHEN** the hosts' scan reports a catalog extension installed
- **THEN** its row reports it as installed and offers removal, whatever range the catalog declares

### Requirement: An extension is installed in one action

The system SHALL install a listed extension by its identifier in a single user action, through the running runtime, without restarting the VS Code server and without writing into the operator's `.vsix` directory.

#### Scenario: One action installs

- **WHEN** the user activates install on a listed extension
- **THEN** the extension is installed and appears in the installed list

#### Scenario: The server is not restarted

- **WHEN** an install completes
- **THEN** the VS Code server keeps running as the process that was running before the install

#### Scenario: The `.vsix` directory is untouched

- **WHEN** an install completes
- **THEN** the operator's `.vsix` directory holds the same files it held before the install

### Requirement: Dependencies are installed with the extension

When an extension declares extension dependencies that are not installed, the system SHALL install those dependencies from the same registry before the extension itself, and SHALL report the outcome of each.

#### Scenario: Dependencies install first

- **WHEN** the user installs an extension that declares a dependency that is not installed
- **THEN** the dependency is installed before the extension, and the outcome of each is reported

#### Scenario: A failing dependency stops the install

- **WHEN** a declared dependency cannot be installed
- **THEN** the install reports the failing dependency and the extension is not reported as installed

### Requirement: An installed extension is removed in one action

The system SHALL remove an installed extension by its identifier in a single user action, SHALL report the runtime's refusal when another installed extension depends on it, and SHALL leave the extension's stored data in place.

#### Scenario: One action removes

- **WHEN** the user activates remove on an installed extension
- **THEN** the extension is no longer present in the installed list

#### Scenario: A dependent blocks the removal

- **WHEN** the user removes an extension that another installed extension depends on
- **THEN** the removal is refused with the reason the runtime reports, and the extension stays installed

#### Scenario: Stored data survives the removal

- **WHEN** an extension is removed and later installed again
- **THEN** the data the extension stored before its removal is still available to it

### Requirement: An installed extension can be updated

When the registry's latest version of an installed extension is newer than the installed version, the system SHALL offer the same single-action install to update it, and SHALL report the installed version after the update.

#### Scenario: An update is offered

- **WHEN** the registry's latest version of an installed extension is newer than the installed version
- **THEN** its row offers the install action as an update

#### Scenario: The update replaces the installed version

- **WHEN** the user activates the update
- **THEN** the installed version is the registry's version and the row no longer offers an update

#### Scenario: An up-to-date extension offers no update

- **WHEN** the installed version is the registry's latest version
- **THEN** its row offers no update

### Requirement: A mutation re-bootstraps the extension hosts

After an install, update or removal completes, the system SHALL end the running extension-host sessions and bootstrap again from a fresh scan, so that what the hosts run describes the installed set after the mutation.

#### Scenario: An installed extension is hosted

- **WHEN** an install completes while the browser extension-host opt-in is on
- **THEN** the running sessions end and a new session starts from a scan that includes the installed extension

#### Scenario: A removed extension is no longer hosted

- **WHEN** a removal completes
- **THEN** no session is initialized with the removed extension

#### Scenario: A failed mutation ends no session

- **WHEN** an install or removal fails
- **THEN** the running sessions keep running and no session ends

### Requirement: Installing does not enable hosting

Installing an extension SHALL NOT enable extension hosting: whether an installed extension runs SHALL keep following the browser extension-host opt-in, and the system SHALL report when installed extensions are not hosted.

#### Scenario: Install with the opt-in off

- **WHEN** an extension is installed while the browser extension-host opt-in is disabled
- **THEN** the extension is installed, no extension-host session starts, and the marketplace reports that installed extensions are not hosted

#### Scenario: Install with the opt-in on

- **WHEN** an extension is installed while the browser extension-host opt-in is enabled
- **THEN** the extension is hosted by the browser-kind session the app starts

### Requirement: Downloads come only from the configured registry

The system SHALL download an extension only from the configured registry, and SHALL refuse a download whose location is not under that registry's host, installing nothing.

#### Scenario: A registry location is downloaded

- **WHEN** an install resolves a download location under the configured registry's host
- **THEN** the download proceeds

#### Scenario: A foreign location is refused

- **WHEN** an install resolves a download location that names another host
- **THEN** the download is refused, nothing is installed, and the refusal is reported

### Requirement: An unreachable registry leaves the installed list usable

When the registry cannot be reached, the system SHALL report the gallery as unavailable with a way to retry, SHALL NOT present an empty gallery as though the registry had no extensions, and SHALL keep listing the installed extensions from the local scan.

#### Scenario: An unreachable registry is reported

- **WHEN** the registry cannot be reached
- **THEN** the marketplace reports that the gallery is unavailable and offers a retry

#### Scenario: The installed list is unaffected

- **WHEN** the registry cannot be reached
- **THEN** the installed extensions are still listed from the scan the app's host reads
