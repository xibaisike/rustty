# sidebar-placement Specification

## Purpose
Places the shell's sidebar panels on either a left or a right rail — each with its own activity bar, panel outlet, toggle keybinding, and persisted active panel — so navigation panels and session-inspection panels can live on opposite sides of the terminal dock.

## Requirements

### Requirement: Panel side registration
The sessions panel SHALL register as a left-rail sidebar panel. Every other sidebar panel SHALL register as a surface with a default zone among `"left"`, `"right"`, and `"bottom"`; a surface registered without a default zone SHALL default to `"right"`.

#### Scenario: Sessions register on the left
- **WHEN** the sessions panel registers
- **THEN** it appears on the left rail exactly as before this change

#### Scenario: Panel registers with an explicit side
- **WHEN** a surface is registered with default zone `"left"`
- **THEN** its icon appears in the context rail's visible set and it opens in the left zone

#### Scenario: Panel registers without a side
- **WHEN** a surface is registered without declaring a default zone
- **THEN** it is treated as a right-zone surface

### Requirement: Dual sidebar rails
The shell SHALL render a sessions bar on the left and the context rail on the right, around a workspace that hosts the three surface zones the `surface-zones` capability defines; the right zone replaces the former right panel outlet. The sessions bar SHALL show at most one panel's content at a time, and the two rails SHALL toggle independently of each other.

#### Scenario: Both rails hold panels
- **WHEN** the sessions panel and zone surfaces are registered
- **THEN** the left rail hosts the sessions panel, the right context rail lists the registered surfaces, and the work area sits between the rails

#### Scenario: Toggle collapses one side only
- **WHEN** the user activates the rail icon of the surface currently active in the right zone
- **THEN** the right zone closes while the left rail's state is unchanged

#### Scenario: Both outlets open at once
- **WHEN** the sessions panel is active and a zone is open
- **THEN** the sessions outlet and the open zone render their contents simultaneously and the work area shrinks to fit between them

### Requirement: Per-side active panel persistence
The shell SHALL persist the left rail's active panel state (including collapsed) and restore it on the next launch. The right rail's selection SHALL NOT persist as a single panel id; it SHALL derive from the persisted zone state the `surface-zones` capability defines.

#### Scenario: Reload restores each side
- **WHEN** the user reloads with the sessions panel open on the left and persisted zone state placing the git surface active in the right zone
- **THEN** after reload the left rail shows the sessions panel and the right zone opens with the git surface active

#### Scenario: Unknown persisted id falls back per side
- **WHEN** a persisted id is stale on either side
- **THEN** the left rail falls back to its first registered panel and the right side drops the stale surface per the `surface-zones` capability's persistence rule

### Requirement: Sidebar toggle keybindings
Ctrl/Cmd+B SHALL toggle the left rail and Ctrl/Cmd+J SHALL toggle the right zone. Toggling a rail closed then open SHALL restore that side's most recently active panel (left) or the right zone's most recently active surface (right) rather than resetting to the default.

#### Scenario: Ctrl/Cmd+B toggles left
- **WHEN** the user presses Ctrl/Cmd+B with a left panel open
- **THEN** the left outlet collapses, and pressing it again restores the same panel

#### Scenario: Ctrl/Cmd+J toggles right independently
- **WHEN** the user presses Ctrl/Cmd+J with the right zone open
- **THEN** the right zone closes, and pressing it again restores the zone's most recently active surface; the left rail remains as it was

### Requirement: Default panel placement
The shell's default registrations SHALL place the sessions panel on the left rail and the info, file explorer, filename search, and git changes panels as surfaces defaulting to the right zone, with the info surface as the right zone's default surface.

#### Scenario: Fresh profile shows default layout
- **WHEN** the app starts without any persisted sidebar or zone state
- **THEN** the left rail offers sessions and the right zone opens with the info surface active

### Requirement: Narrow viewport hosts both sides
In the narrow-viewport (overlay) layout, zones SHALL close following the narrow-window fit policy and the overlay SHALL host a zone's last active surface, following the same surface resolution as the wide layout. The overlay SHALL dismiss without losing zone state when the viewport becomes wide.

#### Scenario: Overlay shows the right side's panel
- **WHEN** the viewport is narrow and the user opens the sidebar overlay while a zone had an active surface
- **THEN** the overlay renders that surface's content

#### Scenario: Widening dismisses overlay cleanly
- **WHEN** the viewport widens past the breakpoint while the overlay is open
- **THEN** the overlay closes and zone state persists as it was
