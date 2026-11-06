# Proposal

## Why

Empty table and results regions currently hand-roll their placeholder copy. The app's file search panel renders `"Type a query to search file contents."` when the user has not queried yet and `"No results for \"…\""` after a query returns nothing, and similar ad-hoc pairs exist across surfaces. The kit's `EmptyState` only models a *resolved* "nothing here" state — it has no notion of "not queried yet" versus "queried and empty" — so every consumer re-implements the same two-mode logic, with inconsistent, non-localized copy. First-class `idle`/`empty` modes give empty tables a consistent, accessible, kit-localized placeholder.

## What Changes

- Extend the kit's `EmptyState` surface with a `state` prop (`"idle" | "empty"`) that renders the two placeholder modes of an empty table/results body while keeping the icon + title + description + action layout and `role="status"` semantics.
- When `state` is omitted, `EmptyState` renders exactly as it does today (title required, no implicit copy) — no behavior change for existing callers.
- When `state` is set, `title`/`description`/`icon` become optional: the component falls back to kit-provided English defaults for the selected mode, still overridable per-prop.
- Add a new `emptyState` string group to the kit i18n seam (idle and empty titles/descriptions) with English defaults, overridable through `UiKitProvider` like every other group.
- Add Storybook stories for the idle and empty modes (primitive coverage contract) and unit tests for the two modes, default-copy fallback, override behavior, and i18n.
- No new table component is introduced: this change makes the existing `EmptyState` a reusable placeholder for the empty body of tables and result lists.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `ui-kit`: add a requirement that the `EmptyState` surface renders distinct `idle` and `empty` placeholder modes with default localized copy, keeping the existing layout and accessibility contract.

## Impact

- `packages/ui-kit/src/surfaces/empty-state.tsx` — API extension (`state` prop; relaxed `title`/`icon` requirements).
- `packages/ui-kit/src/i18n.tsx` — new `emptyState` string group, defaults, and override plumbing.
- `packages/ui-kit/src/index.ts` — export the new `EmptyStateState` type alongside `EmptyStateProps` (if a distinct type is added).
- `packages/ui-kit/stories/Surfaces/EmptyState.stories.tsx` — idle/empty stories.
- `packages/ui-kit/tests/surfaces.test.tsx`, `tests/i18n.test.tsx` — behavior and string coverage.
- Icon sprite: reuses existing glyphs; regenerate only if a glyph not yet in the sprite is chosen (script warns otherwise).
- Non-breaking: existing `EmptyState` callers are unaffected.