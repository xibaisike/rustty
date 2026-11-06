# Spec Delta

## Purpose

Defines how the app consumes the built-in catalog: loading it, browsing it in Appearance settings, applying a selected theme to chrome and terminal and a selected icon theme to file glyphs, persisting that choice, and degrading safely when the catalog cannot be loaded.

## ADDED Requirements

### Requirement: The app loads the catalog without blocking startup

The app SHALL load the catalog from the server during startup while remaining usable: the first render uses the design kit's default appearance, and the stored selection is applied as soon as the catalog resolves. The catalog SHALL be fetched once per session, and a failed fetch SHALL be retried on demand rather than repeatedly in the background.

#### Scenario: Stored selection applies after the catalog arrives
- **WHEN** the app starts with a stored non-default theme selection and the catalog loads
- **THEN** the app renders with the default appearance first and then with the stored theme, without a reload

#### Scenario: A failed load does not block the app
- **WHEN** the catalog fetch fails at startup
- **THEN** the app finishes starting, remains fully usable, and keeps the default appearance

### Requirement: Applying a theme applies chrome and terminal together

Selecting a theme SHALL apply that theme's variant for the current appearance to both the app's chrome colors and the terminal palette in a single change. When the selected theme has no variant for the current appearance, both chrome and terminal SHALL fall back to the default theme for that appearance rather than mixing one theme's chrome with another's palette. Switching appearance mode SHALL re-resolve the active theme's variant with no further user action.

#### Scenario: Chrome and terminal change together
- **WHEN** the user applies a theme in dark appearance
- **THEN** the chrome and the terminal palette both reflect that theme's dark variant

#### Scenario: A missing variant falls back as a whole
- **WHEN** a dark-only theme is active and the app switches to light appearance
- **THEN** chrome and terminal both render the default theme's light values, with no dark-theme color left in either

#### Scenario: Derived chrome states follow the theme
- **WHEN** any non-default theme is active
- **THEN** interactive states and surfaces the design kit derives from base tokens — hover, active, focus, selection, status, sidebar — render from that theme's colors rather than the kit's default palette

#### Scenario: The theme switch does not cross-fade
- **WHEN** the user applies a different theme
- **THEN** chrome colors swap without a mid-swap transition

### Requirement: Appearance settings present the full catalog

The Appearance section of the Settings dialog SHALL present the whole theme catalog and the whole icon-theme catalog, showing each theme's chrome and terminal previews in light and dark, and each icon theme's display name with a sample of its actual glyph assets. The active theme and icon theme SHALL be marked as selected accessibly.

#### Scenario: Previews are truthful
- **WHEN** a theme card is displayed
- **THEN** its preview colors come from that theme's own variants, and a theme without a light variant is marked as falling back to the default in light appearance

#### Scenario: Icon theme cards show real glyphs
- **WHEN** an icon-theme card is displayed
- **THEN** its sample renders glyphs from that icon theme's catalog assets, not generic placeholder icons

#### Scenario: The active theme is identifiable
- **WHEN** the Appearance section is opened
- **THEN** the currently applied theme and icon theme are marked as selected in an accessible way

### Requirement: The theme catalog is filterable

The Appearance section SHALL provide a text filter that narrows the listed themes by matching their names and descriptions, and clearing the filter SHALL restore the full catalog.

#### Scenario: Filtering narrows the catalog
- **WHEN** the user types a query in the theme filter
- **THEN** only themes whose name or description match are listed

#### Scenario: Clearing the filter restores everything
- **WHEN** the user clears the query
- **THEN** the full catalog is listed again

### Requirement: Selecting a theme applies it immediately

Choosing a theme or an icon theme in the Appearance section SHALL take effect at once, keeping the section's existing no-save behavior.

#### Scenario: Selection applies immediately
- **WHEN** the user selects a theme or an icon theme in Appearance settings
- **THEN** the visible app updates at once and no save action is required

### Requirement: The selection persists across starts

The selected theme and icon theme SHALL persist with the existing appearance selection on the current device and SHALL be restored and applied on the next start.

#### Scenario: The selection survives a reload
- **WHEN** the user picks a theme and an icon theme and reloads the app
- **THEN** both are restored and applied

### Requirement: A previous appearance payload migrates

An appearance payload written in the format that preceded the catalog SHALL be migrated so the stored appearance mode is preserved and an equivalent theme and icon theme are selected when the catalog offers one.

#### Scenario: A previous payload migrates
- **WHEN** the app starts with an appearance payload written before the catalog existed
- **THEN** the stored appearance mode is preserved and an equivalent theme and icon theme are selected when available

### Requirement: Unknown stored ids fall back per dimension

A stored theme or icon-theme id that the catalog does not contain SHALL fall back to the default for that dimension without disturbing the other appearance settings, and the fallback SHALL be replaced by the next explicit selection.

#### Scenario: An unknown stored id falls back alone
- **WHEN** the stored appearance names a theme or icon theme the catalog does not contain
- **THEN** that dimension renders the default and the appearance mode and the other dimension still apply

### Requirement: The active icon theme paints file and folder glyphs

The app SHALL resolve every file-facing glyph through the active icon theme's catalog rules — exact file name, then file extension, then the theme default — and every folder glyph through the folder rules with the directory's expansion state, rendering the catalog's own asset for the resolved glyph. A theme change SHALL repaint all file-facing surfaces together. Non-file chrome SHALL keep the design kit's UI icons unchanged.

#### Scenario: Resolution order is honoured
- **WHEN** the active icon theme defines both an exact-name rule and an extension rule for a file
- **THEN** the exact-name rule's glyph is rendered

#### Scenario: Unmatched names render the theme default
- **WHEN** a file matches no name or extension rule
- **THEN** the icon theme's default file glyph is rendered

#### Scenario: Folders reflect expansion
- **WHEN** a directory row is expanded or collapsed
- **THEN** it renders the icon theme's expanded or collapsed folder glyph for that directory name

#### Scenario: All file surfaces follow a theme change
- **WHEN** the active icon theme changes while the file tree, a filename search result list, and a file-backed surface tab are visible
- **THEN** all three repaint with the new theme's glyphs

#### Scenario: Non-file chrome keeps kit icons
- **WHEN** any icon theme is active
- **THEN** rail, toolbar, and terminal-tab icons render exactly as they do without an icon theme

### Requirement: Unavailable catalog degrades visibly and recovers

When the catalog cannot be loaded, the app SHALL render the design kit's default appearance with generic file and folder glyphs, SHALL state in the Appearance section that the catalog is unavailable and offer a retry action, and SHALL leave every other app feature working. A successful retry SHALL apply the stored selection in place without a reload.

#### Scenario: Default appearance without a catalog
- **WHEN** the app runs without a catalog
- **THEN** chrome, terminal, and glyphs render the defaults and previously stored theme ids are not lost

#### Scenario: The degraded state is explained and retryable
- **WHEN** the user opens Appearance settings while the catalog is unavailable
- **THEN** the section says the catalog could not be loaded and offers a retry control

#### Scenario: Retry recovers without a restart
- **WHEN** the retry succeeds after the server becomes reachable
- **THEN** the catalog appears, and the stored theme and icon theme are applied without reloading the app
