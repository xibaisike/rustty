# Spec Delta

## MODIFIED Requirements

### Requirement: Panel side registration

A sidebar panel MAY register as a left-rail sidebar panel, in which case it belongs to the left rail rather than to a surface zone. Every other sidebar panel SHALL register as a surface with a default zone among `"left"`, `"right"`, and `"bottom"`; a surface registered without a default zone SHALL default to `"right"`.

#### Scenario: Sessions register on the left

- **WHEN** the shell registers its default left-rail panel
- **THEN** the workspace panel, which lists projects and their sessions, appears on the left rail

#### Scenario: A second panel registers on the left

- **WHEN** a panel registers as a left-rail sidebar panel
- **THEN** it appears in the left rail beside the panels already registered there, and the rail shows one of them at a time

#### Scenario: Panel registers with an explicit side

- **WHEN** a surface is registered with default zone `"left"`
- **THEN** its icon appears in the context rail's visible set and it opens in the left zone

#### Scenario: Panel registers without a side

- **WHEN** a surface is registered without declaring a default zone
- **THEN** it is treated as a right-zone surface

### Requirement: Dual sidebar rails

The shell SHALL render a sessions bar on the left and the context rail on the right, around a workspace that hosts the three surface zones the `surface-zones` capability defines; the right zone replaces the former right panel outlet. The sessions bar SHALL host the registered left-rail panels, SHALL show at most one panel's content at a time, and SHALL offer a way to switch between them; the two rails SHALL toggle independently of each other.

#### Scenario: Both rails hold panels

- **WHEN** the workspace panel and zone surfaces are registered
- **THEN** the left rail hosts the workspace panel, the right context rail lists the registered surfaces, and the work area sits between the rails

#### Scenario: The left rail switches between its panels

- **WHEN** the left rail hosts more than one panel and the user selects another one
- **THEN** the rail shows that panel's content in place of the previous one

#### Scenario: Toggle collapses one side only

- **WHEN** the user activates the rail icon of the surface currently active in the right zone
- **THEN** the right zone closes while the left rail's state is unchanged

#### Scenario: Both outlets open at once

- **WHEN** the workspace panel is active and a zone is open
- **THEN** the sessions outlet and the open zone render their contents simultaneously and the work area shrinks to fit between them

### Requirement: Default panel placement

The shell's default registrations SHALL place a single workspace panel listing projects and sessions on the left rail, and the info, file explorer, filename search, and git changes panels as surfaces defaulting to the right zone, with the info surface as the right zone's default surface.

#### Scenario: Fresh profile shows default layout

- **WHEN** the app starts without any persisted sidebar or zone state
- **THEN** the left rail offers the workspace panel and shows it, and the right zone opens with the info surface active

### Requirement: Narrow viewport hosts both sides

In the narrow-viewport (overlay) layout, zones SHALL close following the narrow-window fit policy and the overlay SHALL host a zone's last active surface, following the same surface resolution as the wide layout. The overlay SHALL host the left rail's active panel when the left side is the overlay's host, and SHALL dismiss without losing zone state when the viewport becomes wide.

#### Scenario: Overlay shows the right side's panel

- **WHEN** the viewport is narrow and the user opens the sidebar overlay while a zone had an active surface
- **THEN** the overlay renders that surface's content

#### Scenario: Overlay shows the left rail's active panel

- **WHEN** the viewport is narrow and the user opens the sidebar overlay while another left-rail panel was active
- **THEN** the overlay renders that left-rail panel's content

#### Scenario: Widening dismisses overlay cleanly

- **WHEN** the viewport widens past the breakpoint while the overlay is open
- **THEN** the overlay closes and zone state persists as it was
