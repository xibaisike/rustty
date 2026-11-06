# Spec Delta

## MODIFIED Requirements

### Requirement: Chrome colors come from kit tokens

The app's visual chrome SHALL derive its colors from the kit's theme tokens. App stylesheets SHALL NOT define their own chrome color values; the only concrete color values the app retains are the terminal's own palette entries and the token values it publishes for the active theme, which replace kit token values rather than adding a second color source.

#### Scenario: No hand-written chrome colors remain
- **WHEN** the app's stylesheets are audited after the migration
- **THEN** no hardcoded chrome color value exists outside the terminal palette

#### Scenario: Retuned base tokens retune derived chrome
- **WHEN** a kit base token is retuned
- **THEN** the app's chrome that derives from it changes accordingly, with no app-side edit

#### Scenario: A theme's token set replaces the kit defaults wholesale
- **WHEN** a non-default theme is active
- **THEN** every themeable token — base, surface, interactive, primary, sidebar, and status — is published from that theme's token set rather than the kit's static block

#### Scenario: Derived chrome still derives
- **WHEN** a theme supplies base colors and the chrome uses a derived state
- **THEN** the derived state renders from that theme's own colors through the kit's existing derivation, not from a hardcoded value in the theme or the stylesheet

### Requirement: Icons render through the kit sprite

UI icons SHALL render through the kit's SVG sprite, referenced by type-safe generated names. File and folder glyphs are the one exception: they SHALL be rendered from the active icon theme's catalog assets, which are data rather than a second icon runtime. The app SHALL NOT ship a second icon set or an app-side file-icon mapping of its own.

#### Scenario: Icons reference typed sprite names
- **WHEN** the app renders a UI icon
- **THEN** it references a sprite glyph by its generated, type-checked name

#### Scenario: Unused glyphs drop out
- **WHEN** no component references an icon name anymore
- **THEN** the regenerated sprite contains no glyph for it

#### Scenario: File glyphs come from the icon theme
- **WHEN** the app renders a file or folder glyph
- **THEN** the artwork comes from the active icon theme's catalog asset, and no file-type glyph is added to the kit sprite

#### Scenario: Icon themes need no app-side code
- **WHEN** a new file icon theme is added to the catalog
- **THEN** the app renders it without any app code change
