# Spec Delta

## ADDED Requirements

### Requirement: Empty State Placeholder Modes

The kit's empty-state surface SHALL support an `idle` placeholder mode, shown in an empty table or results region before any query has been run, and an `empty` placeholder mode, shown after a query completes with no results. Each mode SHALL render the surface's icon, title, description, and optional action layout, with English default copy supplied by the kit string group and overridable per prop through the kit provider.

#### Scenario: Idle mode renders a prompt
- **WHEN** the empty-state surface renders with the `idle` mode and no title, description, or icon override
- **THEN** it shows a prompt glyph, a default prompt title that invites the user to query, and a default hint description, all drawn from the kit's English defaults

#### Scenario: Empty mode renders no-results copy
- **WHEN** the empty-state surface renders with the `empty` mode and no title, description, or icon override
- **THEN** it shows a default no-results title and a default no-results description drawn from the kit's English defaults

#### Scenario: Caller copy overrides the mode defaults
- **WHEN** the surface renders in either mode and the caller also supplies a title, description, or icon
- **THEN** each caller-supplied field replaces the mode's default for that field, while unset fields keep their mode defaults

#### Scenario: Omitting the mode preserves current behavior
- **WHEN** the surface renders without a mode and with a title
- **THEN** it renders exactly as before: only caller-supplied icon, title, description, and action appear, and no mode default copy is introduced

#### Scenario: Provider overrides localize both modes
- **WHEN** a consuming app overrides the kit's empty-state string group
- **THEN** both the idle and empty modes render the overridden copy, and the English defaults apply when no provider is present

#### Scenario: Mode changes are announced
- **WHEN** the surface changes mode while it stays mounted, such as idle becoming empty after a query resolves
- **THEN** the status region announces the new state to assistive technology