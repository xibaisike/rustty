# Spec Delta

## ADDED Requirements

### Requirement: Left-rail members leave the right rail

A panel parked on the left rail SHALL leave the right context rail: its icon, its position in the digit rail fallback, and its row in the configure dialog. Its saved rail order and visibility SHALL be retained, so moving it back to a zone restores them.

#### Scenario: Parking a panel removes its icon

- **WHEN** a panel is moved to the left rail
- **THEN** its icon leaves the context rail and the rail's remaining order is unchanged

#### Scenario: Digits skip a parked panel

- **WHEN** the user holds the chord modifier while a panel is parked on the left rail
- **THEN** no order number is shown for it and the digits count only the rail's remaining surfaces

#### Scenario: The configure dialog omits a parked panel

- **WHEN** the user opens the configure dialog while a panel is parked on the left rail
- **THEN** the dialog lists the remaining right-side panels and no row for the parked panel

#### Scenario: Moving back restores the rail entry

- **WHEN** a parked panel is moved back to a zone
- **THEN** its icon returns to the context rail at its saved position with its saved visibility
