# Spec Delta

## Purpose

The dock shell's status bar chrome: where the bar sits in the shell, how it coexists with the zones and the floating chrome, and how its items resolve the editor the user is working on.

## ADDED Requirements

### Requirement: Status bar is chrome beneath the workspace row

The shell SHALL render its status bar along the bottom edge beneath the workspace row, spanning the shell's width. The bar SHALL be chrome outside the zone system: it SHALL NOT be a surface, SHALL NOT move between zones, and SHALL NOT change any zone's placement, view state, or size. A shell without a bar SHALL render exactly as it does today.

#### Scenario: Bar renders beneath the workspace row

- **WHEN** the shell renders with a status bar
- **THEN** the bar sits beneath the workspace row across the shell's width and the row keeps its layout

#### Scenario: No bar leaves the shell unchanged

- **WHEN** the shell renders without a status bar
- **THEN** it renders as it does today

#### Scenario: Bar stays out of the zone system

- **WHEN** the user moves a surface between zones or resizes a zone
- **THEN** the status bar does not participate and stays in place

#### Scenario: Zone fit is unaffected

- **WHEN** the status bar is shown and the window narrows
- **THEN** zone fit arbitration behaves as it does without the bar

### Requirement: Placement relative to floating chrome

The floating pill bar SHALL render fully above the status bar and SHALL NOT be covered by it. On a narrow viewport, where the context rail lies along the shell's bottom edge, the status bar SHALL render beneath that rail and the center SHALL reserve both heights so neither covers the other.

#### Scenario: Floating pills sit above the bar

- **WHEN** a status bar and the floating pill bar are both shown
- **THEN** the pill bar renders fully above the status bar and neither covers the other

#### Scenario: Narrow viewport keeps both visible

- **WHEN** the viewport is narrow and the horizontal rail lies along the bottom edge
- **THEN** the status bar renders beneath the rail and both stay fully visible and operable

### Requirement: Items follow the most recently activated editor tab

An item that follows the active editor SHALL resolve it as the most recently activated editor tab across every pane host, independent of which surface was activated or focused afterwards.

#### Scenario: A later terminal tab does not change the item

- **WHEN** the user activates an editor tab and then a terminal tab
- **THEN** the item still follows the editor tab

#### Scenario: A tab behind a panel still counts

- **WHEN** the most recently activated editor tab lives in a zone whose pane is currently replaced by a panel
- **THEN** the item still follows that tab

#### Scenario: No editor tab means no file

- **WHEN** no editor tab has been activated
- **THEN** file-following items report no file and render their empty state

#### Scenario: Closing the followed tab falls back

- **WHEN** the followed tab closes
- **THEN** the item follows the next most recently activated editor tab, or reports no file when none remains
