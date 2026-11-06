# Spec Delta

## Purpose

Places the shell's sidebar panels on either a left or a right rail — each with its own activity bar, panel outlet, toggle keybinding, and persisted active panel — so navigation panels and session-inspection panels can live on opposite sides of the terminal dock.

## ADDED Requirements

### Requirement: Panel side registration
Sidebar panels SHALL declare a side, `"left"` or `"right"`, at registration. A panel registered without a side SHALL default to `"left"` so existing registrations are unaffected.

#### Scenario: Panel registers with an explicit side
- **WHEN** a panel is registered with side `"right"`
- **THEN** its icon appears in the right activity bar and its content renders in the right panel outlet

#### Scenario: Panel registers without a side
- **WHEN** a panel is registered without declaring a side
- **THEN** it is treated as a left-side panel exactly as before this change

### Requirement: Dual sidebar rails
The shell SHALL render a left rail and a right rail around the central dock, each with its own activity bar and panel outlet. Each rail SHALL show at most one panel's content at a time, and the two rails SHALL toggle independently of each other.

#### Scenario: Both rails hold panels
- **WHEN** panels are registered on both sides
- **THEN** the left activity bar shows only left panels, the right activity bar shows only right panels, and the dock sits between them

#### Scenario: Toggle collapses one side only
- **WHEN** the user activates the icon of the currently open right panel
- **THEN** the right outlet collapses while the left rail's state is unchanged

#### Scenario: Both outlets open at once
- **WHEN** a left panel and a right panel are both active
- **THEN** both outlets render their contents simultaneously and the dock shrinks to fit between them

### Requirement: Per-side active panel persistence
The shell SHALL persist the active panel of each side independently (including a collapsed/none state) and SHALL restore each side's last state on the next launch. A persisted panel id that no longer exists SHALL fall back to that side's first registered panel.

#### Scenario: Reload restores each side
- **WHEN** the user reloads the app with "sessions" open on the left and "files" open on the right
- **THEN** after reload the left outlet shows sessions and the right outlet shows files

#### Scenario: Unknown persisted id falls back per side
- **WHEN** the persisted right panel id no longer matches any registered right panel
- **THEN** the right rail opens its first registered panel instead of rendering nothing

### Requirement: Sidebar toggle keybindings
Ctrl/Cmd+B SHALL toggle the left rail and Ctrl/Cmd+J SHALL toggle the right rail. Toggling a rail closed then open SHALL restore that side's most recently active panel rather than resetting to the default.

#### Scenario: Ctrl/Cmd+B toggles left
- **WHEN** the user presses Ctrl/Cmd+B with a left panel open
- **THEN** the left outlet collapses, and pressing it again restores the same panel

#### Scenario: Ctrl/Cmd+J toggles right independently
- **WHEN** the user presses Ctrl/Cmd+J
- **THEN** only the right outlet toggles; the left rail remains as it was

### Requirement: Default panel placement
The shell's default registrations SHALL place the sessions panel on the left rail and the info, file explorer, filename search, and git changes panels on the right rail.

#### Scenario: Fresh profile shows default layout
- **WHEN** the app starts without any persisted sidebar state
- **THEN** the left rail offers sessions and the right rail offers info, files, search, and changes

### Requirement: Narrow viewport hosts both sides
In the narrow-viewport (overlay) layout, the overlay SHALL host the active panel of either side, following the same panel resolution as the wide layout, and SHALL dismiss without losing per-side state when the viewport becomes wide.

#### Scenario: Overlay shows the right side's panel
- **WHEN** the viewport is narrow and the user opens the sidebar overlay while a right panel is active
- **THEN** the overlay renders that right panel's content

#### Scenario: Widening dismisses overlay cleanly
- **WHEN** the viewport widens past the breakpoint while the overlay is open
- **THEN** the overlay closes and both rails reflect their persisted per-side panels
