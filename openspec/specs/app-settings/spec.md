# app-settings Specification

## Purpose

Defines the app's Settings dialog as the single surface for user configuration: which sections exist, which layer owns each section's values, and how changes are applied and persisted.

## Requirements

### Requirement: Settings dialog sections

The Settings dialog SHALL present exactly these sections in order: Appearance, Features, Hotkeys, Files, Agents, and Skills. It SHALL open from the shell's settings control and close on Escape, returning focus to the control that opened it. Each section SHALL render in its own tab panel, and only the active section's panel SHALL be mounted.

#### Scenario: Sections are reachable
- **WHEN** the user opens the Settings dialog
- **THEN** the tab list shows Appearance, Features, Hotkeys, Files, Agents, and Skills, with Appearance active

#### Scenario: Keyboard navigation between sections
- **WHEN** focus is on a section tab and the user presses the Left or Right arrow key
- **THEN** the adjacent tab becomes active, its panel renders, and focus follows the selection

#### Scenario: Escape closes and restores focus
- **WHEN** the dialog is open and the user presses Escape
- **THEN** the dialog closes and focus returns to the settings control in the shell

### Requirement: Client preference sections apply immediately

The Hotkeys, Files, and Skills sections SHALL apply each change as soon as it is made and persist it for the current device; they SHALL NOT require a Save action. Each of these sections SHALL offer a reset that restores its documented defaults. Appearance and Features SHALL keep their existing immediate-apply behavior.

#### Scenario: Change survives a reload
- **WHEN** the user changes a value in the Files section and reloads the app
- **THEN** the Files section and file opening behavior reflect the changed value

#### Scenario: Reset restores defaults
- **WHEN** the user activates the Hotkeys section's reset-all control
- **THEN** every action returns to its default chord and the override store is cleared

#### Scenario: No Save or Cancel for immediate sections
- **WHEN** the Hotkeys, Files, or Skills section is active
- **THEN** the section shows no Save or Cancel action for its values

### Requirement: Agents section saves explicitly

The Agents section SHALL edit a server-held draft and SHALL apply it only when the user saves. Saving SHALL validate the whole engine registry first, SHALL keep the draft on failure, and SHALL show the failing field's error inline. Cancel SHALL discard the draft; switching sections or closing the dialog with unsaved edits SHALL ask for confirmation before discarding.

#### Scenario: Edits are not applied before save
- **WHEN** the user changes an engine's model list and has not saved
- **THEN** a newly started run still uses the stored registry

#### Scenario: Invalid draft is rejected
- **WHEN** the draft contains an empty engine name or an empty command and the user saves
- **THEN** the save is rejected, the draft remains, and the offending field shows an error

#### Scenario: Server failure keeps the draft
- **WHEN** saving fails because the server rejects or cannot write the registry
- **THEN** the dialog reports the failure and leaves the draft unchanged for retry

#### Scenario: Leaving with unsaved changes asks first
- **WHEN** the user switches sections or closes the dialog with unsaved engine edits
- **THEN** the dialog asks whether to discard them before proceeding

### Requirement: Settings never display secret values

No Settings section SHALL render, prefill, or copy the value of an agent API key or any other secret. An environment-variable entry SHALL show only its name and whether the server currently has a non-empty value for it.

#### Scenario: Existing key is masked
- **WHEN** an engine's API-key environment variable is set on the server
- **THEN** the Agents section shows the variable name with a "set" indicator and no key material

#### Scenario: Missing key is distinguishable
- **WHEN** an engine's API-key environment variable is unset or empty on the server
- **THEN** the Agents section shows the variable name with an "unset" indicator

### Requirement: Corrupt local settings fall back to defaults

When a persisted client preference cannot be parsed or fails validation, the owning section SHALL load its documented defaults, SHALL keep the rest of the dialog usable, and SHALL overwrite the invalid entry on the next change.

#### Scenario: Malformed hotkey override
- **WHEN** the stored hotkey overrides are not valid JSON
- **THEN** the Hotkeys section shows default chords and the dialog still opens

#### Scenario: Unknown editor in a stored rule
- **WHEN** a stored file rule names an editor that is not Monaco, vim, or notebook
- **THEN** that rule is ignored, remaining rules still load, and the rule is dropped on the next save

### Requirement: Extensions section lists installed extensions by kind

The Settings dialog SHALL present an Extensions section that lists the installed extensions under a browser tab and a node tab. The list SHALL come from the same scan the app filters its browser-kind host from. Each row SHALL show the extension's name or identifier, its publisher, its version and the kind it resolves to.

#### Scenario: Installed extensions are listed by kind

- **WHEN** the user opens the Extensions section
- **THEN** the browser tab lists the extensions resolved to the worker kind and the node tab lists the extensions resolved to the node kind

#### Scenario: The list matches what is hosted

- **WHEN** an extension host is running
- **THEN** the browser tab lists exactly the extensions that host was initialized with, and the node tab lists the installed extensions no app host runs

#### Scenario: An extension that is not hosted says why

- **WHEN** an installed extension resolves to no kind
- **THEN** the section shows it with the reason it is not hosted

#### Scenario: The scan is unavailable

- **WHEN** the scan cannot be obtained
- **THEN** the section reports that the list is unavailable and does not present an empty list as though no extensions were installed
