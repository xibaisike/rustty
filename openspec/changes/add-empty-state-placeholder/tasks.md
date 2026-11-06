# Tasks

## 1. i18n seam

- [x] 1.1 Add `UiKitEmptyStateStrings` with `idleTitle`, `idleDescription`, `emptyTitle`, `emptyDescription`; add an `emptyState` field to `UiKitStrings`, extend `UiKitStringOverrides` to accept a partial `emptyState`, and merge it in `UiKitProvider`. Verify with `pnpm typecheck` and `pnpm test tests/i18n.test.tsx`.
- [x] 1.2 Add `DEFAULT_STRINGS.emptyState` English defaults (`idle` → "Type a query to search" / "Results appear here once you search."; `empty` → "No results" / "Nothing matches your search."). Verify by asserting the new defaults in `tests/i18n.test.tsx` and running `pnpm test tests/i18n.test.tsx`.

## 2. EmptyState component and export

- [x] 2.1 Add `EmptyStateState = "idle" | "empty"`, convert `EmptyStateProps` to the discriminated union from design.md (title required in the no-state branch, optional with `state`), and resolve icon/title/description with prop-wins-else-mode-default (icons: idle → `search`, empty → `file-list-3`). Verify with `pnpm typecheck` and running the existing `tests/surfaces.test.tsx`.
- [x] 2.2 Export `EmptyStateState` from `src/index.ts` alongside `EmptyState`. Verify with `pnpm typecheck` and `pnpm test tests/public-entry.test.tsx`.

## 3. Behavior and i18n tests

- [x] 3.1 Add `EmptyState` tests covering: idle-mode default copy, empty-mode default copy, caller prop overriding a mode default, unchanged no-state rendering, provider override localizing both modes, and the `role="status"` region announcing a mode change while mounted. Verify with `pnpm test tests/surfaces.test.tsx`.
- [x] 3.2 Add i18n override test that a consumer-supplied `emptyState` group replaces both mode strings. Verify with `pnpm test tests/i18n.test.tsx`.

## 4. Storybook coverage

- [x] 4.1 Add `Idle` and `Empty` stories to `stories/Surfaces/EmptyState.stories.tsx`, update the prop docs (`state`, optional `title`), and verify `pnpm storybook:coverage` still passes and `pnpm build-storybook` completes.

## 5. Integration verification

- [ ] 5.1 Run `pnpm check`, `pnpm typecheck`, and `pnpm test` from the ui-kit package and confirm the full suite is green.