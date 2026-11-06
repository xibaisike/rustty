# Spec Delta

## Purpose

Defines the built-in appearance catalog the server registers and serves: the generated artifact that carries themes and icon themes, the integrity rules it must satisfy, its discovery and asset routes, and how the system behaves when the catalog is absent or invalid.

## ADDED Requirements

### Requirement: Catalog is generated from the built-in sources

The catalog SHALL be produced from the repository's built-in theme and icon-theme sources by a repeatable generator that writes a committed artifact, so the artifact can never drift from those sources. Regenerating from unchanged sources SHALL produce identical output, and a consistency check SHALL fail — naming the stale artifact — when sources and artifact disagree.

#### Scenario: Regeneration is reproducible
- **WHEN** the generator runs twice over the same sources
- **THEN** the second run produces byte-identical output and reports no changes

#### Scenario: Stale artifact is detected
- **WHEN** a built-in theme or icon asset changes without regenerating the catalog
- **THEN** the check fails with an error naming the artifact that must be regenerated

### Requirement: Every built-in theme is identified and versioned

Each catalog theme SHALL declare a stable unique id, a display name, an optional description, and at least one appearance variant. Variant availability SHALL be explicit, so a theme with no light variant is distinguishable from a theme whose light values are missing. Theme ids SHALL remain stable across releases unless the catalog explicitly records an id as removed.

#### Scenario: Themes are uniquely identified
- **WHEN** the catalog is validated
- **THEN** every theme has a unique id, a name, and at least one declared variant

#### Scenario: A dark-only theme declares its missing variant
- **WHEN** a built-in theme defines only a dark variant
- **THEN** the catalog records that the light variant is unavailable rather than omitting the field silently

#### Scenario: Theme ids are stable across releases
- **WHEN** a user's stored selection names a theme id and the app is upgraded to a newer catalog
- **THEN** that id still resolves to the same theme unless the catalog explicitly records the id as removed

### Requirement: A theme variant carries a complete token set and terminal palette

A theme variant SHALL carry a chrome token set covering every token the design kit exposes for theming, and a terminal palette with a foreground, a background, and a full sixteen-entry ANSI table. The default theme MAY instead declare that its chrome token set inherits the design kit's defaults, while still carrying its own complete terminal palette.

#### Scenario: Token sets and palettes are complete
- **WHEN** the catalog is validated
- **THEN** every declared variant has all themeable tokens present and all sixteen ANSI entries

#### Scenario: The default theme inherits kit chrome
- **WHEN** the default theme's variant declares inherited chrome tokens
- **THEN** the catalog marks the inheritance explicitly and still carries that variant's terminal palette

### Requirement: Icon themes resolve glyphs from data rules

Each catalog icon theme SHALL declare a stable id, a display name, case-insensitive rules for exact file names, file extensions (including suffixes that span several dots), and folder names, a default glyph for unresolved files, and a collapsed default for unresolved folders. Expanded-folder rules SHALL be optional: a theme that declares none SHALL resolve expanded folders through its collapsed rules.

#### Scenario: Rule kinds are carried with their precedence
- **WHEN** an icon theme declares exact-name, extension, and folder-name rules plus its defaults
- **THEN** the catalog carries all of them with name-before-extension precedence preserved

#### Scenario: Multi-part extensions resolve
- **WHEN** a file name matches a rule keyed by more than one dotted segment, such as `spec.ts`
- **THEN** the longest matching suffix determines the glyph

#### Scenario: Rule matching ignores case
- **WHEN** a rule key or a file name differs only in case
- **THEN** the rule still matches

#### Scenario: A theme without expanded-folder rules still renders expanded folders
- **WHEN** an icon theme declares no expanded-folder rules or expanded default
- **THEN** expanded folders use that theme's collapsed folder resolution

### Requirement: Every glyph reference resolves to shipped artwork

Each icon theme SHALL record, for every glyph id it references, an asset shipped in the catalog, and every glyph asset SHALL be a standalone image file that renders without another asset, stylesheet, or icon sprite. A reference with no shipped asset SHALL reject the catalog.

#### Scenario: Every glyph reference resolves to a shipped asset
- **WHEN** the catalog is validated
- **THEN** every glyph referenced by any icon theme resolves to an asset present in the catalog, and a dangling reference rejects the catalog

#### Scenario: Glyph assets are self-contained artwork
- **WHEN** a consumer loads a catalog glyph asset
- **THEN** it renders as a standalone image with no dependency on another asset, stylesheet, or icon sprite

### Requirement: Server registers the catalog at startup

The server SHALL load and validate the catalog at startup from a configurable catalog location, and SHALL make it available in a packaged deployment without any configuration. Validation SHALL reject the catalog as a whole — never partially — and a rejected or missing catalog SHALL NOT prevent the server from starting or from serving its other features; instead the catalog is reported as unavailable to clients.

#### Scenario: Valid catalog is registered
- **WHEN** the server starts with a valid catalog available
- **THEN** the catalog routes serve every built-in theme and icon theme from that catalog

#### Scenario: Missing catalog leaves the rest of the server working
- **WHEN** the server starts without a catalog
- **THEN** the server starts normally, terminal and workspace features work, and the catalog routes report the catalog as unavailable

#### Scenario: Invalid catalog is rejected with the offending record named
- **WHEN** the catalog contains a duplicate id, a malformed color, or a glyph reference with no asset
- **THEN** the server reports the catalog as unavailable and logs an error identifying the offending theme or icon-theme record

#### Scenario: A packaged deployment needs no configuration
- **WHEN** the server is started from a packaged build with no catalog flag
- **THEN** it resolves the catalog that ships with that build

### Requirement: Catalog discovery and asset routes

The server SHALL expose authenticated routes for the theme catalog, the icon-theme catalog, and individual icon assets, following the server's existing authentication and base-path rules. A catalog route SHALL answer with a machine-readable unavailable-code when no catalog is registered, and an asset request for an unknown icon theme or glyph SHALL answer not-found — never an empty success.

#### Scenario: The theme catalog is retrievable
- **WHEN** an authenticated client requests the theme catalog
- **THEN** it receives every registered theme with its variants, chrome tokens, and terminal palette

#### Scenario: The icon-theme catalog is retrievable
- **WHEN** an authenticated client requests the icon-theme catalog
- **THEN** it receives every registered icon theme with its resolution rules and the asset identifier for each glyph

#### Scenario: An icon asset is retrievable by reference
- **WHEN** an authenticated client requests an asset by icon-theme id and glyph identifier
- **THEN** the response is that glyph's artwork with an image content type matching the asset

#### Scenario: Unknown icon references are explicit failures
- **WHEN** a client requests an asset for an unknown icon theme or an unknown glyph identifier
- **THEN** the response is not-found, and no placeholder body is served as if it were artwork

#### Scenario: Catalog routes require authentication
- **WHEN** an unauthenticated client requests the catalog or an icon asset while credentials are configured
- **THEN** the request is rejected exactly as other server routes reject it

#### Scenario: Unavailable catalog is distinguishable from an empty one
- **WHEN** a client requests the catalog while none is registered
- **THEN** the response carries a machine-readable unavailable-code, not an empty successful catalog
