# Proposal

## Why

Today "left" means two unrelated things. A panel registered with `position: "left"` (`packages/app/src/dock/surface/SidebarRegistry.ts:21`) lives in the left-rail sidebar and is excluded from the zone system entirely, while a surface placed in the `left` zone (`packages/app/src/dock/models/SurfaceZonesModel.ts:614`) renders in a second, separately-framed column between the sessions bar and the work area. A user who drags a surface left or picks "Move to left zone" (`packages/ui-kit/src/surfaces/dock/dock-context-rail.tsx:92`) therefore gets a different left column than the one the sidebar already owns — two competing left columns, and no way to park a surface in the sidebar itself. Collapsing "left" onto the rail removes the ambiguity: moving a surface left means registering it into the left-rail sidebar.

## What Changes

- **BREAKING**: The surface layout drops the `left` zone. `SurfaceZone` narrows to `"right" | "bottom"` and `PaneHost` drops `"left"`, in the app's zone model, persistence, fit, drop-target and float logic and in the kit's `DockZone` / `DockDropHost`.
- **BREAKING**: The kit's `DockShell` loses its `leftZone` and `leftPeek` slots; consumers stop passing them.
- Moving a single-instance panel surface to the left registers it into the left-rail sidebar: it joins the rail's switcher, leaves the zone system, its icon leaves the right context rail, and the left rail opens on it.
- Left-rail membership is persisted per device and reversible: a parked panel can be moved back into the right or bottom zone, where it returns to its registered default zone.
- Multi-instance surfaces (editor, diff, terminal) stay in zones and the center; the left rail never hosts instance tabs.
- The rail's context menu and drag-out offer "Move to left rail" for panels; tab context menus lose the left host. Left-rail panels gain a move-back affordance.
- Persisted state migrates one-way: left-zone placements become left-rail membership, left-zone tabs re-home in the right zone, stale ids are dropped, and `ttyd-surface-zones` bumps to version 3.
- The left rail keeps its simple presentation: registered left panels in registration order, parked surfaces appended in join order, with no reorder or hide controls.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `sidebar-placement`: left-rail membership becomes dynamic, persisted and reversible; the surface default-zone set drops `"left"`; left-zone persisted state migrates into the rail.
- `surface-zones`: the zone set drops the left zone; moves target the right and bottom zones plus the left rail for panels; persisted state migrates left-zone tabs into the right zone.
- `context-panel-rail`: a panel parked on the left rail leaves the right rail, its digit-fallback position, and the configure dialog, and returns when moved back.
- `ui-kit`: `DockShell` composes no left zone or left peek; the dock zone types drop `"left"`; the context rail offers a left-rail move distinct from a zone move; the fit arbiter plans for a single side zone.

## Impact

- App dock: `packages/app/src/dock/surface/SidebarRegistry.ts` (dynamic membership), `models/SurfaceZonesModel.ts`, `models/ShellLayoutModel.ts`, `zone/zoneHosts.ts`, `zone/surfaceZonesPersistence.ts`, `zone/zoneFit.ts`, `zone/zoneDropTargets.ts`, `sidebarPersistence.ts`, `sidebarActions.ts`, `controller/ShellLayoutController.ts`, `controller/SurfaceZonesController.ts`, `controller/ZoneDragController.ts`, `controller/ZoneFloatController.ts`, `components/shell/DockShell.tsx`, `components/shell/LeftRailSwitcher.tsx`, `adapters/ContextRail.tsx`, `adapters/ZoneFrame.tsx`, `adapters/ZoneFitArbiter.tsx`, `adapters/StatusBar.tsx`, registrations in `components/session/index.tsx` and `components/vscode/registerExtPanels.tsx`.
- Kit: `packages/ui-kit/src/surfaces/dock/{types,dock-shell,dock-context-rail,dock-zone-fit,dock-zone-fit-arbiter,dock-zone-frame,dock-tabs}.tsx` and `src/i18n.tsx` (`moveToLeftZone`).
- Persistence: `ttyd-surface-zones` v2 → v3; `ttyd-sidebar-active` gains the left-rail membership field.
- Tests: the app's dock unit tests and `packages/app/e2e/surface-zones.spec.ts` exercise the left zone and need rewriting; kit dock tests and stories follow the slot removal.
- Spec ordering: the unarchived `add-projects` change also modifies `sidebar-placement`'s panel-side, dual-rail, and narrow-viewport requirements. Its revision registers a single left-rail panel — the workspace panel, listing projects and their sessions — and this change's deltas name that panel in the same scenarios, so `add-projects` should archive first.
- No Rust-side impact.
