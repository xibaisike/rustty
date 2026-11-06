# surface-zones Specification

## Purpose
Three zones around the shell's work area host the shell's surfaces: each open zone shows one active surface in a frame the user can resize, expand, and close; surfaces move between zones by drag or menu; a narrow-window policy keeps the work area usable; and placement, zone state, and sizes persist per device.

## Requirements

### Requirement: Zone layout
The workspace SHALL provide three zone regions around the work area: a right zone in place of the former right panel outlet, a left zone between the sessions bar and the work area, and a bottom zone beneath the work area. A closed zone SHALL take no space in the layout. On a fresh profile the right zone SHALL be the only open zone.

#### Scenario: Fresh profile shows the default arrangement
- **WHEN** the app starts without persisted zone state
- **THEN** the right zone is open with the default surface active and the left and bottom zones take no space

#### Scenario: A closed zone leaves no trace
- **WHEN** a zone has no open surface
- **THEN** the zone renders nothing and the work area occupies its space

### Requirement: One active surface per zone
Each surface SHALL live in exactly one zone. An open zone SHALL show exactly one active surface, and opening a surface SHALL open it in its current zone. A zone whose last surface moves away or closes SHALL close with it.

#### Scenario: Opening a surface activates it in its zone
- **WHEN** a surface is opened while its zone is closed
- **THEN** the zone opens with that surface active

#### Scenario: Moving the only surface out closes the zone
- **WHEN** the active surface of an open zone moves to another zone
- **THEN** the source zone closes and the target zone shows the surface

### Requirement: Zone frame
Each zone SHALL render a frame with a header showing the active surface's title, a resize handle on the edge facing the work area, an expand control that overlays the zone over the work area without resizing it, and animated open and close. The work area SHALL keep a minimum usable size at all times. While a zone shows its tab strip, the zone's size SHALL persist for the zone itself, restoring when the zone returns; while it shows a single-instance panel, the size SHALL persist per surface. Activating a different tab SHALL never resize the zone.

#### Scenario: Resizing a zone
- **WHEN** the user drags a zone's resize handle and releases
- **THEN** the zone settles at the dragged size, the work area never shrinks below its minimum, and the size is remembered for the zone while its strip shows tabs and for the active surface while a panel is shown

#### Scenario: Switching tabs keeps the zone size
- **WHEN** the user activates another tab in a zone's strip
- **THEN** the zone does not change size

#### Scenario: Expanding a zone over the work area
- **WHEN** the user activates a zone's expand control
- **THEN** the zone overlays the work area at its own size and toggling again returns it to the layout

#### Scenario: Escape closes the focused zone
- **WHEN** a zone has focus and the user presses Escape
- **THEN** that zone closes and no other zone changes

### Requirement: Moving surfaces between zones
A surface SHALL move between zones in two ways: by dragging its rail icon beyond the rail, which reveals one drop target per zone and moves the surface where it is released; and by a context menu on its rail icon, which offers the same moves as items. Drop targets SHALL be measured once when the drag starts and nothing SHALL reflow until the drop lands.

#### Scenario: Dragging a rail icon out moves the surface
- **WHEN** the user drags a rail icon past the rail's edge and releases on a zone's drop target
- **THEN** the surface opens in that zone and the source zone follows the one-active-surface rule

#### Scenario: The context menu offers zone moves
- **WHEN** the user opens the context menu on a rail icon
- **THEN** it offers moving that surface to each other zone and activating the item performs the move

#### Scenario: A cancelled drag changes nothing
- **WHEN** the user drags a rail icon out and releases outside every drop target
- **THEN** the layout is unchanged

### Requirement: Narrow-window zone fit
When an opening side zone would leave the work area less than its minimum usable size, the shell SHALL fold the sessions bar first and then close the opposite side zone, and SHALL restore each as room returns, unless the user changed it in between.

#### Scenario: A wide zone folds the sessions bar
- **WHEN** the user opens a wide right zone on a window too narrow for both
- **THEN** the sessions bar folds to give the zone room and returns when the zone closes

#### Scenario: The opposite zone gives way
- **WHEN** both side zones are open and the window narrows below what fits both
- **THEN** the later-opened side zone closes and reopens when room returns

### Requirement: Persisted zone state
Zone placement (which zone each surface lives in), each zone's view state (open, expanded, active surface), each host's tab order and active tab, and sizes SHALL persist per device and SHALL restore on reload. A persisted surface id that is no longer registered SHALL be dropped, with its zone falling back to its next surface or closing. Persisted state written before mixed tabs SHALL be derived into per-host tab lists on load.

#### Scenario: Reload restores the arrangement
- **WHEN** the app reloads with the info surface in the left zone and the git surface in the right zone
- **THEN** both zones restore open with those surfaces active at their remembered sizes

#### Scenario: Reload restores mixed tab order
- **WHEN** the app reloads after the user interleaved file, diff, and terminal tabs in a zone and the center
- **THEN** each host restores its tab list in the same order with the same tab active

#### Scenario: Legacy state migrates
- **WHEN** the app reloads with state persisted before mixed tabs existed
- **THEN** the old per-instance homes and activity order derive into per-host tab lists and every instance survives as a tab in its former home

#### Scenario: A stale surface id is dropped
- **WHEN** persisted zone state names a surface that no longer registers
- **THEN** the state ignores it and the zone it lived in restores without it

### Requirement: Keep-alive zone panes
The surfaces that hold live state — the terminal, editor, and diff surfaces — SHALL render in keep-alive panes: one pane per instance whose content moves with it between host bodies, the three zones and the center. Activating another tab or moving an instance between hosts SHALL NOT remount it or lose its state: a terminal keeps its scrollback, an editor keeps its text, undo history, and cursor, and a diff keeps its loaded content.

#### Scenario: Switching back restores surface state
- **WHEN** the user switches a zone away from a file's tab and back
- **THEN** the file is still open with its undo history and cursor intact

#### Scenario: Moving a stateful surface keeps its state
- **WHEN** a file's tab moves from a zone to the center
- **THEN** its text, undo history, and cursor carry with it without a reload

### Requirement: Multi-instance surface tabs
The editor, diff, and terminal surfaces SHALL be multi-instance. A host — a left, right, or bottom zone, or the center — SHALL show one tab strip listing every instance homed in it across all three surfaces, in a single user-controlled order. The strip SHALL allow drag-reordering tabs across surfaces and closing tabs; activating a tab SHALL make its pane the host's visible pane. The strip's tabs SHALL remain listed while another surface's panel temporarily replaces the visible pane.

#### Scenario: Open files list as tabs
- **WHEN** two files are open in the editor surface of one zone
- **THEN** the zone's strip lists both and activating a tab shows that file

#### Scenario: Files and a terminal share one strip
- **WHEN** two files and a terminal instance are open in one zone
- **THEN** the zone's strip lists all three tabs and activating a tab shows that pane

#### Scenario: Closing a tab keeps its siblings
- **WHEN** the user closes one of two editor tabs in a zone
- **THEN** the other file remains open and shown in that zone

#### Scenario: Tabs wait behind a panel
- **WHEN** a single-instance panel becomes active in a zone whose strip shows tabs
- **THEN** the panel's content replaces the visible pane and the same tabs return, unchanged, when one of them is activated again

### Requirement: Moving tabs between hosts
Any tab SHALL be movable between hosts — zone to zone, zone to center, and center to zone. Dragging a tab out of its strip SHALL reveal one drop target per host, the center included, and releasing SHALL home the tab in the dropped host, appending it to that host's tab order. Every tab's context menu SHALL offer a move to each other host, including the center. Cancelling the drag SHALL leave the layout unchanged.

#### Scenario: Dropping a file tab onto the center
- **WHEN** the user drags a file tab from the right zone past the strip and releases on the center's drop target
- **THEN** the file's tab leaves the zone's strip, joins the center's strip, and its pane becomes the center's visible pane

#### Scenario: The context menu offers host moves
- **WHEN** the user opens the context menu on a diff tab in a zone
- **THEN** it offers moving that tab to the center and to each other zone, and activating an item performs the move

#### Scenario: A cancelled drag changes nothing
- **WHEN** the user drags a tab out of its strip and releases outside every drop target
- **THEN** the tab stays in its strip at its original position
