# Tasks

## 1. Store: per-host tab lists

- [x] 1.1 Define the new state shape in `surfaceZonesStore.ts` — `tabs: Record<PaneHost, Tab[]>`, `activeTab: Record<PaneHost, TabRef | null>` — and replace the `instances` map and `visibleInstance`/`lastActiveInstance` selectors with tab selectors (`surfaceTabs`, `visibleTab`), keeping adapter names where the query shape matches; verify by `pnpm -C packages/app typecheck` passing with store consumers updated in later tasks stubbed only where unavoidable.
- [x] 1.2 Rewrite the instance actions onto the tab lists: `openSurface` (append + set active), `activateInstance` (set pointer + stamp), `homeInstance` (splice between hosts), `closeInstance` (splice + fall the pointer to a neighbor), `reorderTabs` replacing `reorderInstances` with composite `surface+id` sortable keys; verify with rewritten store unit tests in `packages/app/src/dock/__tests__` covering each action's tab-order and pointer outcomes.
- [x] 1.3 Update `activeSurfaceOfZone`, `isZoneOpen`, `litSurfaces`, `toggleSurface`, `zoneActiveInstance`, `centerActiveInstance`, and the settle rule so a zone/host with tabs and a named panel shows the panel while `activeTab` is retained, and an empty zone falls forward or closes; verify with store unit tests for panel-over-tabs, tab-return, reopen-follows-lastActive, and empty-zone settling.
- [x] 1.4 Add `hostSizes` to the state and `setHostSize`/`sizeOfHost` selectors alongside the existing per-surface sizes; verify with a store unit test that a host size round-trips and per-surface sizes are untouched.

## 2. Persistence and migration

- [x] 2.1 Rewrite `sanitizeSurfaceZonesState` for the new shape (drop tabs of unregistered surfaces, collapse duplicate composite ids, null dangling `activeTab`, drop non-finite sizes) and apply it in both load and action paths as today; verify with sanitize unit tests per rule.
- [x] 2.2 Version the `ttyd-surface-zones` payload and write the legacy derivation: build `tabs[host]` by concatenating editor → diff → terminal lists filtered to that home, seed `activeTab` from the legacy `visibleInstance`, seed `hostSizes` from the previously active surface's `sizes` entry (design D6); verify with a load test that a v1 payload restores every instance as a tab in its old home with the same within-surface order and the same visible pane.
- [x] 2.3 Update `workspaceRestore.ts` to read the tab lists when reattaching surviving sessions and dropping dead ones; verify with the existing workspace-restore suite green against the new shape, plus a test that a dead session's tab is removed from its host's list.

## 3. Host tab row

- [x] 3.1 Merge `ZoneSurfaceStrip.tsx` and `TerminalStrip.tsx` into one `HostTabsRow` parameterized by host (zones and center), rendering the host's mixed tab list with the center variant keeping the "+" new-terminal action outside the scroller; verify by rewriting the strip suites to drive the shared component for both a zone and the center.
- [x] 3.2 Extend `instanceLabel` to disambiguate across the whole host tab list so file/diff basenames stay unique even beside other kinds; verify with label unit tests for a shared basename across editor and diff tabs.
- [x] 3.3 Wire cross-surface drag reorder within a row via `reorderTabs`, keeping the reorder gesture out of a host-to-host drop (existing `gesture.finish()` rule); verify in the strip suite that dragging a terminal tab between two file tabs reorders and persists, and a release inside the row never changes homes.
- [x] 3.4 Give every tab a context menu offering moves to each other host including the center (replacing the terminal-only "Move to center" item); verify with a component test that moving a file tab from right to center homes it there and shows its pane.

## 4. Center as a drop target

- [x] 4.1 Add a `center` rect to `computeZoneDropTargets` (dock column above the bottom band, no overlap with left/right/bottom) and extend `hitTestZoneDropTargets`; verify with the existing drop-target geometry tests plus a new case for the center rect with and without an open bottom zone.
- [x] 4.2 Render the center target in `ZoneDropOverlay` and pass all four targets to tab-strip gestures while rail-icon drags keep the three zone targets (design D5); verify by a gesture test that a file tab released over the center homes there and one released outside every target changes nothing.

## 5. Shell composition and rail

- [x] 5.1 Update `DockShell` center composition: render `HostTabsRow` for the center, key the welcome overlay off `activeTab.center === null`, and let the center host body show any surface's pane as today; verify with the DockShell suite covering welcome-shape transitions (started terminal, moved-in file, closing the center's last tab returns the overlay).
- [x] 5.2 Generalize `railVisiblePanels` to "at least one zone-homed tab" for editor, diff, and terminal (drop the terminal-only special case); verify with a rail test that a file moved to the center leaves the rail and rail digits reshuffle, and moving it back returns the icon.
- [x] 5.3 Update `ContextPanel` to render the zone's mixed strip whenever the host has tabs (not only when `activeSurface` is an instance surface) and to size the zone from `hostSizes` while tabs show, keeping per-surface sizing for panels (design D3); verify with ContextPanel tests that activating a tab never changes the zone size and a dragged size is remembered across zone close/reopen regardless of which tab is active.
- [x] 5.4 Adjust `zoneEscape.ts`/`SurfacePanes.tsx` visibility so Escape closes the zone (not the tab) and hidden panes stay mounted when another tab or a panel shows; verify with the SurfacePanes keep-alive suite proving scrollback/text/cursor survive tab switches and host moves.

## 6. Integration

- [x] 6.1 Run the full app verification — `pnpm -C packages/app typecheck && pnpm -C packages/app test` — and fix any remaining call sites of the old instance selectors or actions found by the compiler; all suites green.
- [x] 6.2 Manual pass through the spec-delta scenarios (mixed strip reorder/close/menu in a zone and the center, zone↔center drag, size stable across tab clicks, rail visibility, legacy-profile reload) against `pnpm -C packages/app dev`; record deviations and fix them in this group.

## Workflow follow-up

- Sync/apply the spec deltas by archiving the change once review requirements are met (`/opsx-archive` after the user explicitly requests it).
