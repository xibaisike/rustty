# Tasks

## 1. Left-rail membership

- [x] 1.1 Add `packages/app/src/dock/surface/leftRailMembership.ts` — ordered member ids, subscribe/getSnapshot in the `zoneHosts` external-store idiom, `hydrate`, `park`, `unpark`, rejecting instance surfaces and unregistered ids — and cover park/unpark order, rejection and listener notification in `packages/app/src/dock/__tests__/leftRailMembership.test.ts`; verify `pnpm --filter ttyd-app test -- leftRailMembership` passes.
- [x] 1.2 Make `packages/app/src/dock/surface/SidebarRegistry.ts` membership-aware (`isSurfacePanel`, `getLeftRailPanels`, `getSurfacePanels`, `getPanelsBySide`) so a parked panel leaves the surface set and joins the rail after the registered left panels; extend `packages/app/src/dock/__tests__/sidebarRegistry.test.ts` and verify it passes.
- [x] 1.3 Persist membership through `packages/app/src/dock/sidebarPersistence.ts` — `leftMembers` on `PersistedSidebarState` and `PersistedShellLayout`, parsed in `loadActivePanels`, merged into every `saveActivePanels` write, store hydrated from the loaded profile — and prove in `sidebarPersistence.test.ts` that a shell-layout save preserves members and unknown ids are dropped.
- [x] 1.4 Replace the two `useMemo(..., [])` registry reads in `packages/app/src/dock/controller/ShellLayoutController.ts:86-87` with a membership subscription, and assert in `packages/app/src/dock/__tests__/leftRailPanels.test.tsx` that parking a panel re-renders the shell; verify `pnpm --filter ttyd-app test -- leftRailPanels` passes.

## 2. Kit: the left zone leaves the dock vocabulary

- [x] 2.1 Drop `"left"` from `DockZone`, `DOCK_ZONES`, `DOCK_DROP_HOSTS` and `DockDropTarget` in `packages/ui-kit/src/surfaces/dock/types.ts`, remove the left-zone fields from `DockZoneFitSnapshot`, and update the kit tests that name them; verify `pnpm --filter @ttyx/ui-kit typecheck` and `pnpm --filter @ttyx/ui-kit test` pass.
- [x] 2.2 Remove the `leftZone` and `leftPeek` slots from `packages/ui-kit/src/surfaces/dock/dock-shell.tsx` and update `packages/ui-kit/tests/dock-shell.test.tsx` plus the dock stories that pass them; verify the kit typecheck and tests pass.
- [x] 2.3 Turn the hardcoded three-zone move menu in `packages/ui-kit/src/surfaces/dock/dock-context-rail.tsx` into a caller-supplied destination list with a distinct left-rail intent, rename `moveToLeftZone` to `moveToLeftRail` in `packages/ui-kit/src/i18n.tsx`, and update the rail tests; verify `pnpm --filter @ttyx/ui-kit test` passes.
- [x] 2.4 Reduce the kit fit planner and arbiter (`dock-zone-fit.ts`, `dock-zone-fit-arbiter.tsx`) to a side bar plus one side zone, and update `dock-zone-fit.test.ts` and `dock-zone-fit-arbiter.test.tsx`; verify the kit tests pass.

## 3. App: the left zone leaves the zone model and the shell

- [x] 3.1 Narrow `SurfaceZone` / `PaneHost` and `SURFACE_ZONES` / `PANE_HOSTS` in `packages/app/src/dock/zone/zoneHosts.ts` and update `packages/app/src/dock/models/SurfaceZonesModel.ts` (state shape, selectors, actions); rewrite the left-zone cases in `packages/app/src/dock/__tests__/surfaceZonesModel.test.ts` and verify `pnpm --filter ttyd-app typecheck` and that test pass.
- [x] 3.2 Update `packages/app/src/dock/zone/surfaceZonesPersistence.ts` parsers, zone order list and sanitizer to the two-zone shape, and update `packages/app/src/dock/__tests__/surfaceZonesPersistence.test.ts`; verify it passes.
- [x] 3.3 Update `packages/app/src/dock/zone/zoneFit.ts`, `zoneDropTargets.ts`, `packages/app/src/dock/controller/ZoneFloatController.ts`, `packages/app/src/dock/models/ShellLayoutModel.ts` and the zone loops in `ShellLayoutController.ts` (drop `zones.leftOpen`, the left peek and the left overlay host); update `zoneFit.test.ts`, `zoneDropTargets.test.ts` and `zoneFloatAction.test.ts` and verify they pass.
- [x] 3.4 Remove the left zone from `packages/app/src/dock/components/shell/DockShell.tsx` and `packages/app/src/dock/adapters/ZoneFrame.tsx`, and update `DockShell.test.tsx`, `ContextPanel.test.tsx`, `HostTabsRow.test.tsx` and `SurfacePanes.test.tsx`; verify those tests pass.
- [x] 3.5 Update the remaining left-zone consumers (`adapters/ZoneFitArbiter.tsx`, `adapters/StatusBar.tsx`, `adapters/MinimizedPanels.tsx`, `adapters/ContextRail.tsx`) and their tests (`ZoneFitArbiter.test.tsx`, `StatusBar.test.tsx`, `TerminalMoves.test.tsx`, `MovablePane.test.tsx`); verify `pnpm --filter ttyd-app test` passes.

## 4. Park and return flows

- [x] 4.1 Add the zone-model action that evicts a surface from the layout and commits a settle (design D3) and a coordinator that sequences membership with zone state — park drops placement, closes the source zone, sets the rail's active panel and opens the sidebar; return unpark then moves the panel into the chosen zone — and cover both directions in `surfaceZonesModel.test.ts` plus a park-flow test; verify they pass.
- [x] 4.2 Wire the rail's move destinations in `packages/app/src/dock/adapters/ContextRail.tsx` and `packages/app/src/dock/controller/ZoneDragController.ts` — panels list the right zone, the bottom zone and the rail; instance surfaces list the zones only; the vacated left quarter of `zoneDropTargets` becomes the rail drop target for panel drags — and update `ContextPanelRailZoneMoves.test.tsx`, `ContextPanelRail.test.tsx` and `zoneDrag.test.tsx`; verify they pass.
- [x] 4.3 Add the move-back affordance to `packages/app/src/dock/components/shell/LeftRailSwitcher.tsx` (the two zones for parked panels, nothing for registered left-rail panels) and cover it in `leftRailPanels.test.tsx`; verify it passes.

## 5. Migration to version 3

- [x] 5.1 Bump `STATE_VERSION` to 3 in `packages/app/src/dock/zone/surfaceZonesPersistence.ts` and implement the one-way migration — left placements and left-default panels become membership (written to the sidebar key and hydrated) before the v3 payload, `tabs.left` appends to `tabs.right` preserving order and `lastActive`, the left zone view and host sizes are dropped, an instance surface's left placement becomes right — and add cases for a v2 payload, a legacy payload and a second load to `surfaceZonesPersistence.test.ts`; verify it passes.
- [x] 5.2 Cover the migrated profile at the shell level — a saved left-zone profile opens with those panels on the rail and those tabs in the right zone — in `packages/app/src/dock/__tests__/WorkspaceRestore.test.tsx` or a new migration test; verify it passes.

## 6. Integration checks

- [x] 6.1 Update `packages/app/e2e/surface-zones.spec.ts` and any other e2e spec that drives the left zone for the two-zone layout and the park flow; verify with `pnpm --filter ttyd-app test:ui surface-zones`, or record that the e2e suite cannot run in this environment.
- [ ] 6.2 Run the repo checks — `pnpm run check`, `pnpm --filter ttyd-app typecheck`, `pnpm --filter @ttyx/ui-kit typecheck`, `pnpm run test`, `pnpm run build` — and verify all pass.
- [ ] 6.3 Confirm `openspec validate unify-left-zone-into-left-rail` passes and that `add-projects` is archived before this change, per the design's spec-ordering risk; verify with `openspec list --json` and `openspec validate`.

## Workflow follow-up

- Archive the change once review requirements are satisfied, after `add-projects`.
- Verify the archived result.
