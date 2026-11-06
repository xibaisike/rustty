# Design

## Context

The center is a Lumino `DockPanel` (`packages/app/src/dock/DockShell.tsx`): terminals, the welcome page, file editors, and diff viewers mount as `ReactWidget`s — each with its own `createRoot`, cutting them off from React context (`ActiveSessionContext` reaches them only through the non-reactive fallback in its default value). `ContentRegistry` factories map contentType → component; `layoutPersistence` round-trips `dock.saveLayout()` through the URL hash, which never worked: Lumino's config holds live `Widget` instances, `JSON.stringify` throws on their circular DOM references, and the `catch` swallows it. `ReactWidget.onResize` compensates for resizing by dispatching window `resize` events so xterm's FitAddon refits. The "+" tab flow runs through `dock.addRequested`.

Stages 1–2 delivered the context rail and the zone system with `surfaceZonesStore` (placement, views, sizes), zone frames, moves, and the fit arbiter; zone bodies currently render surfaces inline.

The reference implementation for this stage: `MovablePane.tsx` + `zoneHosts.ts` + `ContextSurfacePanes.tsx` (keep-alive panes portalled into zone bodies), `SessionTabsStrip.tsx` (dnd-kit strip), and `lib/layoutAnimation` (already ported in stage 2).

## Goals / Non-Goals

**Goals**
- One React tree: terminals, editors, and diffs mount once and move as DOM, never remounting.
- The center as the active terminal's host with a sortable strip, replacing Lumino's tab chrome.
- Real workspace persistence (center tabs, placements, zone tabs) restoring on reload.
- Lumino removed: no `@lumino/*` dependency, no per-widget React roots, no inert hash serializer.

**Non-goals**
- More than three zones or free-form split grids (the accepted four-view cap).
- Per-session workspace state; a floating/maximized terminal mode; changes to the sessions bar.
- Server-side session lifetime changes — restoration reattaches to whatever survives.

## Decisions

### D1: Panes replace widget roots — one React tree, portals for placement

A pane layer (the `ContextSurfacePanes` port) mounts every live surface instance once, wrapped in a `MovablePane` port: a detached `display: contents` element per instance, moved between host elements (zone bodies from stage 2, plus the new center host) via `moveBefore` where the webview provides it and `appendChild` otherwise. `zoneHosts` becomes a registry of host elements per zone plus the center. `ActiveSessionProvider` then covers terminals and editors for free — the cross-root seam is deleted, not worked around.

*Alternative:* keep `ReactWidget` roots and re-dispatch context. Rejected — it preserves the exact seam this change exists to remove.

### D2: The center strip lists center-homed terminals; zones list their own

The strip above the center lists the terminals whose home is the center — the direct analog of today's dock tabs — with reorder, close, and the "+" new-terminal action (replacing `dock.addRequested`). A terminal moved to a zone leaves the strip and appears as that zone's tab; moving back re-lists it. Clicking a strip tab makes that terminal the center terminal by swapping which pane the center host holds — a DOM move, not a remount. This keeps today's mental model (dock tabs) instead of inventing a global terminal switcher the sessions panel already provides.

### D3: Instances extend the stage-2 store; multi-instance strips render per zone

`surfaceZonesStore` gains an instance model: per-surface instance lists keyed by instance id (`editor` instances by path, `terminal` instances by session id), each with its home and last-active time. A zone hosting a multi-instance surface renders a strip of its instances (reorder, close, activate — the dnd-kit `SortableTabsStrip` port); single-instance surfaces keep the title header from stage 2. The editor's tab labels port the reference's disambiguating-folder logic for same-named files.

### D4: Restoration reattaches to surviving sessions; the hash serializer is deleted, not fixed

Workspace persistence extends the store's key: center tab order + active tab, terminal placements, editor/diff open instances. On reload the frontend reattaches to the server's live PTY sessions by id — the reconnect machinery (lazy scrollback, reconnect scrollback tests) already handles session reattachment — and drops persisted ids whose sessions no longer exist. The Lumino hash layout is removed without a replacement: it never produced a working restore, so nothing regresses; the store is the first real persistence of terminal arrangement.

### D5: Fit moves to per-host ResizeObserver + fit-on-settle

Each pane host (center, zone bodies) gets a `ResizeObserver`; refits schedule through the stage-2 `runWhenLayoutSettled` util so a zone drag fits once on release. This replaces `ReactWidget.onResize`'s window-resize dispatch; `SessionTerminal`'s fit path changes from "listen for window resize" to "observe my host," which also stops terminals in inactive tabs from fitting on unrelated window changes.

### D6: Editor and diff become surfaces opened through the store, not `openWidget`

`FileEditor` and `GitDiffViewer` components are reused as panes: opening a file from the explorer, search, or git views calls an `openSurface("editor", {path})` store action instead of the global dock API; `ContentRegistry`, `register.tsx` factories, and the `openWidget`/`findWidget` API are deleted with the dock. The welcome page becomes an on-demand center overlay (the reference's full-page-view pattern) shown while the center has no terminals.

### D7: Terminal creation flows through the sessions layer, surfaced at the strip

The strip's "+" requests a new terminal the way the sessions panel does today (same session-creation seam), then homes it in the center. No new backend surface; the spec's "new-terminal action" is this composition.

## Risks / Trade-offs

- [**BREAKING**: split grids disappear; four visible views is the cap] → Accepted in the proposal: zones + center cover the multiplexing this app's users get value from; grids return only as a future change on top of zones.
- [`moveBefore` availability varies by webview (WebView2 yes; WKWebView/WebKitGTK version-dependent)] → Fallback is `appendChild`, which can drop focus once per move; state never depends on it. Verify on the Tauri targets in tasks.
- [Reload restoration depends on server session lifetime] → Server restarts drop sessions; the workspace drops dead ids and shows the welcome overlay — no crash, same story as today's reconnect flow.
- [Many keep-alive xterms stay mounted] → Today's Lumino dock also keeps widgets attached; cost is equivalent. Verify memory with a soak of ~10 terminals in tasks.
- [Delta stacking: this change's deltas validate against stage 2's capabilities] → `surface-zones` and `context-panel-rail` exist in main only after stage 2 archives; authoring order documented in tasks and proposals.
- [Wide test fallout: `DockShell` tests, xterm addon tests that rely on `ReactWidget`'s window-resize dispatch] → Task group 5 rewrites those against the host-observer model; no spec behavior depends on the dispatch mechanism.

## Migration Plan

1. Land `add-surface-zone-layout` (prerequisite for the store, zone frames, and hosts).
2. Ship pane infrastructure (`zoneHosts`, `MovablePane`, pane layer) with panels still inline — keep-alive becomes available but not required.
3. Move terminals into the center host + strip; then editors/diffs as surfaces; then delete Lumino (`ReactWidget`, `ContentRegistry`, `register.tsx`, `layoutPersistence`, `@lumino/*` deps and CSS) in one cutover commit.
4. Turn on workspace persistence + restoration.
5. Playwright pass; manual acceptance against every scenario in `specs/`.

Rollback: the Lumino deletion is one commit — revert restores the dock; the store's persisted keys are additive and ignored by the old code.

## Open Questions

- Whether a "close all terminals" affordance belongs on the strip (today's Lumino tab-bar context menu had equivalents). Safe to defer: closing tabs exists, and the sessions panel already offers session-level operations.
- Whether dead sessions should surface a notice on reload rather than silently dropping. Safe to defer: the spec only requires the drop; a notice is additive.
