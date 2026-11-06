# Proposal

## Why

Today a right-side panel occupies one fixed outlet: the shell can show exactly one inspection panel beside the terminal dock, on one side, chosen from a static list. Openchamber's `MainLayout` solves this with zones — left, right, and bottom regions around the work area, each hosting a surface, any surface movable to any zone by drag or menu, with resizable frames, expand-over-content, and a narrow-window fit policy. Porting that zone system (openchamber's `ContextPanel`, `zoneDrag`, `ZoneDropOverlay`, `ZoneFitArbiter`) gives ttyx panels a home in three places instead of one, and the context rail a real gesture: drag an icon out of the rail and drop it where you want it.

This is stage 2 of the three-stage `MainLayout` port. It builds on `port-context-panel-rail` (the rail exists and is configurable) and leaves Lumino's DockPanel fully in place as the center — terminals do not move in this change.

## What Changes

- Introduce a zone layout around the Lumino dock: the right panel outlet becomes the **right zone**, a new **bottom zone** renders beneath the dock inside the workspace row, and a new **left zone** renders between the sessions bar and the dock. Each zone frame ports openchamber's `ContextPanel` geometry: header with title and toolbar slot, resize handle (deferred-follow resize with fit-on-settle, so nothing reflows per drag frame), expand-over-center overlay, and animated open/close.
- Registered right-side panels become **surfaces**: each surface lives in exactly one zone (right by default), one surface is active per open zone, and closing a zone's last surface closes the zone. Zone content renders inline in this stage — surfaces are store-driven and cheap to remount; keep-alive panes arrive with `replace-lumino-dock`.
- Drag-out-to-zone from the rail, ported from openchamber's `zoneDrag`: pulling a rail icon past the rail edge reveals drop targets (measured once, hit-tested on pointer move), dropping moves the surface. Right-click on a rail icon offers the same moves as a menu. Nothing reflows until the drop.
- Rail lit-icon semantics change from "the side's single active panel" to openchamber's: **one lit icon per open zone** — the surface active there. Multiple icons can be lit at once (a surface in the left zone and another in the right).
- A zone/surface state module (the `GitQueryStore` `useSyncExternalStore` pattern — no new state library): surface-to-zone placement, per-zone open/expanded/active state, per-surface sizes. State is **device-global**, not per-session: panel content already follows the active session, and multiplexer chrome should not flip around on every terminal switch. Persisted beside the existing sidebar keys.
- Narrow-window policy ports `ZoneFitArbiter`: fold the sessions sidebar first, then close the opposite side zone, restoring each when room returns. The narrow-viewport hamburger overlay continues to host a zone's active surface.
- The `file-editor` and `git-diff` dock widgets, the welcome page, and terminals are untouched — they stay Lumino-hosted until stage 3.

## Capabilities

### New Capabilities

- `surface-zones`: three zones around the work area host the shell's surfaces — zone frames with resize/expand/animation, one active surface per open zone, surface placement movable by drag-out and context menu, a narrow-window fit policy, and device-global persisted placement and sizes.

### Modified Capabilities

- `sidebar-placement`: the right outlet becomes the right zone and panel side registration becomes surface zone placement; the dual-rail requirement set narrows to the sessions bar (left) and the context rail (right) surrounding a zone-capable workspace.
- `context-panel-rail`: rail icons now switch surfaces in zones rather than toggling one side outlet; lit-icon semantics become one per open zone; the rail gains the drag-out gesture and the zone-move context menu.
- `file-explorer`: the explorer and search panels are surfaces that default to the right zone (their content behavior is unchanged).
- `session-info-panel`: the Info panel is a surface defaulting to the right zone and remains the default surface when no persisted selection exists.

## Impact

- **Frontend shell** (`packages/app/src/dock/`): `DockShell.tsx` restructures around a workspace row with zone siblings; ports of `ContextPanel` (zone frame), `zoneDrag` + drop-target math + `ZoneDropOverlay`, `ZoneFitArbiter`, `zoneEscape`, and the `contextPanelHeaderSlot` toolbar slot.
- **Rail** (`ContextPanelRail` from stage 1): drag-out gesture, lit-icon semantics, zone-move menu.
- **State**: new zone/surface store module; `sidebarPersistence.ts` migrates the right side's active-panel entry into zone state (left side unchanged).
- **Panels**: no content changes — Info, Files, Search, Git components render unchanged inside zone bodies.
- **Coordination**: author after `port-context-panel-rail` (whose `context-panel-rail` capability this modifies) and after `add-right-panel` is archived/synced, so each delta is written against main specs rather than another change's delta.
- **Out of scope**: keep-alive panes, terminals/editor/diff as surfaces, Lumino changes, per-session zone state.
