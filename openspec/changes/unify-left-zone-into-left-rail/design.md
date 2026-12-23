# Design

## Context

See proposal.md — Why. Two structural facts shape the approach:

- `SidebarRegistry` (`packages/app/src/dock/surface/SidebarRegistry.ts`) is the single source of truth for "what is a zone surface" versus "what is a left-rail panel". Every consumer already reads it at call time — the zone model's `surfaceMetas()` / `isRegisteredSurface()` (`packages/app/src/dock/models/SurfaceZonesModel.ts:124,141`), the shell controller's rail composition (`packages/app/src/dock/controller/ShellLayoutController.ts:86`), the sidebar persistence resolver, and the `sidebarActions` request bus. Nothing caches the split except two `useMemo(..., [])` calls in the controller.
- Layout state lives in two localStorage keys with one writer each: `ttyd-surface-zones` (the zone model's injected data source, version 2) and `ttyd-sidebar-active` (the shell layout model's data source, written whole-object by `saveActivePanels`).

So the change is: make left-rail membership a mutable, persisted, subscribable fact in the registry layer, and delete `left` from the zone vocabulary.

## Goals / Non-Goals

**Goals:**

- One meaning of "left": a panel is either a zone surface or a left-rail member, never both, and the registry stays the single place that decides which.
- Membership survives reload, is reversible, and migrates profiles that still hold left-zone state.
- The zone model keeps its invariants (one active surface per zone, settle-after-every-action) without learning about rails.

**Non-Goals:**

- Reordering or hiding left-rail panels; the rail stays registration order plus join order.
- Hosting instance surfaces (editor, diff, terminal) or tab strips on the rail.
- Letting the registered left-rail panel (workspace) move into zones.
- Preserving a parked panel's live DOM across the zone-to-rail move; panels are single-instance and not keep-alive, so a remount is accepted.
- A per-panel remembered width on the left rail; parked panels share the sidebar's single width.
- Reworking the narrow-viewport overlay beyond dropping the left zone as a possible host.

## Decisions

### D1 — Membership lives beside the registry, not in a new store

A module-level membership store in `packages/app/src/dock/surface/` holds the ordered member ids and a listener set, and the registry's selectors become membership-aware:

- `isSurfacePanel(panel)` — registered surface that is not parked.
- `getLeftRailPanels()` — registered `position: "left"` panels in registration order, then members in join order.
- `getSurfacePanels()` — registered surfaces minus members.

Because the zone model, the rail composition, the digit fallback, the configure dialog and the sidebar request bus all derive from those three functions, a parked panel leaves the zone system, the right rail, the digits and the dialog with no per-consumer change — which is exactly what the `context-panel-rail` delta requires.

*Alternative considered:* a separate store the consumers each consult. Rejected: it re-introduces the two-axes problem this change exists to remove, and every consumer would need a new branch.

*Alternative considered:* mutating the `panels` array (flipping `position`). Rejected: the registry has no subscription, `position` is a registration-time declaration, and mutating it would make `isLeftRailPanel` mean two different things.

### D2 — The membership store is reactive; the controller stops memoizing the split

`ShellLayoutController` currently freezes `getLeftRailPanels()` / `getSurfacePanels()` with `useMemo(..., [])` (`ShellLayoutController.ts:86-87`). Both must subscribe to the membership store (`useSyncExternalStore`, the `zoneHosts` idiom) so parking a panel re-renders the shell, the rail and the sidebar switcher. Every other reader already re-reads at call time.

### D3 — Zone-model changes are one action, not a rail-aware branch

Parking is `park(id)` on the membership store followed by a new zone-model action that drops the surface from the layout (placement, remembered zone view) and commits a settle. The existing `sanitizeSurfaceZonesState` already drops placement for ids that are no longer known surfaces and closes a zone whose active surface is unregistered, so the action is a commit of `settle(current)` after the membership change — the zone model never learns what a rail is.

Returning is `unpark(id)` followed by the existing `moveSurfaceToZone(id, zone)`: the panel is a registered surface again, so it lands in the chosen zone and that zone opens on it. Its per-surface `sizes` entry is kept while parked, so the zone reopens at the remembered width.

Parking also sets the rail's active panel to the parked id and opens the sidebar — the rail equivalent of "the target zone opens on the surface".

*Alternative considered:* a single `moveSurfaceToLeftRail` action inside the zone model. Rejected: it would make the zone model own rail state and couple the two persistence keys.

### D4 — One writer per key; membership rides the sidebar key

`ttyd-sidebar-active` keeps a single writer. `PersistedSidebarState` and `PersistedShellLayout` gain `leftMembers?: string[]`; `loadActivePanels` parses it, and `saveActivePanels` merges the live membership into the payload it writes, so the shell layout model's whole-object writes cannot clobber it. The membership store hydrates from that key and drops ids that no longer register or that name an instance surface.

### D5 — `left` leaves the zone vocabulary, not just the UI

`SurfaceZone` becomes `"right" | "bottom"` and `PaneHost` drops `"left"` in `zoneHosts.ts`; the same removal runs through `SurfaceZonesState.zones` / `hostSizes`, `SURFACE_ZONES` / `PANE_HOSTS`, `sanitizeSurfaceZonesState`'s parsers and order list, `zoneFit`, `zoneDropTargets`, `ZoneFloatController`, `ShellLayoutModel`'s zone loops, and the controller's `zones.leftOpen` / left-peek cluster-reserve branch. In the kit, `DockZone` / `DOCK_ZONES` / `DOCK_DROP_HOSTS` drop `"left"`, `DockShell` drops its `leftZone` and `leftPeek` slots, and the fit snapshot's left-zone fields go with them (the left side of the row is the session sidebar).

Deleting the type rather than leaving an unused `"left"` member is the point of the change: a compiler error at every leftover call site beats a silently accepted dead zone.

### D6 — Rail affordances: a destination list, not a hardcoded trio

The kit's rail item descriptor stops hardcoding three zone moves (`dock-context-rail.tsx:87-103`) and takes the destinations the caller lists, one of which may be a left-rail move reported as its own intent. The app lists `right`, `bottom` and the rail for single-instance panels, and the zones only for instance surfaces. `moveToLeftZone` becomes `moveToLeftRail` in the kit strings.

Drag-out keeps the existing fixed tiling of the workspace row: the left quarter column, vacated by the left zone, becomes the left-rail drop target for panel drags. Tab drags keep offering hosts only, so the rail is never a tab destination.

The move-back affordance lives on the left rail's switcher: a context menu offering the two zones for parked panels, and nothing for registered left-rail panels.

### D7 — Version 3 migration, membership written before the zone payload

`surfaceZonesPersistence` bumps `STATE_VERSION` to 3. Loading a v2 or legacy payload collects every registered **panel** that resolves to the left zone (persisted `placement === "left"`, or a registered default zone of `"left"`) into left-rail membership, re-homes `tabs.left` at the end of `tabs.right` preserving order and `lastActive`, opens the right zone on the left zone's active instance surface when the left zone was open on one, and drops `zones.left` / `hostSizes.left` / left placements. An instance surface whose persisted placement was `"left"` (its next instance's default home) becomes `"right"`.

The migration writes membership into the sidebar key **and** hydrates the store before writing the v3 zone payload. If the app dies between the two writes, the next load re-runs the migration from the still-v2 zone payload and rewrites the same membership — idempotent, because membership is a set and the store is hydrated, not appended.

## Risks / Trade-offs

- **Two modules writing `ttyd-sidebar-active`** → `saveActivePanels` merges the live membership into every write (D4), so neither writer can drop the other's field.
- **A parked panel leaves the registry-derived surface set, so stale zone state could keep naming it** → the park flow always commits a settle (D3), and the sanitizer's existing "unregistered id" rule covers any path that forgets.
- **Membership changes do not re-render the shell** if a consumer keeps its `useMemo` → the controller's two memoized registry reads are the only ones; D2 converts them and the app's dock tests cover the re-render.
- **A parked panel remounts when it moves between the zone frame and the sidebar** → accepted; panels are single-instance and not keep-alive, and the alternative (portalling panel content into the rail) buys state retention nobody asked for.
- **`add-projects` is unarchived and also modifies `sidebar-placement` requirements** → its revision registers a single left-rail panel — the workspace panel, listing projects and their sessions — and this change's deltas name that panel in the same scenarios, so archiving `add-projects` first leaves a coherent spec either way; the tasks list this as a pre-check, not a code change.
- **Removing kit slots is breaking** → the app is the only consumer; kit stories and tests are updated in the same change, and the kit's `package.json`/changelog conventions decide whether a version bump is needed.
- **Profiles with a left zone open on an instance surface lose that exact arrangement** → the tabs survive in the right zone and the right zone opens on the surface the left zone showed; only the column changes.

## Migration Plan

1. Ship the membership store, the registry split and the v3 migration together; a build that reads a v2 payload without migrating would strand left-zone tabs, so the version bump lands with the parser change, not after it.
2. Migration is one-way and idempotent (D7); there is no downgrade path — an older build reading a v3 payload ignores unknown fields and finds no left zone, so it opens without those surfaces rather than corrupting state.
3. Rollback means restoring the previous build; the migrated profile then shows the affected panels on the right rail and the affected tabs in the right zone.
