# Spec Delta

## Purpose

The `ui-kit` capability provides ttyx frontends with a coherent design system: warm light/dark theme tokens, an elevation/motion/typography grammar, accessible primitive components, a type-safe SVG sprite icon system, and composed surface exemplars — developed and verified independently of any consuming app through a Storybook workbench.

## ADDED Requirements

### Requirement: Theme Token System

The ui-kit SHALL provide semantic design tokens as CSS custom properties for a light theme and a dark theme, covering surface hierarchy, interactive states, status, primary accent, borders, elevation inputs, and a typography scale. Component visual states (hover, active, pressed, selected, disabled) SHALL be derived from base tokens via CSS `color-mix()` arithmetic, so re-tuning a base token re-tunes every derived state. Components SHALL NOT contain hardcoded hex color values.

#### Scenario: Light theme by default
- **WHEN** a consuming app loads the kit's styles without setting any theme class
- **THEN** the light theme tokens apply at the root element and all primitives render in the light theme

#### Scenario: Dark theme via root class
- **WHEN** the consuming app adds the `.dark` class to the root element
- **THEN** the dark theme tokens apply and every kit component restyles without any component-level change

#### Scenario: Derived interactive states
- **WHEN** a primitive defines a hover, active, pressed, or selected background or border
- **THEN** that value is computed from a base token through `color-mix()`, such that overriding the base token updates the derived state

### Requirement: Elevation and Motion Grammar

The kit SHALL provide elevation utilities that render controls with an inset hairline and soft shadow ("raised" physical metaphor), tiered glass-surface tokens (blur, opacity, saturation) that vary by surface kind, and motion rules that animate color properties only over a short standard duration. The kit SHALL provide a mechanism that suppresses all transitions and animations while a theme switch is in progress.

#### Scenario: Raised controls read consistently across themes
- **WHEN** the raised elevation utility is applied to a control in either theme
- **THEN** the control shows the inset hairline and soft shadow defined for that theme, with dark-theme-specific calibration

#### Scenario: No transition flash during theme switch
- **WHEN** the consuming app toggles the theme class with the kit's switching-suppression mechanism active
- **THEN** no color transitions or animations play during the swap

#### Scenario: Interactive transitions affect color only
- **WHEN** a primitive responds to hover, active, focus, or disabled state changes
- **THEN** only color-related properties (background, border, text color, opacity) transition; layout-affecting properties do not animate

### Requirement: Semantic Typography Scale

The kit SHALL provide named typography roles (at minimum: UI header, UI label, meta, micro, code) exposed as utility classes, each pairing its role-defined font size with a line-height rounded to whole device pixels. Chrome text in kit components SHALL be addressed by role, not by raw pixel size.

#### Scenario: Role classes carry pixel-honest line-heights
- **WHEN** a typography role class is applied
- **THEN** the element uses the role's token-driven font size and a line-height rounded to a whole device pixel

#### Scenario: Re-tuning a role propagates
- **WHEN** the base token for a typography role is changed
- **THEN** every element using that role's class reflects the change without per-component edits

### Requirement: Primitive API and Behavior Parity

Kit primitives SHALL be class-styled wrappers over headless behavior primitives, exposing the reference component APIs (documented variants and sizes, `asChild`/slot composition where offered by the reference) and preserving the headless layer's accessibility behavior — keyboard navigation, focus management, and ARIA semantics — without behavioral overrides.

#### Scenario: Keyboard behavior is inherited, not re-implemented
- **WHEN** a user interacts with the dialog, select, context-menu, dropdown-menu, or switch using only the keyboard
- **THEN** navigation, activation, and dismissal follow the underlying headless primitive's default behavior

#### Scenario: Variant and size props map to the design grammar
- **WHEN** a primitive is rendered with any documented variant/size combination
- **THEN** the result matches the design grammar (tokens, elevation, typography roles) for that combination in both themes

#### Scenario: Slot composition renders the child element
- **WHEN** a composition-supporting primitive (e.g., button) is used in its child-composition mode
- **THEN** it renders its child element with the primitive's styles and behavior merged onto it

### Requirement: Internationalization Seam

User-facing strings built into kit components SHALL default to English and SHALL be overridable through a kit-level provider without modifying component source. The kit SHALL accept a direction flag, and direction-aware layout utilities SHALL respect it.

#### Scenario: English defaults without a provider
- **WHEN** kit components render outside any kit provider
- **THEN** all built-in strings render in English

#### Scenario: Overrides replace strings globally
- **WHEN** a consuming app provides alternate strings through the kit provider
- **THEN** affected components render the provided strings

#### Scenario: RTL flag flips direction-aware utilities
- **WHEN** the kit provider is configured for a right-to-left direction
- **THEN** start/end-aligned utilities and hover-action masks mirror accordingly

### Requirement: Icon Sprite System

The kit SHALL render icons through a single injected SVG sprite of `<symbol>` entries, referenced by type-safe icon names. The sprite SHALL be regenerable by a script that scans kit sources for icon-name usages and produces a sprite containing only the used glyphs, plus explicitly registered custom glyphs sharing a 24×24 viewBox and `currentColor` behavior.

#### Scenario: Sprite injects once on first use
- **WHEN** the first icon component mounts in a document
- **THEN** the sprite is injected exactly once, and subsequent icons reuse it

#### Scenario: Unknown names fail type-checking
- **WHEN** a developer references an icon name not present in the generated sprite
- **THEN** the TypeScript compiler reports an error

#### Scenario: Adding an icon is a scan-and-regenerate step
- **WHEN** a new icon name is used in kit sources and the generation script runs
- **THEN** the script adds the corresponding glyph to the sprite, and it SHALL warn when a used name cannot be resolved to a known glyph

### Requirement: Surface Exemplars

The kit SHALL provide composed surface components (at minimum: panel chrome, toolbar, hover-action row, empty state) built exclusively from kit primitives, tokens, and utilities. Hover-revealed row actions SHALL fade the content they cover instead of shifting layout, and surfaces SHALL keep chrome quiet at rest.

#### Scenario: Hover reveals actions without layout shift
- **WHEN** the pointer hovers a hover-action row
- **THEN** the row's actions appear over the row's trailing content, which fades beneath them via a mask, and the row's geometry does not change

#### Scenario: Panel chrome scrolls its own region
- **WHEN** panel content exceeds the panel's height
- **THEN** the panel's content region scrolls within the panel while header chrome remains fixed, and the document body does not scroll

### Requirement: Storybook Workbench

The kit SHALL include a Storybook workbench with stories covering foundations (color tokens, typography, elevation, motion, glass, icons), every shipped primitive's documented variants, and every surface exemplar. The workbench SHALL provide a light/dark toggle that flips the theme class on the preview root. The workbench SHALL build and run without importing any consuming application package.

#### Scenario: Theme toggle restyles all stories
- **WHEN** the workbench's theme toggle is switched
- **THEN** every story re-renders in the selected theme without reloading

#### Scenario: Primitive coverage is complete
- **WHEN** a primitive ships in the kit's public entry point
- **THEN** at least one story exists demonstrating its documented variants and sizes

### Requirement: Consumer Integration Contract

The kit SHALL declare `react` 19, `react-dom` 19, and `tailwindcss` 4 as peer dependencies, and SHALL be consumable as an npm `file:` dependency that ships TypeScript source and a CSS entry point (no build step required by the consumer beyond their normal Vite/Tailwind pipeline). The kit SHALL document the requirement that the consumer's Tailwind configuration scans the kit's source files.

#### Scenario: file: consumption resolves and compiles
- **WHEN** a consuming package depends on the kit via a `file:` path and imports a component and the style entry
- **THEN** the consumer's dev server and production build compile the kit from source and resolve peer dependencies from the consumer

#### Scenario: Kit utilities exist after a consumer Tailwind build
- **WHEN** the consumer builds with Tailwind 4 and its configuration includes the kit's sources as documented
- **THEN** the kit's utility classes and token utilities used by its components are present in the emitted CSS

#### Scenario: Peer mismatch is visible at install
- **WHEN** a consumer with an incompatible React or Tailwind major version installs the kit
- **THEN** the package manager reports the peer dependency mismatch
