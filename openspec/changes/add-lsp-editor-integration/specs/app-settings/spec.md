# Spec Delta

<!-- Stacks on the app-settings capability introduced by add-settings-dialog-sections
     (fully implemented, pre-archive). The MODIFIED requirement below copies that
     change's delta text; this change MUST archive after it. -->

## MODIFIED Requirements

### Requirement: Settings dialog sections

The Settings dialog SHALL present exactly these sections in order: Appearance, Features, Hotkeys, Files, LSP, Agents, and Skills. It SHALL open from the shell's settings control and close on Escape, returning focus to the control that opened it. Each section SHALL render in its own tab panel, and only the active section's panel SHALL be mounted.

#### Scenario: Sections are reachable
- **WHEN** the user opens the Settings dialog
- **THEN** the tab list shows Appearance, Features, Hotkeys, Files, LSP, Agents, and Skills, with Appearance active

#### Scenario: Keyboard navigation between sections
- **WHEN** focus is on a section tab and the user presses the Left or Right arrow key
- **THEN** the adjacent tab becomes active, its panel renders, and focus follows the selection

#### Scenario: Escape closes and restores focus
- **WHEN** the dialog is open and the user presses Escape
- **THEN** the dialog closes and focus returns to the settings control in the shell

## ADDED Requirements

### Requirement: LSP section shows the served catalog read-only

The LSP section SHALL list the catalog served by the server, one row per preset: display name, covered extensions, detection status — checking, the resolved server path, or not found on the server's `PATH` — and, while not found, the preset's install hint (command and documentation link). Detection status SHALL be refreshed each time the section is opened. The section SHALL offer no way to create, edit, or remove presets: the registry is server configuration.

#### Scenario: Detected server shows its path
- **WHEN** the section opens and a preset's CLI is on the server's `PATH`
- **THEN** the row shows the resolved path as its status

#### Scenario: Missing server shows the install hint
- **WHEN** a preset's CLI is not on the server's `PATH`
- **THEN** the row shows the not-found status together with its install command and documentation link

#### Scenario: Status refreshes on open
- **WHEN** the user leaves the section and returns after the server environment changed
- **THEN** the rows show freshly detected statuses

#### Scenario: Empty registry explained
- **WHEN** the server has no language-server registry configured
- **THEN** the section explains that no language servers are configured and lists no rows

#### Scenario: No editing affordances
- **WHEN** the user examines the section
- **THEN** no control offers to add, change, or delete a preset

### Requirement: Per-device LSP enablement switch

Each catalog row SHALL carry an enable switch that applies immediately and persists for the current device through the settings persistence store, with a section reset restoring the defaults. A detected preset SHALL default to enabled; the switch is the opt-out. A preset SHALL attach to editors only when it is both enabled and detected. Disabling a preset SHALL close its running sessions in the current tab and prevent new ones.

#### Scenario: Detected defaults to enabled
- **WHEN** a preset's CLI is detected and the user never touched its switch
- **THEN** the switch is on and matching files attach sessions

#### Scenario: Opt-out survives reload
- **WHEN** the user disables a preset and reloads the app
- **THEN** the preset is still disabled and matching files open syntax-only

#### Scenario: Disabling closes live sessions
- **WHEN** the user disables a preset that has a running session in this tab
- **THEN** that session's socket closes and the server-side child is killed

#### Scenario: Corrupt stored enablement falls back
- **WHEN** the stored LSP enablement payload is unparseable or of a wrong version
- **THEN** the section falls back to the detected-enabled defaults like every other persisted settings store

#### Scenario: Reset restores defaults
- **WHEN** the user activates the section's reset
- **THEN** every switch returns to its detected-enabled default and the stored overrides are cleared
