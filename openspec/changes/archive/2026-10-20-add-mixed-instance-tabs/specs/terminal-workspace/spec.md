# Spec Delta

## MODIFIED Requirements

### Requirement: Center terminal and tab strip
The center SHALL display exactly one active tab. A strip above the center SHALL list the tabs of every multi-instance surface — terminal, editor, and diff — homed in the center, in the center's single tab order, by tab label (terminals by session label, files and diffs by path with the shared label-disambiguation rule), SHALL offer a new-terminal action, and SHALL allow drag reordering across surfaces and closing of its tabs. Activating a tab SHALL make that tab's pane the center's visible pane without remounting it.

#### Scenario: Activating a tab switches without remount
- **WHEN** the user activates another center tab's terminal
- **THEN** that terminal becomes the center's visible pane with its scrollback and cursor position intact

#### Scenario: A file tab shows in the center
- **WHEN** a file's tab is homed in the center and activated
- **THEN** the center shows the editor pane with its text and cursor intact and the former terminal pane stays mounted, hidden

#### Scenario: The new-terminal action starts a session
- **WHEN** the user activates the new-terminal action
- **THEN** a new terminal session starts and its tab joins the strip as the center's active tab

#### Scenario: Strip order persists
- **WHEN** the user drags a tab to a new position in the strip
- **THEN** the order persists after reload

### Requirement: Welcome overlay
Before the center holds a tab the center SHALL show the welcome overlay; the first tab homed in the center — a started terminal or a moved file or diff tab — SHALL replace it, and the overlay SHALL return when no tab remains in the center.

#### Scenario: Fresh start shows the welcome overlay
- **WHEN** the app starts with no tab homed in the center
- **THEN** the center shows the welcome overlay

#### Scenario: Closing the last terminal brings it back
- **WHEN** the user closes the center's last tab
- **THEN** the welcome overlay returns

#### Scenario: A moved file dismisses the overlay
- **WHEN** the center shows the welcome overlay and the user drops a file tab onto the center
- **THEN** the overlay leaves and the editor pane shows
