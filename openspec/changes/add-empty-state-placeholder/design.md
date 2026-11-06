# Design

## Context

The kit already ships a generic `EmptyState` surface (`src/surfaces/empty-state.tsx`): an icon, a required `title`, an optional `description`, and an optional `action`, centered in a `role="status"` region. Surface copy is localized through a provider-driven string seam (`src/i18n.tsx`), and composed surfaces such as the git states (`src/surfaces/git-view/git-states.tsx`) already build on `EmptyState` by passing copy drawn from a string group. The app's file search panel hand-rolls the "not yet queried" vs "no results" distinction as plain text blocks. See proposal.md for motivation.

Constraints that shape the approach: kit surfaces are runtime-free (state in via props, intent out via callbacks), visual states derive from design tokens (no hardcoded hex), built-in copy is English-by-default and provider-overridable, and every exported surface needs a Storybook story.

## Goals / Non-Goals

**Goals:**
- Give `EmptyState` first-class `idle` and `empty` modes with kit-localized default copy, so an empty table/results body renders a consistent placeholder in both modes.
- Keep existing `EmptyState` callers source-compatible.

**Non-Goals:**
- Do not introduce a `Table`/data-grid component; the placeholder fills the body region of whatever table the caller already renders.
- Do not refactor app callers (e.g. `FileSearchPanel`) to adopt the new modes in this change.

## Decisions

### 1. Extend `EmptyState` with a `state` prop, not a new component

A new `TableEmptyState` component would duplicate the icon/title/description/action anatomy and would be a second empty-state surface to teach, export, and cover in the workbench. Instead, add a `state?: "idle" | "empty"` prop to the existing surface and let it resolve the mode's default icon + copy. When `state` is omitted the component is byte-for-byte the current behavior.

*Alternative considered:* a separate `EmptyTablePlaceholder` component. Rejected for duplication and a second i18n/coverage surface.

### 2. Props become a discriminated union

Currently `title` is required. With modes, `title`/`icon`/`description` are optional when `state` is set (defaults come from the string group). Model this so the compiler still requires `title` when no `state` is given:

```ts
export type EmptyStateState = "idle" | "empty";

type EmptyStateBase = Omit<React.ComponentProps<"div">, "title"> & {
  icon?: IconName;
  description?: React.ReactNode;
  action?: React.ReactNode;
};

export type EmptyStateProps =
  | (EmptyStateBase & { state?: undefined; title: React.ReactNode })
  | (EmptyStateBase & { state: EmptyStateState; title?: React.ReactNode });
```

The resolved value for each field is `prop ?? modeDefault`, so an explicit prop always wins.

*Alternative considered:* simply make `title` optional and fall back to the empty-mode title if both `title` and `state` are omitted. Rejected — it silently degrades a previously-required field and lets a caller render a mode's copy without choosing a mode.

### 3. Default copy lives in a new `emptyState` string group

Add `UiKitEmptyStateStrings` with `idleTitle`, `idleDescription`, `emptyTitle`, `emptyDescription`, added to `UiKitStrings`, `DEFAULT_STRINGS`, and the provider's per-group merge (mirroring `fileView`, `gitView`, etc.). English defaults:

- idle: `"Type a query to search"` / `"Results appear here once you search."`
- empty: `"No results"` / `"Nothing matches your search."`

Icons are not localized copy, so the mode → icon mapping stays a local constant in the component: `idle` → `"search"`, `empty` → `"file-list-3"` (both glyphs are already in the generated sprite).

### 4. Accessibility is unchanged in mechanism

The surface keeps `role="status"`. Switching `state` while mounted swaps the announced text, so assistive tech announces the idle → empty transition without new ARIA wiring.

### 5. No build or dependency changes

No new dependency, no sprite regeneration required (both glyphs exist), and the public entry already re-exports `EmptyState`. The entry adds only the `EmptyStateState` type export.

## Risks / Trade-offs

- [A caller sets `state` and also passes copy that now reads oddly] → The explicit-prop-wins rule and the story documentation make the precedence obvious; the union type surfaces the fields that still apply per mode.
- [The union type is stricter than a plain optional prop and could trip consumers who upgrade] → It only loosens the old contract (title was required; it remains required in the no-state branch), so existing code compiles unchanged.
- [Choosing `file-list-3` as the empty glyph is a judgment call] → It is a decorative, token-colored glyph behind `role="status"` text; swapping it is a one-line change and neither the spec nor tasks depend on the exact name.

## Migration Plan

Non-breaking for existing consumers: the no-`state` branch renders identically and `title` remains required there. No consumer migration is required. Adopting the new modes in `FileSearchPanel` and similar app surfaces is a follow-up outside this change.

## Open Questions

None.