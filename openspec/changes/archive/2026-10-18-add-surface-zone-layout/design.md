# Design

## Context

`DockShell` lays out `[ActivityBar-left][left outlet][Lumino dock container][right outlet][ActivityBar-right]`; after `port-context-panel-rail` the right side is the context rail. Panels are plain React components reading `ActiveSessionContext`/`GitQueryStore`; per-side selection persists in `ttyd-sidebar-active`. The app has no state library — shared reactive state is the `GitQueryStore`/`ActiveSessionContext` pattern (module-level store + `useSyncExternalStore`). dnd-kit arrives with stage 1.

The reference implementation is openchamber's zone stack: `ContextPanel.tsx` (zone frames: `ZONE_GEOMETRY`, deferred-follow resize, expand-over-chat with spacer, layout animations, header drags), `zones.ts` (placement + per-zone view state), `zoneDrag.ts` + `lib/workspace/zoneDropTargets` + `ZoneDropOverlay` (drag-out), `ZoneFitArbiter` + `lib/workspace/zoneFit` (narrow-window policy), `zoneEscape`, `useOpenUntilSettled`, and `lib/layoutAnimation`.

## Goals / Non-Goals

**Goals**
- Three zones around the Lumino dock with the reference's frame behavior: resize, expand, animated open/close, escape.
- Surfaces, placement, and per-surface sizes in one persisted device-global store, following the codebase's external-store pattern.
- Drag-out and context-menu moves from the rail, with drop targets measured once per gesture.
- The narrow-window fit policy so the dock keeps usable room.

**Non-goals**
- Keep-alive panes (terminals, editor, diff) — stage 3.
- Any Lumino change; terminals, welcome, file-editor, and git-diff widgets stay dock-hosted.
- Per-session zone state; the sessions bar and its persistence are untouched except where the fit policy folds it.

## Decisions

### D1: Zones are siblings of the dock container; the right zone replaces the right outlet

The workspace row becomes `[sessions bar][left zone][dock area][right zone][context rail]`, with the bottom zone rendered beneath the dock area inside the workspace column (the openchamber geometry: side zones size by width, bottom by height; a closed zone renders nothing). The right outlet's `renderOutlet("right")` is replaced by the right zone; the left outlet keeps hosting the sessions panel.

*Alternative:* host zones inside a new nested flex tree mirroring MainLayout's exact nesting. Rejected — the reference's nesting exists to scope its animations and measurements; ttyx's shell reaches the same layout with fewer wrappers.

### D2: One external store module owns surfaces, placement, views, and sizes

`packages/app/src/dock/surfaceZonesStore.ts`, the `GitQueryStore` pattern: module state + listeners + `useSyncExternalStore` hook, persisted to `localStorage` (`ttyd-surface-zones`). Shape ported from the reference: `placement: Record<surfaceId, zone>` (absent = default zone), `zones: {left, right, bottom} × {isOpen, expanded, activeSurface}`, `sizes: Record<surfaceId, {width?, height?}>`. Device-global on purpose: panel content already follows the active session; multiplexer chrome must not flip on every terminal switch. A terminal pinned in the bottom zone stays pinned while the center follows the active session.

*Alternative:* adopt zustand as the reference does. Rejected for this codebase — two state idioms in one app; the external-store pattern is established and sufficient.

### D3: Zone frames port the reference geometry, resize, and animation behavior

Side zones: min width 320, the work area keeps 400px; bottom: min height 160, work area keeps 200px. Resize follows the pointer at most every 100ms with a CSS transition smoothing each step and the final size applied on release — ported verbatim because it is what makes resize cheap next to a live terminal dock. Expand uses the reference's overlay-plus-spacer pattern so the work area never resizes under an expanded zone. Open/close and expand animate through a ported `layoutAnimation` util (`beginLayoutAnimation`/`runWhenLayoutSettled`), which stage 3's fit-on-settle also needs.

### D4: Zone bodies render surfaces inline this stage; keep-alive is stage 3's

Info, files, search, and git are store-driven and remount cleanly, so a zone body renders the active surface directly — the reference itself remounts several surfaces (`isRemountedSurface`). The `zoneHosts`/`MovablePane` portal machinery arrives with stage 3, when xterm and CodeMirror state must survive moves. This keeps the zone shell independently shippable.

### D5: Drag-out is the reference's pointer gesture, wired into the rail's dnd-kit drag

Port `zoneDrag` + `zoneDropTargets` + `ZoneDropOverlay`: on drag start the three zone rects are measured once (an open zone's frame; a closed zone's inset phantom), the overlay paints targets, and hit-testing only flips the hovered target; nothing reflows until the drop calls `moveSurfaceToZone` + open. The rail keeps dnd-kit for in-rail reordering; a drag whose pointer leaves the rail bounds switches meaning to a zone move (the reference's `startZoneDragGesture` with an `isOutside` test against the rail's rect). The rail icon's context menu (ui-kit `ContextMenu`) offers the same moves as items.

### D6: The fit arbiter folds the sessions bar before closing a zone

Port `ZoneFitArbiter`/`planZoneFit`: when an opening side zone would leave the work area below its minimum, fold the sessions bar (collapse the left outlet) first, then close the opposite side zone; restore each as room returns unless the user touched it meanwhile. The narrow-viewport hamburger overlay continues to host a zone's last active surface; the fit policy only arbitrates the wide layout.

### D7: Migration seeds the right zone from the legacy right-panel id

On first read, if `ttyd-sidebar-active` holds a right-side panel id and no `ttyd-surface-zones` exists, the store initializes `{right: {isOpen: true, activeSurface: <saved id>}}` and the legacy right field stops being consulted. Left fields are untouched. Stale ids resolve through the store's hygiene rule (dropped, zone falls back) rather than the old first-registered-panel rule.

### D8: Ctrl/Cmd+J rebinds to the right zone; Escape closes the focused zone

The existing capture-phase handler's J branch toggles the right zone (closed → restore its most recently active surface). `zoneEscape` ports as a capture-phase key handler scoped to the focused zone's frame.

## Risks / Trade-offs

- [Delta-on-delta: this change's deltas on `sidebar-placement`, `file-explorer`, and `session-info-panel` restate requirements the in-flight `align-file-explorer-with-session-cwd` also restates — and that change's `Sidebar file explorer panel` text predates `add-right-panel`'s archived wording] → Land `port-context-panel-rail` first (its `context-panel-rail` delta validates only after that archive), and rebase `align-...`'s stale restatement onto current main before it archives; whichever of the two lands second rebases. Tracked in Workflow follow-up.
- [Zone resize drives `dock.fit()` through the existing ResizeObserver on every applied step] → The 100ms deferred follow bounds it to at most ten fits per second, the same cost as window resizing today; verify frame cost in tasks and throttle to fit-on-settle if it janks.
- [Two persisted keys (`ttyd-sidebar-active`, `ttyd-surface-zones`) share one migration] → Seeding is one-way and idempotent (only fires when the new key is absent); reverting the change re-reads the old key unharmed.
- [Fit policy fighting the narrow overlay] → The arbiter only runs in the wide layout; the overlay mode closes zones by the same rule it uses today.

## Migration Plan

1. Land `port-context-panel-rail` (prerequisite: its capability owns the rail this change modifies).
2. Ship the store + migration seed; unit tests for hygiene and seeding.
3. Ship zone frames with the right zone replacing the right outlet; left/bottom zones arrive closed.
4. Wire moves (drag-out, context menu), then the fit arbiter and the J/Escape rebinds.
5. Rebase `align-file-explorer-with-session-cwd`'s stale `file-explorer` restatement onto current main specs.
6. Playwright pass; manual acceptance against every scenario in `specs/`.

Rollback: zones revert to the right outlet; the store's key is additive and ignored by the old code path.

## Open Questions

- Bottom-zone default height (320 ported) and the side minimums (320/400) as user-tunable presets. Safe to defer; they are constants, as in the reference.
- Whether the left zone should eventually host the sessions panel (making sessions a surface). Safe to defer: stage 2 keeps the sessions bar as chrome, and the `surface-zones` spec does not constrain what may live in the left zone beyond registered surfaces.
