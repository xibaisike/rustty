# Spec Delta

## MODIFIED Requirements

### Requirement: Kit-less chrome follows kit tokens
Chrome with no kit equivalent — the center docking chrome, the left activity rail, the terminal surface — MAY keep app stylesheets, but those sheets SHALL source their colors from kit tokens rather than hardcoded values. The dock zone chrome — zone frames, the context rail, the rail peek card, and the zone drop overlay — is covered by the kit's dock layout surface and is no longer kit-less.

#### Scenario: Dock and rail follow the theme
- **WHEN** the theme switches
- **THEN** dock tabs, sidebars, and the activity bar restyle from the token swap

#### Scenario: Terminal palette stays concrete
- **WHEN** the theme switches
- **THEN** the terminal's palette changes through the app's terminal theme mapping, independent of chrome tokens

## ADDED Requirements

### Requirement: Dock layout composed from the kit dock surface
The app's dock layout chrome — the shell row/column layout with its narrow-viewport drawer, the corner control cluster and its reserve policy, the session sidebar chrome and its hover peek, the shell keyboard chords, the host tab strips, the zone frames, the context rail, the rail peek card, the zone drop overlay, and zone-fit arbitration — SHALL be composed from the kit's dock layout surface. The app's zone, drag, and persistence stores SHALL stay the source of truth behind app-side adapters that bind them to the kit's controlled props and callbacks. No app stylesheet SHALL remain that styles that chrome's DOM.

#### Scenario: Dock chrome comes from the kit
- **WHEN** the shell renders the workspace row and column, the narrow drawer, a zone frame, the context rail, a peek card, or the drop overlay
- **THEN** the DOM and its styling come from the kit's dock surface, not from app-side component copies

#### Scenario: Ported dock chrome leaves no legacy sheet
- **WHEN** the extraction has landed
- **THEN** no app stylesheet remains that styles the shell layout, the session sidebar, the control cluster and its corner reserve, zone frame, context rail, peek card, or drop overlay DOM (the shell layout and session sidebar sheets move to the kit with their class names), and the app's layout-animation module re-exports the kit's single copy

#### Scenario: Stores stay behind the adapter seam
- **WHEN** the app renders the dock surface
- **THEN** zone, drag, and peek state arrive through the kit's controlled props from app-owned stores, and user intents leave through the kit's callbacks back into those stores

#### Scenario: Zone behavior is unchanged
- **WHEN** the adoption is complete
- **THEN** the surface-zones and context-panel-rail behaviors — placement, resizing, peeking, reordering, dragging, badge, shortcuts, and fit arbitration — pass their existing app tests against the adapters
