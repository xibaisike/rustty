# Spec Delta

## MODIFIED Requirements

### Requirement: Dual sidebar rails
The shell SHALL render a left rail and a right rail around the central dock. The left rail SHALL be an activity bar; the right rail SHALL be the context rail, presenting the right side's panels as icon buttons in the user's chosen visible order, with the presentation, ordering, visibility, and shortcut behavior the `context-panel-rail` capability defines. Each rail SHALL show at most one panel's content at a time, and the two rails SHALL toggle independently of each other.

#### Scenario: Both rails hold panels
- **WHEN** panels are registered on both sides
- **THEN** the left activity bar shows only left panels, the right context rail shows only the right side's visible panels, and the dock sits between them

#### Scenario: Toggle collapses one side only
- **WHEN** the user activates the icon of the currently open right panel
- **THEN** the right outlet collapses while the left rail's state is unchanged

#### Scenario: Both outlets open at once
- **WHEN** a left panel and a right panel are both active
- **THEN** both outlets render their contents simultaneously and the dock shrinks to fit between them
