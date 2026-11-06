# Spec Delta

## MODIFIED Requirements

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

### Requirement: Digit panel switching
Holding Ctrl/Cmd and pressing a number SHALL open the Nth visible surface in its current zone. Holding the modifier alone SHALL reveal each icon's order number after a short delay; releasing the modifier or completing a digit press SHALL hide the numbers again. The chord SHALL be handled before the terminal layer so it never reaches the PTY.

#### Scenario: Ctrl/Cmd plus digit activates a panel
- **WHEN** the user presses Ctrl/Cmd+3 with at least three visible surfaces
- **THEN** the third visible surface becomes active in its current zone

#### Scenario: Holding the modifier reveals order numbers
- **WHEN** the user holds the modifier without pressing a digit for half a second
- **THEN** each rail icon shows its order number until the modifier is released

#### Scenario: The chord never reaches the terminal
- **WHEN** a terminal is focused and the user presses a Ctrl/Cmd-plus-digit chord
- **THEN** the surface switches and no chord bytes are written to the PTY
