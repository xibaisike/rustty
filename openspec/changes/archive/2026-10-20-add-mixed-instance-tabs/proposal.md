# Proposal

## Why

A zone's tab strip today lists only the instances of the zone's single active surface, so opening a diff while the zone shows files hides the file tabs — the instances stay homed there but the user has no way back except the rail. And the center strip is terminals-only: a file or diff moved to the center becomes an invisible ghost even though the pane layer already portals any instance into the center host ("and editors and diffs would, if the center ever hosts them"). Users need one tab area per host where files, diffs, and terminals coexist in a user-chosen order, and the ability to shuttle any tab between a zone and the center.

## What Changes

- Each host (left, right, bottom zones and the center) shows ONE tab strip mixing the instances of all instance surfaces (editor, diff, terminal) homed there, in a single unified order the user controls: drag-sort interleaves tabs across surfaces, not just within one.
- Activating a tab makes its pane the host's visible pane; all tabs of a host stay listed at all times instead of vanishing when another surface takes the zone.
- Any tab can move to the center: a generalized "Move to center" context menu on every tab (today terminals only) and a center drop target in the drag-out gesture, alongside the existing zone targets.
- The center becomes a general tab area: its strip lists center-homed tabs of every surface kind, and the welcome overlay returns when the center has no tab rather than when it has no terminal.
- **BREAKING** Zone sizing moves from per-surface to per-host while a host shows tabs: clicking a different tab never resizes the zone; a drag sizes the host itself. Per-surface sizes remain for the single-instance panels (Info, Git, …).
- Persisted state is rewritten to explicit per-host ordered tab lists with an active-tab pointer (replacing per-instance `home` + `lastActive` derivation); old state is derived into the new shape on load behind a persistence version bump.
- Rail content-visibility generalizes the current terminal rule to all instance surfaces: a surface whose instances are all center-homed leaves the rail (its tabs are represented by the center strip).

## Capabilities

### New Capabilities

(none — the behavior belongs to existing capabilities)

### Modified Capabilities

- `surface-zones`: "Multi-instance surface tabs" rewritten to unified mixed-surface strips per host with cross-surface reorder; "Keep-alive zone panes" extended to name the center as a pane host for every instance surface; "Zone frame" and "Persisted zone state" updated for per-host tab sizing and the tab-list persistence shape.
- `terminal-workspace`: "Center terminal and tab strip" rewritten — the center strip lists tabs of every instance surface homed in the center, and the center shows the active tab's pane; "Welcome overlay" keyed to "no center tab" instead of "no terminal".
- `context-panel-rail`: "Content-driven rail surfaces" generalized — an instance surface is rail-listed only while at least one of its instances is homed in a zone (the center-only rule that terminals follow today applies to editor and diff too).

## Impact

- **Store**: `surfaceZonesStore.ts` state model (`instances` map → per-host ordered tab lists + active pointer), selectors (`activeSurfaceOfZone`, `zoneActiveInstance`, `centerActiveInstance`, `litSurfaces`) and actions (`openSurface`, `activateInstance`, `homeInstance`, `closeInstance`, `reorderInstances`).
- **Persistence**: `surfaceZonesPersistence.ts` version bump + derive-old-state-on-load; `workspaceRestore.ts` reattach flow follows the new actions.
- **Chrome**: `ZoneSurfaceStrip.tsx` and `TerminalStrip.tsx` merge into one host tab row over all four hosts; `ContextPanel.tsx` strip gate and sizing; `DockShell.tsx` center composition, welcome condition, `railVisiblePanels`.
- **Drag/drop**: `zoneDropTargets.ts`, `ZoneDropOverlay.tsx`, `zoneDrag.ts` gain a center target.
- **Tests**: `ZoneSurfaceStrip`, `TerminalMoves`/`DockShell`, `SurfacePanes`, persistence and workspace-restore suites reworked to the new model.
- **Specs**: `surfaceZones.scss` strip styling reused for the center row; no new dependencies.
