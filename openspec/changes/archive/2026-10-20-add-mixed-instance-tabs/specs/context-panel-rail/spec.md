# Spec Delta

## MODIFIED Requirements

### Requirement: Content-driven rail surfaces
The editor, diff, and terminal surfaces SHALL appear on the rail only while at least one instance of the surface is homed in a zone, and SHALL remain listed while one is. An instance homed in the center is represented by the center's tab strip, not the rail. They join the rail's visible order — and therefore the digit shortcuts — while listed, and leave both when no instance of the surface remains homed in a zone.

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
- **THEN** the surface's icon leaves the rail and its digit leaves the shortcut order
