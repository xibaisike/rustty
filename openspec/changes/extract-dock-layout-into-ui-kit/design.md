# Design

## Context

See proposal.md — Why. The five dock components in `packages/app/src/dock/components/{zone,rail}` are generic shell chrome with three kinds of coupling to the app:

- **Store coupling**: every component subscribes to zustand controllers (`SurfaceZonesController`, `ZoneDragController`, `RailPeekController`) via selector hooks, violating the kit's Surface Data Seam.
- **Style coupling**: chrome classes (`ttyd-zone*`, `ttyd-context-rail*`, `ttyd-rail-peek*`, `ttyd-zone-drop*`) live in app SCSS (`zone.scss`, `contextPanelRail.scss`, `railPeek.scss`); the kit owns the token layer (`oc-glass-floating` already exists there).
- **Registry coupling**: panel definitions come from the app's `SidebarRegistry`; pane bodies and header toolbars portal through the app's `zoneHosts` keep-alive registry.

Facts that shape the approach: `planZoneFit` (`app/src/dock/zone/zoneFit.ts`) is already a pure module; the zone glyphs (`fullscreen`, `layout-left`, …) are already kit-sprite-backed; kit surfaces already localize strings through `useUiKitStrings`; the rail needs `@dnd-kit/*`, which the kit does not depend on yet; the kit main entry exports surfaces flat (file-view, git-view, editor) with stories as the coverage gate.

## Goals / Non-Goals

**Goals:**
- A kit dock surface (`packages/ui-kit/src/surfaces/dock/`) whose components are fully controlled: state in via props, intent out via callbacks, zero store imports, per the ui-kit spec's Surface Data Seam and the delta's requirements.
- Generic chrome behavior moves with the components: resize-drag tracking, measurement/ceiling math, open/close/expand animation, rail DnD, peek card animation, drop-overlay pointer tracking, and the fit planner/arbiter memory.
- App-side adapters in `packages/app/src/dock/` bind the existing controllers to the kit props, so surface-zones and context-panel-rail behavior (and their tests) are unchanged.
- The three dock SCSS sheets die with the port; the classes move into the kit style layer token-driven.

**Non-Goals:**
- No visual or behavioral redesign — extraction is behavior-preserving.
- Not extracting `HostTabsRow`, `RailSurfacesDialog`, the keep-alive pane host registry (`zoneHosts`), or the controllers themselves; they stay app-side (the five named components move, plus `DockShell`'s layout — see the scope update below: with the shell's DOM-level anchors unchanged, the shell composition itself moved to the kit as a slot-composition `DockShell`; the app keeps the store-binding adapter).
- No change to the kit's consumer contract (React 19 / Tailwind 4 peers, source consumption, Tailwind scan requirement).
- Not moving the app's Lumino center docking or left activity rail.

## Decisions

### D1: Controlled components with an app adapter layer, not store injection

The kit surface receives props and emits callbacks; a thin adapter module per component in the app does the `useSurfaceZones`-style selecting and passes derived props. Alternative considered: exporting hooks that accept a store interface (dependency injection of the store contract) — rejected because it leaks an app-shaped state contract into the kit, against the Surface Data Seam requirement, and makes Storybook fixtures need a mock store instead of plain props.

Adapter mapping:

| Kit component | Props (from app store) | Callbacks (to app store) |
| --- | --- | --- |
| `DockZoneFrame` | `zone`, `open`, `expanded`, `size`, `showsTabs`, `title`/`icon`, header slot element, body content | `onResizeCommit`, `onToggleExpanded`, `onClose` |
| `DockContextRail` | `items` (id/icon/label/description), `litIds`, badges, `savedOrder`, `showOrderNumbers`, `footer` | `onToggleItem`, `onReorder`, `onHoverItem`/`onLeaveItem`, `onMoveToZone`, `onZoneDragStart` |
| `DockRailPeek` | `peek` state (surface id, zone, phase), `size`, content, animation ms | `onDismiss`, pointer enter/leave, animation-end |
| `DockZoneDropOverlay` | `drag` (label + per-host measured rects), `hoveredHost` | none (presentational) |
| `DockZoneFitArbiter` + `planDockZoneFit` | side open/width facts, `sessionsOpen`, `sessionsWidth` | `onFoldSessions`, `onUnfoldSessions`, `onDisplaceZone`, `onRestoreZone` |

### D2: Chrome interaction logic moves into the kit; app keeps only state ownership

Measurement (`ResizeObserver` + workspace-row ceiling), deferred-follow resize, focus-on-open, the inert-after-close animation seam, the rail's DnD sensors/activation constraints, the peek card's animation-end listener, and the drop overlay's transform-writes chip are generic chrome and live in the kit. The arbiter's memory (what it folded or displaced) also lives in the kit component — it is arbitration bookkeeping, not app data. Alternative: keep logic app-side and ship presentational shells — rejected; it would strand the hardest parts to reuse in the app and leave the kit surface a skin.

### D3: Header toolbars and keep-alive panes stay app-portalled; the kit renders slot elements

The kit frame and peek card accept an optional header slot element to mount (the mechanism the app's `zoneHeaderSlot` uses today, generalized into a kit prop), so the app's `zoneHosts` pane/toolbar portalling keeps working unchanged. The kit never learns what a "pane host" is. Alternative: move `zoneHosts` into the kit — rejected; keep-alive pane identity is app state (surface-zones requirement), not chrome.

### D4: Styles move as token-driven CSS into the kit style layer; class names stay

`surfaces/dock` styles ship in the kit (a `dock.css` folded into the styles entry), keeping the `ttyd-*` class names so DOM-anchored app tests and e2e selectors keep matching, with hardcoded values replaced by kit tokens per the app-design-system token rules. `zone.scss`'s interaction with shell classes (`header-glass-panel`, cluster reservations) is audited during the port; belong-to-shell rules stay app-side.

### D5: `@dnd-kit/core`, `@dnd-kit/sortable`, `@dnd-kit/utilities` become kit runtime dependencies

The rail's reordering and drag-out are kit behavior now, so the kit declares the dependencies (regular deps, not peers — the consumer's pipeline compiles the kit from source). The main entry re-exports the dock surface like the other surfaces; tree-shaking keeps DnD out of consumers that never import it.

### D6: Strings, icons, and stories follow the kit's existing seams

Dock chrome strings ("Resize panel", "Close panel", "Move to … zone", badge copy) default to English via `useUiKitStrings` overrides (Internationalization Seam). Zone glyphs render through the kit `Icon` sprite; the sprite scan regenerates with the dock surface's usages. Stories cover each component's states in both themes (Surface Coverage requirement), with fixtures replacing the app stores.

### D7: Provenance and tests

The kit files carry provenance headers naming their app source paths (mirroring the kit's ported-markup rule). `planZoneFit`'s existing app unit tests port with it; component behavior tests (resize commit, inert close, rail reorder/badge/tooltip intents, peek phases, overlay rendering, arbiter fold/displace/restore) ship in the kit; the app's dock integration tests keep running against the adapters as the behavior-parity gate.

## Risks / Trade-offs

- [Behavior drift from the store-to-props split: selector subscriptions also gate re-renders, and naive prop passing can re-render live terminal panes per commit] → Adapters keep the `useShallow` primitive-projection selectors; kit components stay referentially stable in their props; app dock perf tests (`ContextPanel.test.tsx` selector cases) port to the adapter.
- [SCSS→CSS move subtly changes specificity or theme reaction] → Port class-by-class with the same names, verify in Storybook both themes plus the app's e2e suite before deleting the app sheets.
- [Rail drag-out straddles kit (sensors, reorder) and app (zone drag controller, drop overlay)] → One callback boundary (`onZoneDragStart(itemId, point)`) hands the gesture to the app's `ZoneDragController`; reorder never fires when drag-out claimed the drop (current `gesture.finish()` guard moves into the adapter wiring).
- [Kit bundle grows with DnD for consumers that only want primitives] → Dock surface imports DnD only in the rail module; document the tree-shake expectation in the kit README.
- [Measurement edge cases live in the workspace row's DOM contract (`data-workspace-row`)] → The kit frames measure through a caller-provided row element/ref prop instead of a global selector; the app adapter passes its row.

## Migration Plan

1. Land the kit dock surface (components, styles, sprite glyphs, strings, stories, tests) — additive, no app change; rollback is deleting unused kit code.
2. Write the app adapters and switch `DockShell` imports to them; run the app dock test suite (parity gate) and e2e rail/zone flows.
3. Delete the five app components and the three SCSS sheets; regenerate the kit sprite (drops only glyphs nothing references).
4. Rollback at any step: the kit addition is inert until the app imports it; reverting the adapter commit restores the app exactly.

## Open Questions

- Whether the dock surface later wants its own export subpath (like `./monaco`) once a second consumer appears; default is the main entry like the other surfaces — decidable during implementation without changing specs or tasks.
- Whether `HostTabsRow` and the surfaces dialog follow into the kit in a later change; out of scope here.
