# Tasks

Prerequisites (other changes, do not duplicate): `port-context-panel-rail` and `add-surface-zone-layout` must both be archived (or their specs synced) first — this change's `surface-zones` and `context-panel-rail` deltas stack on capabilities those changes introduce, and it builds on the zone store, frames, and `layoutAnimation` util delivered there.

## 1. Keep-alive pane infrastructure

- [x] 1.1 Port `zoneHosts` as a host-element registry (zone bodies from stage 2 plus a center host) and `MovablePane` (one detached `display: contents` node per instance, moved with `moveBefore` when available, `appendChild` otherwise); verify unit/DOM tests that a pane's subtree keeps its DOM state (input focus, scroll position) across a host move and that a missing host unmounts cleanly.
- [x] 1.2 Port the pane layer (the `ContextSurfacePanes` analog): every live surface instance mounts once under a `MovablePane` and portals into its home's host; verify a DOM test that switching a zone's active surface and moving a surface between zones never remounts the pane (component identity preserved).
- [x] 1.3 Replace `ReactWidget.onResize`'s window-resize dispatch with per-host `ResizeObserver` + fit-on-settle through the stage-2 `runWhenLayoutSettled` util; verify tests that a simulated drag settles into one refit and a toggle refits within the interaction.

## 2. Center host and terminal strip

- [x] 2.1 Build the center host (renders the active terminal's pane inside the workspace center) and wire `SessionTerminal` mounting into it via the pane layer instead of Lumino widgets; verify in the running app that a terminal renders, fits, and stays interactive with the sessions panel switching sessions as before.
- [x] 2.2 Port the terminal strip above the center (dnd-kit sortable tabs by session label, close buttons, reorder persistence, "+" new-terminal action reusing the sessions layer's creation seam); verify component tests for reorder/close/new-terminal and that activating a tab swaps the center pane without remount.
- [x] 2.3 Replace the welcome widget with an on-demand center overlay shown while no terminal exists; verify tests that a fresh profile shows the overlay, creating the first terminal replaces it, and closing the last terminal brings it back.

## 3. Terminals as surfaces

- [x] 3.1 Extend `surfaceZonesStore` with the instance model (per-surface instance lists with home and last-active, terminal instances keyed by session id) and actions to home a terminal in the center or a zone; verify unit tests for home changes, one-visible-per-zone, and instance lifecycle invariants.
- [x] 3.2 Wire terminal moves: strip tab drag-out to zones (stage-2 drag gesture), rail icon and context-menu moves for the terminal surface, and the cap behavior (a further terminal joins its region's strip as a tab); verify DOM tests for each move path and that a move never remounts the terminal (scrollback intact).
- [ ] 3.3 Verify keep-alive end to end on the Tauri targets: move a terminal center → bottom zone → center and check scrollback, selection, and cursor survive; confirm `moveBefore` behavior per webview and note focus behavior with the `appendChild` fallback.

## 4. Editor and diff surfaces

- [x] 4.1 Route file opening through `openSurface("editor", {path})`: the explorer's activate, the search panel's match activation, and the git views' diff opening create editor/diff instances instead of dock widgets; `FileEditor`/`GitDiffViewer` render as panes; verify component tests that opening from each path creates one instance per file (reopen focuses) and that errors surface in the editor tab.
- [x] 4.2 Implement the editor surface's zone strip (instances of the active multi-instance surface, disambiguating folder labels for same-named files, reorder/close/activate); verify tests for two-file tabbing, close-one-keep-sibling, and label disambiguation.
- [x] 4.3 Add the content-driven rail entries (editor, diff, terminal icons appear only while an instance exists, joining the visible order and digit mapping; leaving when the last instance closes); verify rail tests for hidden-while-empty, appear-on-open, leave-on-last-close, and digit remapping.
- [x] 4.4 Retire the `onSidebarPanelRequest` bus's dock-era paths: panel-surfacing requests (e.g. the Info panel's change-counts row) resolve to zone/surface activation through the store; verify the Info → git flow works with git homed in any zone.

## 5. Lumino removal

- [x] 5.1 Delete `ReactWidget.ts`, `ContentRegistry.ts`, `register.tsx`, `layoutPersistence.ts`, the `openWidget`/`findWidget` global API, and the `@lumino/widgets` + `@lumino/messaging` dependencies with their CSS imports; verify `npm run typecheck`, the full vitest suite, and a build with no Lumino references remaining.
- [x] 5.2 Rewrite the tests that leaned on the old seams: `DockShell` tests against the new layout, xterm addon tests against host-observer refits (no window-resize dispatch), and any e2e locators that targeted Lumino tab chrome; verify the suites pass with role/accessible-name locators.

## 6. Workspace persistence and integration

- [x] 6.1 Extend the persisted store with the workspace state (center tab order and active tab, terminal/editor/diff instances, homes, and zone tabs) and restore on reload by reattaching to surviving sessions, dropping dead ids; verify tests for full-arrangement restore, dead-session drop, and the one-way compatibility of the old (inert) hash being simply absent.
- [x] 6.2 Playwright pass: strip reorder/close/new-terminal, tab switch without remount, terminal moves across zones with scrollback intact, editor/diff opening from explorer/search/git, welcome overlay transitions, reload restoration, and the four-view cap; verify the suite goes green.
- [ ] 6.3 Manual acceptance against every scenario in `specs/terminal-workspace/spec.md` and the three modified-capability deltas, including a ~10-terminal soak for memory with all panes mounted; note any gaps back into the change before archive.

## Workflow follow-up

- Archive `port-context-panel-rail` and `add-surface-zone-layout` (or sync their specs) before validating this change's stacked deltas.
- Rebase `align-file-explorer-with-session-cwd`'s stale `file-explorer` restatement onto current main before it archives (tracked since stage 2).
- After this change archives, the Lumino-free shell is the baseline; a future change could revisit split grids on top of zones if the cap ever bites.
