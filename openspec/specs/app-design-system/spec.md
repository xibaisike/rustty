# app-design-system Specification

## Purpose
The frontend app renders its user interface on the ttyx design system kit: kit components, theme tokens, and the icon sprite become the app's single visual and interaction foundation, so the app and the kit evolve one coherent design language instead of two diverging ones.

## Requirements

### Requirement: App runs on the kit's supported runtime
The frontend app SHALL consume the design system kit as a source dependency and SHALL keep its UI runtime within the versions the kit's consumer contract supports, so an incompatible pairing fails during install or build rather than failing silently at runtime.

#### Scenario: Kit components render styled
- **WHEN** the app renders a kit component
- **THEN** it appears with the kit's styling, without any app-side reimplementation of that styling

#### Scenario: Runtime mismatch fails loudly
- **WHEN** the app's UI runtime no longer satisfies the kit's consumer contract
- **THEN** the app's dependency install or build fails with an explicit error

### Requirement: Chrome colors come from kit tokens
The app's visual chrome SHALL derive its colors from the kit's theme tokens. App stylesheets SHALL NOT define their own chrome color values; the only concrete color values the app retains are the terminal's own palette entries.

#### Scenario: No hand-written chrome colors remain
- **WHEN** the app's stylesheets are audited after the migration
- **THEN** no hardcoded chrome color value exists outside the terminal palette

#### Scenario: Retuned base tokens retune derived chrome
- **WHEN** a kit base token is retuned
- **THEN** the app's chrome that derives from it changes accordingly, with no app-side edit

### Requirement: Theme applies via the kit's root theme class
The active light or dark theme SHALL be applied by toggling the kit's root theme class, driven by the app's theme store, and a theme switch SHALL suppress transitions for the duration of the swap.

#### Scenario: Dark theme applies through the root class
- **WHEN** the dark theme is active
- **THEN** the root element carries the kit's dark theme class and all chrome renders dark tokens

#### Scenario: Light theme applies by class absence
- **WHEN** the light theme is active
- **THEN** the root element does not carry the dark theme class and chrome renders light tokens

#### Scenario: Theme switch does not cross-fade
- **WHEN** the user switches theme
- **THEN** chrome colors change without a visible mid-swap transition

### Requirement: Panels composed from kit parts
The app's panels SHALL be composed from kit primitives and surfaces, with data and state remaining the app's responsibility through the kit's controlled props. A ported panel SHALL NOT keep a legacy stylesheet: panel styling SHALL come from the kit alone.

#### Scenario: Panel chrome comes from the kit
- **WHEN** a user opens any panel
- **THEN** its chrome — toolbars, rows, menus, dialogs, empty and loading states — is built from kit components

#### Scenario: Ported panels leave no legacy sheet
- **WHEN** a panel has been ported to kit parts
- **THEN** no stylesheet remains that styles that panel's DOM

#### Scenario: Stores stay the source of truth
- **WHEN** a ported panel renders data
- **THEN** the data arrives through the kit's controlled props from app-owned stores, and user intents leave through the kit's callbacks

### Requirement: Interactive primitives keep kit accessibility behavior
Dialogs, menus, and inputs SHALL come from the kit's accessible primitives and SHALL preserve their keyboard navigation, focus management, and ARIA semantics.

#### Scenario: Dialog manages focus
- **WHEN** a dialog opens
- **THEN** focus moves into the dialog and is confined to it, and Escape closes it

#### Scenario: Menus are keyboard-navigable
- **WHEN** a menu is open
- **THEN** arrow keys move the active item and Enter activates it

### Requirement: Icons render through the kit sprite
UI icons SHALL render through the kit's SVG sprite, referenced by type-safe generated names. The app SHALL NOT ship a second icon runtime.

#### Scenario: Icons reference typed sprite names
- **WHEN** the app renders a UI icon
- **THEN** it references a sprite glyph by its generated, type-checked name

#### Scenario: Unused glyphs drop out
- **WHEN** no component references an icon name anymore
- **THEN** the regenerated sprite contains no glyph for it

### Requirement: Kit-less chrome follows kit tokens
Chrome with no kit equivalent — the center docking chrome, the left activity rail, the terminal surface — MAY keep app stylesheets, but those sheets SHALL source their colors from kit tokens rather than hardcoded values. The dock zone chrome — zone frames, the context rail, the rail peek card, and the zone drop overlay — is covered by the kit's dock layout surface and is no longer kit-less.

#### Scenario: Dock and rail follow the theme
- **WHEN** the theme switches
- **THEN** dock tabs, sidebars, and the activity bar restyle from the token swap

#### Scenario: Terminal palette stays concrete
- **WHEN** the theme switches
- **THEN** the terminal's palette changes through the app's terminal theme mapping, independent of chrome tokens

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
