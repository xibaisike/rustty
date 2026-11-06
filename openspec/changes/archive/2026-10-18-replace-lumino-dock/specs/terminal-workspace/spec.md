# Spec Delta

## Purpose

The workspace center hosts the shell's terminals as first-class surfaces: one active terminal in the center with a sortable tab strip, further terminals as keep-alive zone surfaces that never remount on switch or move, a welcome overlay before the first terminal, fit-on-settle sizing, and persisted workspace state that restores the arrangement on reload.

## ADDED Requirements

### Requirement: Center terminal and tab strip
The center SHALL display exactly one active terminal. A strip above the center SHALL list the terminals homed in the center by session label, offer a new-terminal action, and allow drag reordering and closing of its tabs. Activating a tab SHALL make that terminal the center terminal without remounting it.

#### Scenario: Activating a tab switches without remount
- **WHEN** the user activates another center terminal's tab
- **THEN** that terminal becomes the center terminal with its scrollback and cursor position intact

#### Scenario: The new-terminal action starts a session
- **WHEN** the user activates the new-terminal action
- **THEN** a new terminal session starts and its tab joins the strip as the new center terminal

#### Scenario: Strip order persists
- **WHEN** the user drags a tab to a new position in the strip
- **THEN** the order persists after reload

### Requirement: Terminal visibility cap
At most four terminals SHALL be visible at once: the center terminal and at most one per zone. Additional terminals SHALL remain open as additional tabs of their region.

#### Scenario: One visible terminal per zone
- **WHEN** two terminals are homed in the same zone
- **THEN** only the zone's active terminal is visible and the other stays open behind its tab

#### Scenario: A further terminal joins as a tab
- **WHEN** every visible region already shows a terminal and another terminal opens in one of them
- **THEN** it joins that region's strip as a new tab rather than displacing another region's terminal

### Requirement: Terminal keep-alive across moves
Moving a terminal between the center and the zones — by strip drag-out, rail icon, or zone move — SHALL carry the terminal's live view with it and SHALL NOT remount it or reset its scrollback, selection, or cursor.

#### Scenario: Moving to a zone preserves the view
- **WHEN** the user moves a terminal from the center to the bottom zone
- **THEN** the same live terminal continues in the bottom zone with its scrollback intact

#### Scenario: Returning to the center continues the session
- **WHEN** the user moves that terminal back to the center
- **THEN** the center shows the same live terminal, not a fresh mount

### Requirement: Welcome overlay
Before the first terminal exists the center SHALL show the welcome overlay; creating the first terminal SHALL replace it; the overlay SHALL return when no terminal remains.

#### Scenario: Fresh start shows the welcome overlay
- **WHEN** the app starts with no terminal sessions
- **THEN** the center shows the welcome overlay

#### Scenario: Closing the last terminal brings it back
- **WHEN** the user closes the last open terminal
- **THEN** the welcome overlay returns

### Requirement: Workspace restoration
The open terminals — their session ids, the center's tab order and active tab, terminal placements, and zone tabs — SHALL persist and SHALL restore on reload by reattaching to the surviving server-side sessions. A persisted session that no longer exists SHALL be dropped from the workspace.

#### Scenario: Reload restores the arrangement
- **WHEN** the app reloads with one terminal in the center and one in the bottom zone
- **THEN** both restore in place, reattached to their surviving sessions

#### Scenario: A dead session is dropped
- **WHEN** a persisted terminal's session no longer exists on reload
- **THEN** the workspace drops that terminal and restores the rest

### Requirement: Terminal fit on settle
Terminal views SHALL re-fit their content when a size change settles — a zone or rail toggle, a zone resize, a window resize — and SHALL NOT re-fit on every intermediate frame of a drag.

#### Scenario: A resize drag fits once on release
- **WHEN** the user drags a zone's resize handle
- **THEN** the affected terminal fits once when the drag settles rather than on every pointer frame

#### Scenario: Toggles fit in the same interaction
- **WHEN** a zone opens or closes
- **THEN** the affected terminals fit to their new size as part of that interaction
