# Design

## Context

See proposal.md for motivation, and the spec deltas for the required behavior. The relevant current state:

- `surfaceZonesStore.ts` holds `instances: Record<InstanceSurfaceId, SurfaceInstance[]>`; each instance carries `home: PaneHost` and a `lastActive` stamp. Visibility is *derived*: `visibleInstance` picks the highest-stamp instance per (surface, host), and `ZoneView.activeSurface` names which surface a zone shows. Tab order exists only as array order *within* one surface's list.
- The pane layer (`SurfacePanes.tsx`) already mounts every instance and portals it into its host body, including the center (`zoneHosts.ts` has a `"center"` body the `DockShell` registers). Non-terminal instances homed in the center are simply never selected by `centerActiveInstance`, which reads only the terminal surface.
- `sanitizeSurfaceZonesState` (`surfaceZonesPersistence.ts`) is the single hygiene rule run after every action and on load; `localStorage` holds one unversioned key `ttyd-surface-zones`.
- `ZoneSurfaceStrip.tsx` and `TerminalStrip.tsx` are near-identical dnd-kit rows; `instanceLabel()` already disambiguates paths across sibling instances.

## Goals / Non-Goals

**Goals:**
- One ordered tab list per host (`left | right | bottom | center`) mixing editor, diff, and terminal instances, as the store's source of truth for what exists and what shows.
- The center as a general tab host with the same rules the zones have, reachable by menu and by drag drop.
- A persistence migration that never loses a live instance's state or the user's order.

**Non-Goals:**
- Split views (multiple panes visible in one host) and the same instance present in two hosts — a tab has exactly one home, as today.
- Single-instance panels (Info, Git, …) as tabs — a panel still *replaces* a zone's visible pane while its tab strip waits behind it (see the "Tabs wait behind a panel" scenario).
- Digit-shortcut and rail ordering changes beyond the generalized visibility rule.

## Decisions

### D1. State model: explicit per-host tab lists replace `instances`
`SurfaceZonesState.instances` and `ZoneView.activeSurface`'s instance handling are replaced by:

```ts
type TabRef  = { surface: InstanceSurfaceId; id: string };
type Tab     = TabRef & { lastActive: number };  // stamp kept for one rule, see D2
tabs:  { left: Tab[]; right: Tab[]; bottom: Tab[]; center: Tab[] };
activeTab: { [host in PaneHost]: TabRef | null };
```

Order and active-ness become stored facts instead of `visibleInstance`/`lastActive` derivations, because a unified cross-surface order cannot be derived from per-surface arrays. *Alternative considered:* keep `instances` and add a separate order map — rejected as a dual source of truth that sanitize would have to reconcile forever.

Actions map to splices: `openSurface` appends (insert-after-active was rejected: end-of-strip is the visible convention and keeps the action total), `activateInstance` sets the host pointer, `homeInstance` splices out of one host and appends to the target, `reorderInstances` becomes `reorderTabs(host, active, over)` working across surfaces, `closeInstance` splices and falls the active pointer to a neighbor. `closeInstance`/`homeInstance` emptying a zone triggers the existing settle-style fall-forward/closing, now by "host has no tabs and no panel" rather than per-surface lists.

Tab ids must be composite (`surface + "\0" + id`) for dnd-kit sortable ids: a terminal session label can equal a file path.

### D2. `ZoneView.activeSurface` survives, but only names panels and the shown surface
A zone's visible pane is: the active tab's pane while `activeSurface` is an instance surface, else the named panel's content. Clicking a tab sets `activeSurface = tab.surface` and the host's `activeTab` to that tab; clicking a panel rail icon sets `activeSurface = panelId` and leaves `activeTab` untouched, so the strip returns to the same tab (spec: "Tabs wait behind a panel"). Keeping one field preserves `litSurfaces`, `toggleSurface`, and the rail/digit behavior with minimal churn. The `lastActive` stamp survives *only* for the rail rule "reopening follows the surface's most recently active zoned instance"; pure order-based fallback was rejected because it changes that existing spec'd behavior.

### D3. Zone size memory moves to per-host while the zone shows tabs
`ContextPanel` today reads `sizes[activeSurface]`, which would resize the zone on every tab click. Add `hostSizes: Record<SurfaceZone, SurfaceSize>`; the resize handle writes it whenever the zone shows tabs, and the panel path keeps writing `sizes[surfaceId]` exactly as today. *Alternative:* per-tab sizes — rejected outright, it is the jumpiness the spec delta forbids.

### D4. One `HostTabsRow` for all four hosts
Merge `ZoneSurfaceStrip` and `TerminalStrip` into a single component parameterized by host (zone frames and the center render it; the center variant keeps the "+" new-terminal button outside the scroller, as today). `instanceLabel` gains a tab-list-wide sibling set so file/diff disambiguation spans surfaces. Drag-out uses the existing `startZoneDragGesture`; the row's context menu offers moves to every other host for all surfaces (today: "Move to center" on terminals only).

### D5. The center joins the drop targets for tab drags, not for rail drags
`computeZoneDropTargets` gains a `center` rect: the dock column above the bottom band (`[data-workspace-dock]` minus the bottom target), following the existing no-overlap rule. Tab-strip gestures receive all four targets; rail-icon drags keep the three zone targets because panels cannot live in the center. `homeInstance` already accepts `PaneHost`, so no store-side change.

### D6. Persistence: version the payload and derive legacy lists
The `ttyd-surface-zones` payload gains a version marker; a payload without it is read by the legacy path, which builds `tabs[host]` by concatenating, in editor → diff → terminal surface order, each surface's legacy list filtered to that home — preserving both the array orders the user dragged and the homes. `activeTab[host]` is seeded from `visibleInstance` (highest `lastActive` among the host's first group... seeded as: the legacy `activeSurface`'s visible instance when present, else the host's overall most recent tab), `hostSizes[zone]` from that zone's `sizes[activeSurface]`. Sanitize is rewritten to the new shape (drop unknown surfaces' tabs, collapse duplicates, null dangling active pointers) and runs in both paths, so load and actions agree as before. No dual-write: after first migration the new shape is the only thing persisted.

### D7. Rail visibility and welcome overlay follow the tab lists
`railVisiblePanels` uses "has a zone-homed tab" for all three instance surfaces (the terminal rule generalized). The center's welcome overlay keys off `activeTab.center === null`, not `centerActiveInstance` being a terminal; `DockShell`'s `ttyd-center-host` needs no change — it already portals any pane.

## Risks / Trade-offs

- [Store-model rewrite touches nearly every zone test] → migrate suites in the same change; `__tests__/ZoneSurfaceStrip`, `TerminalMoves`, `DockShell`, `SurfacePanes`, persistence, and `WorkspaceRestore` are the ledger. Keep selector names (`activeSurfaceOfZone`, `zoneActiveInstance`) as adapters where the shape matches so component churn stays local.
- [Legacy derivation guesses at order the old model never expressed across surfaces] → deterministic rule (D6) plus a persisted-both-load test proving every legacy instance survives as a tab in its old home; interleaving is the user's to re-establish by dragging.
- [Cross-host drag onto a small center target beside a wide bottom band could mis-hit] → targets are measured once at drag start (existing rule); center target sits above the bottom band, no overlap by construction.
- [Per-host sizing changes behavior for users who sized zones per surface] → one-time derivation (D6 seeds `hostSizes` from the previously active surface's size); documented as BREAKING in the proposal.
- [`lastActive` stamp kept only for the rail rule invites dead-code drift] → named explicitly in the store comment and covered by the existing `toggleSurface` reopen test.
