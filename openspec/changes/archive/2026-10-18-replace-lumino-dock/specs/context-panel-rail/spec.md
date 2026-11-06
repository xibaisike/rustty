# Spec Delta

## ADDED Requirements

### Requirement: Content-driven rail surfaces
The editor, diff, and terminal surfaces SHALL appear on the rail only while at least one instance of the surface exists, and SHALL remain listed while one does. They join the rail's visible order — and therefore the digit shortcuts — while listed, and leave both when their last instance closes.

#### Scenario: Hidden until content exists
- **WHEN** no file is open, no diff is showing, and no terminal lives in a zone
- **THEN** no editor, diff, or terminal icon appears on the rail

#### Scenario: Opening a file reveals the editor surface
- **WHEN** the user opens a file from the explorer or search results
- **THEN** the editor icon appears on the rail with the file active in the editor surface's zone

#### Scenario: The icon leaves with the last instance
- **WHEN** the user closes the last open file and the editor surface's zone holds no other instance
- **THEN** the editor icon leaves the rail and its digit leaves the shortcut order
