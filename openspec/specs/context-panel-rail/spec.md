# context-panel-rail Specification

## Purpose
The right rail as a configurable launcher for the shell's inspection panels: tonal icon presentation with descriptive tooltips and a live git change-count badge, a user-defined order and visibility persisted per device, digit shortcuts that switch the focused host's tabs and otherwise share the rail's visible order, and the configure dialog that governs both.

## Requirements

### Requirement: Right rail presentation
The right rail SHALL render the shell's surfaces as a vertical rail of icon buttons, visually distinct from the left rail's activity-bar style: a wider rail column, rounded buttons, and an active state expressed as a tonal fill rather than a border indicator, using the shell's design tokens. An icon SHALL be lit while its surface is the active surface of an open zone — at most one lit icon per open zone, several lit icons when several zones are open. Activating an icon SHALL open its surface in its current zone. The left rail SHALL keep its activity-bar presentation.

#### Scenario: Active panel is lit tonally
- **WHEN** a surface is the active surface of an open zone
- **THEN** its rail icon shows the accent tone with no border indicator and reports its active state to assistive technology

#### Scenario: One lit icon per open zone
- **WHEN** two zones are open with different active surfaces
- **THEN** exactly those two icons are lit and no zone lights a second icon

#### Scenario: Activating an icon opens its surface in its zone
- **WHEN** the user activates the icon of a surface whose zone is closed
- **THEN** its zone opens with that surface active, in whichever zone the surface lives

#### Scenario: Idle icons stay quiet until hover
- **WHEN** a surface is not active in any open zone and the pointer hovers its icon
- **THEN** the icon brightens toward the foreground tone while unlit icons stay muted

### Requirement: Rail panel tooltips
Each rail icon SHALL show a tooltip after a short hover delay, opening toward the workspace, that names the panel and describes in one line what the panel shows.

#### Scenario: Hover reveals label and description
- **WHEN** the pointer rests on a rail icon briefly
- **THEN** a tooltip opens between the rail and the workspace showing the panel's label and its description

### Requirement: Git change-count badge
The git panel's rail icon SHALL display the active repository's changed-files count as a numeric badge while the count is positive and no other visible panel already shows that count. The badge SHALL cap its display at 99+, fold the count into the icon's accessible name, and add the count to its tooltip.

#### Scenario: Dirty repository shows the count
- **WHEN** the active session's repository has uncommitted changes and the info panel is not the right side's active panel
- **THEN** the git rail icon shows the changed-files count as a badge and its accessible name includes the count

#### Scenario: Badge is suppressed when the same count is on screen
- **WHEN** the info panel is the right side's active panel and shows the session section's change-count row
- **THEN** the git rail icon shows no badge

#### Scenario: Clean or absent repository
- **WHEN** the active session's repository has no changes or the session is outside a repository
- **THEN** the git rail icon shows no badge

#### Scenario: Large counts cap at 99+
- **WHEN** the repository has more than 99 changed files
- **THEN** the badge reads "99+"

### Requirement: Rail icon reordering
The rail's icon order SHALL be user-definable by dragging an icon onto another. The chosen order SHALL persist across reloads and SHALL be the order the digit shortcuts count whenever they fall back to the rail: the Nth icon in the rail's visible order is digit N. A persisted order SHALL tolerate registry changes by dropping unknown ids and appending newly registered panels at the end.

#### Scenario: Dragging an icon reorders the rail
- **WHEN** the user drags a rail icon onto another icon and releases
- **THEN** the dragged panel takes the target's position and the order persists after reload

#### Scenario: A later-registered panel joins the end
- **WHEN** a panel registered after the user saved an order appears on the rail
- **THEN** it appends after the saved order without displacing it

### Requirement: Rail panel visibility
The user SHALL be able to hide right-side panels from the rail. Visibility SHALL persist as the set of hidden panels, so a panel registered in a later release appears by default. Hidden panels SHALL also leave the digits' rail fallback. Hiding the right side's active panel SHALL move the side's selection to the next visible panel.

#### Scenario: Hiding a panel removes it from rail and digits
- **WHEN** the user hides a panel
- **THEN** its icon leaves the rail and its rail position is no longer reachable by a digit shortcut

#### Scenario: Hiding the active panel falls forward
- **WHEN** the user hides the right side's active panel
- **THEN** the side's next visible panel becomes active instead of the outlet collapsing

#### Scenario: A new panel is visible by default
- **WHEN** a release registers a panel the user never configured
- **THEN** the panel appears on the rail without configuration

### Requirement: Rail configure dialog
The rail SHALL offer a configure control at its foot that opens a dialog listing every right-side panel: a checkbox controls each panel's visibility, a drag handle on each row sets the rail order, and a show-all action unhide every panel at once.

#### Scenario: Configure control opens the dialog
- **WHEN** the user activates the configure control at the rail's foot
- **THEN** a dialog lists every registered right-side panel, visible and hidden alike

#### Scenario: Dialog rows reorder the rail
- **WHEN** the user drags a row's handle to a new position and confirms
- **THEN** the rail's icon order changes to match

#### Scenario: Show all restores the full rail
- **WHEN** the user triggers the show-all action with panels hidden
- **THEN** every registered right-side panel reappears on the rail

### Requirement: Digit tab switching
Holding Ctrl/Cmd and pressing a number SHALL activate the Nth tab of the focused pane host — a zone, the center, or the floating card — while that host lists tabs. A focused host that lists tabs owns the digits: a position past the last tab activates nothing and reaches no rail surface.

#### Scenario: Ctrl/Cmd plus digit switches the focused host's tabs
- **WHEN** a host that lists at least three tabs has focus and the user presses Ctrl/Cmd+3
- **THEN** the host's third tab becomes the shown tab and no rail surface changes

#### Scenario: An out-of-range digit stays with the focused host
- **WHEN** a host that lists two tabs has focus and the user presses Ctrl/Cmd+3
- **THEN** no tab activates and no rail surface changes

### Requirement: Digit rail fallback
While the focused host lists no tabs, or no host is focused, holding Ctrl/Cmd and pressing a number SHALL open the Nth visible surface in its current zone. Holding the modifier alone SHALL reveal each rail icon's order number after a short delay; releasing the modifier or completing a digit press SHALL hide the numbers again. The chord SHALL be handled before the terminal layer so it never reaches the PTY.

#### Scenario: Ctrl/Cmd plus digit activates a panel when the focused host has no tabs
- **WHEN** the focused host lists no tabs and the user presses Ctrl/Cmd+3 with at least three visible surfaces
- **THEN** the third visible surface becomes active in its current zone

#### Scenario: Holding the modifier reveals order numbers
- **WHEN** the user holds the modifier without pressing a digit for half a second
- **THEN** each rail icon shows its order number until the modifier is released

#### Scenario: The chord never reaches the terminal
- **WHEN** a terminal is focused and the user presses a Ctrl/Cmd-plus-digit chord
- **THEN** the addressed tab or surface switches and no chord bytes are written to the PTY

### Requirement: Content-driven rail surfaces
The editor, diff, and terminal surfaces SHALL appear on the rail only while at least one instance of the surface is homed in a zone, and SHALL remain listed while one is. An instance homed in the center is represented by the center's tab strip, not the rail. They join the rail's visible order — and therefore the digits' rail fallback — while listed, and leave both when no instance of the surface remains homed in a zone.

#### Scenario: Hidden until content exists
- **WHEN** no file, diff, or terminal instance is homed in a zone
- **THEN** no editor, diff, or terminal icon appears on the rail

#### Scenario: Opening a file reveals the editor surface
- **WHEN** the user opens a file from the explorer or search results
- **THEN** the editor icon appears on the rail with the file active in the editor surface's zone

#### Scenario: Center-only instances stay off the rail
- **WHEN** the only open file's tab is homed in the center
- **THEN** the editor icon does not appear on the rail and the center's strip represents the tab

#### Scenario: The icon leaves with the last instance
- **WHEN** the user closes or moves to the center the last instance the surface had in the zones
- **THEN** the surface's icon leaves the rail and its rail position leaves the digits' fallback order
