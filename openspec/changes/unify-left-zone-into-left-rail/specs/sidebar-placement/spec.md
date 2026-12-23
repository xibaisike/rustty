# Spec Delta

## MODIFIED Requirements

### Requirement: Panel side registration

A sidebar panel MAY register as a left-rail sidebar panel, in which case it belongs to the left rail rather than to a surface zone. Every other sidebar panel SHALL register as a surface with a default zone among `"right"` and `"bottom"`; a surface registered without a default zone SHALL default to `"right"`.

#### Scenario: Sessions register on the left

- **WHEN** the shell registers its default left-rail panel
- **THEN** the workspace panel, which lists projects and their sessions, appears on the left rail

#### Scenario: A second panel registers on the left

- **WHEN** a panel registers as a left-rail sidebar panel
- **THEN** it appears in the left rail beside the panels already registered there, and the rail shows one of them at a time

#### Scenario: Panel registers without a side

- **WHEN** a surface is registered without declaring a default zone
- **THEN** it is treated as a right-zone surface

#### Scenario: Panel registers with an explicit side

- **WHEN** a surface is registered with default zone `"bottom"`
- **THEN** its icon appears in the context rail's visible set and it opens in the bottom zone

### Requirement: Dual sidebar rails

The shell SHALL render a sessions bar on the left and the context rail on the right, around a workspace that hosts the two surface zones the `surface-zones` capability defines; the right zone replaces the former right panel outlet. The sessions bar SHALL host the registered left-rail panels and every panel parked on the left rail, SHALL show at most one panel's content at a time, and SHALL offer a way to switch between them; the two rails SHALL toggle independently of each other.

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

## ADDED Requirements

### Requirement: Left-rail membership

A single-instance panel surface SHALL be movable to the left rail. Moving it there SHALL register it into the left-rail sidebar rather than into a zone: it leaves the zone layout, joins the rail's switcher after the panels already there, and the left rail opens on it.

#### Scenario: Moving a panel surface to the left rail

- **WHEN** the user moves a panel surface to the left
- **THEN** the left rail opens on that panel and the panel joins the rail's switcher

#### Scenario: A parked panel leaves its zone

- **WHEN** the active surface of an open zone is moved to the left rail
- **THEN** the zone closes and the panel no longer lives in any zone

#### Scenario: A parked panel has no zone

- **WHEN** a panel is parked on the left rail
- **THEN** no zone claims it, no zone can open on it, and its rail icon is not on the context rail

### Requirement: Left rail hosts panels only

The left rail SHALL host single-instance panels only. Multi-instance surfaces SHALL NOT be offered a move to the left or right rail, and the rail SHALL never render a tab strip.

#### Scenario: An instance surface is not offered the rail

- **WHEN** the user opens the move menu of an editor, diff, or terminal surface
- **THEN** it offers the surface zones and no left-rail move

#### Scenario: Tabs stay in zones and the center

- **WHEN** a tab is dragged out of its strip
- **THEN** the drop targets are the remaining hosts and never the left rail

### Requirement: Returning a parked panel to a zone

A panel parked on the left rail SHALL be movable back into either surface zone: it leaves the rail's switcher, is placed in the chosen zone, and that zone opens on it.

#### Scenario: Moving a parked panel back

- **WHEN** the user moves a parked panel to the bottom zone
- **THEN** the panel leaves the left rail, the bottom zone opens on it, and the left rail shows another panel

#### Scenario: A registered left-rail panel stays put

- **WHEN** the user inspects a panel that registered as a left-rail panel
- **THEN** no move-to-zone action is offered for it

### Requirement: Left-rail membership persistence

Left-rail membership SHALL persist per device and restore on reload. The rail SHALL list the registered left-rail panels first, in registration order, then the parked panels in join order. A persisted member id that no longer registers SHALL be dropped. The left rail SHALL NOT offer reordering or hiding of its panels.

#### Scenario: Reload restores parked panels

- **WHEN** the app reloads with a panel parked on the left rail
- **THEN** the rail lists that panel again, after the registered left-rail panels, in the same order

#### Scenario: A stale member id is dropped

- **WHEN** persisted membership names a panel that no longer registers
- **THEN** the rail ignores it and shows the remaining panels

#### Scenario: The rail keeps its order

- **WHEN** the user parks a second panel on the left rail
- **THEN** it joins after the panels already there and no reorder or hide control is offered

### Requirement: Left-zone state migration

A profile persisted before the left zone was removed SHALL migrate one-way on load: every surface whose persisted placement was the left zone joins the left rail, that placement is dropped, and the migrated state is written back so the old shape is never read again.

#### Scenario: A left-zone surface joins the rail

- **WHEN** the app loads state that placed the git surface in the left zone
- **THEN** the git panel joins the left rail and no surface placement names the left zone

#### Scenario: Migration writes back once

- **WHEN** a migrated profile is loaded again
- **THEN** the stored state already names no left zone and nothing migrates a second time
