# Tasks

Prerequisites (other changes, do not duplicate): `port-context-panel-rail` must be archived or its specs synced before this change's `context-panel-rail` delta can validate (its other deltas validate against main specs today). Its dnd-kit dependency, rail component, and `visibleRightPanels` helper are built there. `add-surface-zone-layout` must itself land before `replace-lumino-dock`.

## 1. Zone state foundation

- [x] 1.1 Create `packages/app/src/dock/surfaceZonesStore.ts` (module store + `useSyncExternalStore` hook, the `GitQueryStore` pattern) holding placement (surface → zone, absent = default zone), per-zone view state (`isOpen`, `expanded`, `activeSurface`), and per-surface sizes, with actions for open/close/activate/move/resize/expand; verify unit tests for each action's invariants (one zone one active surface, moving the last surface closes the source zone).
- [x] 1.2 Add persistence for the store (`ttyd-surface-zones` key) with the one-way migration seed from `ttyd-sidebar-active`'s right-side id (fires only when the new key is absent) and hygiene for stale surface ids; verify unit tests for seeding, stale-id dropping, and round-trip restore.
- [x] 1.3 Port the `layoutAnimation` util (`beginLayoutAnimation`, `runWhenLayoutSettled`, `cancelWhenLayoutSettled`, easing constant) and `useOpenUntilSettled` from the reference; verify unit tests that callbacks run when the animation settles and are cancelled on unmount.

## 2. Zone frames and shell layout

- [x] 2.1 Create the zone frame component (per-zone geometry: side zones width-sized, bottom height-sized; header with active surface title, expand control, close; resize handle with 100ms deferred-follow and final apply on release; min sizes 320/160 with work-area minimums 400/200; animated open/close/expand through the layoutAnimation util; spacer-held expand overlay) with app-level SCSS on kit tokens; verify component tests for resize clamping, per-surface size persistence, expand overlay, and Escape closing only the focused zone.
- [x] 2.2 Restructure `DockShell`'s workspace row to `[sessions bar][left zone][dock area][right zone][context rail]` with the bottom zone beneath the dock area, replacing the right outlet with the right zone; verify in the running app that the dock still fits through its `ResizeObserver`, a closed zone takes no space, and all three zones can host a surface.
- [x] 2.3 Render zone bodies inline from the store's active surface (no keep-alive this change); verify a component test that activating a different surface in a zone swaps content and that closing a zone unmounts its surface cleanly.

## 3. Surface registration and rail semantics

- [x] 3.1 Add `defaultZone` to `SidebarPanelDef` (omitted = `"right"`) and route registration, resolution, and the `visibleRightPanels` helper through the surface idiom; update default registrations (sessions stays a left-rail panel; info, files, search, git become right-zone surfaces, info as the right zone's default); verify registry unit tests mirroring the `sidebar-placement` delta scenarios.
- [x] 3.2 Rework rail lit-icon semantics to one lit icon per open zone (subscribe the rail to the zone store; activating an icon opens its surface in its current zone; `aria-pressed` per lit icon); verify component tests for multi-lit rendering and click-to-open-in-zone, including a closed-zone case.
- [x] 3.3 Point digit switching and the rail's shared visibility helper at surface activation (Ctrl/Cmd+N opens the Nth visible surface in its zone); verify a DOM-level test that Ctrl/Cmd+2 opens the second surface's zone with it active.
- [x] 3.4 Rebind Ctrl/Cmd+J in the capture-phase handler to toggle the right zone (restore its most recently active surface) and port `zoneEscape`; verify tests for the J toggle cycle and Escape closing only the focused zone.

## 4. Surface moves

- [x] 4.1 Port the zone drag gesture and drop-target math (targets measured once at gesture start — an open zone's frame rect, a closed zone's inset phantom — hit-test on pointer move, no reflow until drop) and the `ZoneDropOverlay` visuals; verify unit tests for target hit-testing and a DOM test that a completed gesture moves and opens the surface while a cancelled one changes nothing.
- [x] 4.2 Wire the gesture into the rail: a dnd-kit drag leaving the rail's rect becomes a zone move (in-rail drags keep reordering); add the ui-kit `ContextMenu` on rail icons offering moves to the other zones; verify DOM tests for drag-out-to-move vs in-rail reorder disambiguation and each context-menu item performing its move.

## 5. Fit policy and narrow viewport

- [x] 5.1 Port the fit arbiter and planner: when an opening side zone would leave the work area below minimum, fold the sessions bar, then close the opposite side zone; restore as room returns unless the user changed the piece meanwhile; verify unit tests for the plan function and an integration test running the arbiter against a resizing container.
- [x] 5.2 Keep the narrow-viewport overlay hosting a zone's last active surface (zone resolution shared with the wide layout) and verify the existing <600px overlay tests still pass with zone state behind them.

## 6. Integration

- [x] 6.1 Playwright pass: zone open/close/resize/expand, drag-out moves, context-menu moves, fit policy on a narrow window, Ctrl/Cmd+J zone toggle, and arrangement persistence across reload; verify the suite goes green with role/accessible-name locators.
- [x] 6.2 Manual acceptance against every scenario in `specs/surface-zones/spec.md` and the four modified-capability deltas; note any gaps back into the change before archive.

## Workflow follow-up

- Rebase `align-file-explorer-with-session-cwd`'s stale `file-explorer` restatement (its text predates the archived `add-right-panel` wording and this change's zone wording) onto current main before it archives.
- Archive `port-context-panel-rail` (or sync its specs) before validating this change's `context-panel-rail` delta.
- Archive this change before `replace-lumino-dock` authors its deltas against the `surface-zones` capability introduced here.
- Acceptance note (6.2): every scenario in the `surface-zones` delta and the four modified-capability deltas is exercised by the new `e2e/surface-zones.spec.ts` (13 tests, role/accessible-name locators) plus the unit/DOM suites; no gaps found. The zone header's toolbar-slot seam (`zoneHeaderSlot.tsx`) ships with the frame but has no surface consumer yet — surfaces adopt it without shell changes when they need it.
- Baseline note (6.2, pre-existing, verified at HEAD `06bceee` by stash/build/run): the e2e suite in this checkout already fails before this change — sixel/session-name strict-mode violations (welcome + sessions inputs), OSC 133/OSC 7 shell-integration flows (`shell.spec`, `file-explorer.spec.ts:35`, flaky `dual-sidebar.spec.ts:182` under parallel workers), and load-sensitive terminal specs. None touch zone behavior; the specs covering this change's areas (surface-zones, dual-sidebar, context-rail, activity-bar) are green serially.
