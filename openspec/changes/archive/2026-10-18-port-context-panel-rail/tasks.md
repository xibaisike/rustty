# Tasks

Prerequisite (other change, do not duplicate): none — `add-right-panel` has been archived, so the `sidebar-placement` requirements this change modifies are in main specs. Author/land this change before `add-surface-zone-layout` and `replace-lumino-dock`, which stack on the `context-panel-rail` capability introduced here.

## 1. Persistence and registry foundation

- [x] 1.1 Add `@dnd-kit/core@^6.3.1`, `@dnd-kit/sortable@^10.0.0`, `@dnd-kit/utilities@^3.2.2` to `packages/app` dependencies; verify `npm run typecheck` and a trivial dnd-kit render test pass.
- [x] 1.2 Add an optional `description: string` to `SidebarPanelDef` and a `visibleRightPanels(registry, persisted)` helper that applies saved order (unknown ids dropped, missing ids appended in registration order) and the hidden set; verify unit tests for hygiene cases (empty state, unknown ids, later-registered panel appended, hidden filtering).
- [x] 1.3 Extend `sidebarPersistence` with `rightOrder: string[]` and `rightHidden: string[]` in the same `ttyd-sidebar-active` key, with read-time defaults (registration order, nothing hidden) for profiles saved before this change; verify unit tests for round-trip, defaults for absent fields, and that legacy single-id migration still works.
- [x] 1.4 Add `description` strings to the info, files, search, and git panel registrations; verify each renders in the tooltip (task 2.3) and a registry test asserts no right-side panel lacks a description.

## 2. Rail component and shell swap

- [x] 2.1 Create the rail item component (28px rounded button, 18px icon via the existing `Icon` seam, tonal active state, `aria-pressed`, keyboard arrow navigation preserved from the activity bar) with `contextPanelRail.scss` on kit tokens (`--sidebar`, `--color-accent`, foreground/muted); verify a component test for active/inactive/hover rendering and focus navigation.
- [x] 2.2 Create `ContextPanelRail` (44px column, 8px gaps, configure control at the foot) rendering `visibleRightPanels` output, and swap `DockShell`'s right side to it; retire `ActivityBar`'s `side="right"` mirror mode and its mirrored SCSS; verify the app renders left activity bar + right context rail with both outlets working and `dock.fit()` still firing on rail toggles.
- [x] 2.3 Wrap each rail icon in the ui-kit `Tooltip` (150ms delay, opening toward the workspace) showing label + description; verify a DOM test that hover reveals both lines and that the tooltip never renders inside the rail column.

## 3. Git change-count badge

- [x] 3.1 Subscribe the git rail item to `GitQueryStore` for the active session's repository and render the changed-files count badge (99+ cap, status-info chip styling); verify a component test for count rendering, cap at 99+, and zero/no-repository showing no badge.
- [x] 3.2 Suppress the badge while `info` is the right side's active panel, and fold the count into the accessible name and tooltip line with single/plural wording; verify component tests for suppression, aria-label content, and that the Info panel and badge read identical counts from the shared store.

## 4. Reordering and configure dialog

- [x] 4.1 Make rail icons drag-reorderable with dnd-kit (mouse 8px activation, touch 200ms/6px), persisting the new order through `setRightOrder`; verify a DOM test that a drag between two icons persists and that a click without drag still toggles the panel.
- [x] 4.2 Port the configure dialog (ui-kit `Dialog` + `Checkbox`): one row per registered right-side panel with visibility checkbox and dnd-kit drag-handle ordering (keyboard sensor included), plus a show-all action; verify component tests for checkbox toggling persistence, row-drag reordering the rail, show-all clearing the hidden set, and the hidden set surviving reload in `localStorage`.

## 5. Digit panel switching

- [x] 5.1 Add the Ctrl/Cmd+number chord to `DockShell`'s capture-phase keydown handler: digit N activates the Nth panel from `visibleRightPanels`; verify a DOM-level test that Ctrl/Cmd+3 activates the third visible panel and that hidden panels shift digit mapping accordingly.
- [x] 5.2 Port the hold-to-reveal effect: modifier held 500ms shows order-number badges on icons, a digit press consumes the reveal, release/blur hides them; verify tests for timer reveal, digit consumption, and window-blur dismissal.
- [x] 5.3 Verify the chord never reaches the PTY: with a focused xterm and a keydown spy on the terminal path, pressing Ctrl/Cmd+2 switches panels and writes no bytes; cover in a Playwright test with a live session.

## 6. Integration

- [x] 6.1 Playwright pass over the change: tonal active state, tooltips, badge with a dirty repo, drag reorder, configure dialog hide/show, digit switching, and order/hidden persistence across reload; verify the suite goes green and update locators to roles/accessible names per project convention.
- [x] 6.2 Manual acceptance against every scenario in `specs/context-panel-rail/spec.md` and the `sidebar-placement` delta; note any gaps back into the change before archive.

## Workflow follow-up

- `add-surface-zone-layout` builds on this change's `context-panel-rail` capability (its lit-icon semantics change once zones exist); author its artifacts after this change archives or syncs.
- Archive this change after implementation and review.
