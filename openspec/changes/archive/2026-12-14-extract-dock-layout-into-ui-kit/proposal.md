# Proposal

## Why

The shell's dock layout chrome — the zone frame (`ContextPanel`), the context rail (`ContextPanelRail`), the rail hover preview (`RailPeekPanel`), the drag drop overlay (`ZoneDropOverlay`), and the narrow-window fit arbiter (`ZoneFitArbiter`) — lives in the app package, tightly coupled to app stores and stylesheets, even though it is generic, reusable shell chrome with no terminal-specific concerns. Extracting it into the design system kit as a controlled dock surface completes the kit's coverage of the app shell, lets the Storybook workbench develop and verify that chrome independently of the app, and puts app state behind the kit's props-in/callbacks-out data seam instead of inside the components.

## What Changes

- Add a dock layout surface to `@ttyx/ui-kit` (`src/surfaces/dock/`): the zone frame, the context rail (icon items with tonal active state, badges, tooltips, drag reordering, zone-move affordances, order-number reveal), the rail peek preview card, the zone drop overlay, and a headless zone-fit arbiter plus its pure fit planner.
- Refactor the extracted components onto the kit's surface data seam: all state arrives through props and every user intent leaves through callbacks; the kit components subscribe to no store and import nothing from the app package.
- Move the dock chrome styling (`zone.scss`, `contextPanelRail.scss`, `railPeek.scss`) into the kit's token-driven style layer; the app's copies leave with the ported components.
- Add the kit icon glyphs the dock chrome uses (zone close/expand/collapse, zone-left/bottom/right) to the kit sprite; app icon wrappers stay as sprite references.
- Take `@dnd-kit/core`, `@dnd-kit/sortable`, and `@dnd-kit/utilities` as kit dependencies for rail reordering and drag-out gestures.
- Rewire the app: `packages/app/src/dock/` keeps its controllers (zones, drag, peek) and replaces the extracted components with thin adapters binding those stores to the kit surface; `DockShell` renders the kit surface.
- Cover the dock surface in the kit's Storybook workbench with fixtures in both themes, per the kit's surface-coverage requirement; port the app dock unit tests to the kit where behavior moved, and keep app-side integration tests for the adapters.

No externally observable behavior change is intended: placement, resizing, peeking, reordering, dragging, and fit arbitration keep their current behavior.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `ui-kit`: the kit gains a dock layout surface requirement — the zone frame, context rail, rail peek card, zone drop overlay, and zone-fit arbitration, following the kit's controlled surface data seam.
- `app-design-system`: the kit-less chrome carve-out changes — the dock layout chrome (zone frames, context rail, peek card, drop overlay) is no longer app-kept chrome; the app composes it from the kit's dock surface and drops its legacy stylesheets.

## Impact

- `packages/ui-kit`: new `src/surfaces/dock/` surface module and public exports; dock chrome styles in the kit's style layer; new sprite glyphs; new runtime dependencies on `@dnd-kit/core`, `@dnd-kit/sortable`, `@dnd-kit/utilities`; new stories and tests.
- `packages/app`: `src/dock/components/{zone,rail}` components are replaced by kit imports plus store-binding adapters; `DockShell` rewires to them; `zone.scss`, `contextPanelRail.scss`, and `railPeek.scss` are removed; dock unit tests move or are adapted to the adapter seam.
- Behavior parity: existing surface-zones and context-panel-rail behaviors (and their specs) are unchanged; the app-side tests for them keep passing against the adapters.
