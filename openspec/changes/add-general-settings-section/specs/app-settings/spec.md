# Spec Delta

## MODIFIED Requirements

### Requirement: Settings dialog sections

The Settings dialog SHALL present exactly these sections in order: General, Appearance, Features, Server, Hotkeys, Files, LSP, Agents, and Skills. It SHALL open from the shell's settings control and close on Escape, returning focus to the control that opened it. Each section SHALL render in its own tab panel, and only the active section's panel SHALL be mounted.

#### Scenario: Sections are reachable
- **WHEN** the user opens the Settings dialog
- **THEN** the tab list shows General, Appearance, Features, Server, Hotkeys, Files, LSP, Agents, and Skills, with Appearance active

#### Scenario: Keyboard navigation between sections
- **WHEN** focus is on a section tab and the user presses the Left or Right arrow key
- **THEN** the adjacent tab becomes active, its panel renders, and focus follows the selection

#### Scenario: Escape closes and restores focus
- **WHEN** the dialog is open and the user presses Escape
- **THEN** the dialog closes and focus returns to the settings control in the shell

## ADDED Requirements

### Requirement: General section applies and persists immediately

The General section SHALL apply each change as soon as it is made to every open terminal and to terminals opened later, and SHALL persist it for the current device. It SHALL NOT require a Save action and SHALL offer a reset that restores its documented defaults.

#### Scenario: Font size change is live everywhere
- **WHEN** the user changes the font size in General while two terminal panes are open
- **THEN** both panes render at the new size immediately and re-fit their rows and columns

#### Scenario: Change survives a reload
- **WHEN** the user changes the cursor style and reloads the app
- **THEN** terminals render with the chosen cursor style and General shows it

#### Scenario: Reset restores defaults
- **WHEN** the user activates General's reset control
- **THEN** every General value returns to its documented default and terminals reflect them immediately

#### Scenario: No Save or Cancel
- **WHEN** the General section is active
- **THEN** the section shows no Save or Cancel action for its values

### Requirement: General owns its terminal option keys

Server-delivered terminal preferences SHALL NOT override the option keys General owns: cursor style, cursor blink, font family, font weight, font size, line height, and Option-key behavior. Explicit URL-query overrides SHALL still apply.

#### Scenario: Reconnect does not stomp user choices
- **WHEN** the user has set a font size in General and a reconnect delivers server preferences containing a different font size
- **THEN** the terminal keeps the user's font size

#### Scenario: URL query remains an explicit override
- **WHEN** the app loads with a URL query that sets a font size
- **THEN** that font size applies for the load even though General stores a different value

### Requirement: Option-key behavior is macOS-only

The General section SHALL show an Option-key control with choices None and Sends Alt only on macOS. None SHALL let Option compose characters; Sends Alt SHALL make Option act as Meta for terminal input. On other platforms the control SHALL be hidden and Alt behavior SHALL be unchanged.

#### Scenario: Control visible on macOS
- **WHEN** the app runs on macOS and General is active
- **THEN** the Option-key control shows with None and Sends Alt choices

#### Scenario: Control hidden elsewhere
- **WHEN** the app runs on Linux or Windows and General is active
- **THEN** no Option-key control is rendered

#### Scenario: Sends Alt produces Meta input
- **WHEN** the user selects Sends Alt on macOS and presses Option+B in a focused terminal
- **THEN** the terminal sends the Meta (Esc-prefixed) sequence for that key

### Requirement: General defaults preserve shipped presentation

With no stored General preferences, terminals SHALL render exactly as before this change: block cursor without blink, the shipped font stack at size 13 with normal weight and line height 1.2, and Option acting as Meta on macOS.

#### Scenario: Fresh device is unchanged
- **WHEN** the app loads on a device with no stored General preferences
- **THEN** terminal presentation matches the pre-change defaults

#### Scenario: Defaults are documented in the section
- **WHEN** the General section renders with no stored preferences
- **THEN** each control shows its documented default value