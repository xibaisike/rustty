# Design

## Context

The right rail is the mirrored `ActivityBar` (`packages/app/src/components/activitybar/ActivityBar.tsx`): 32px rail, 24px icons, accent border indicator, native `title` tooltips, fixed registration order. Both rails read from `SidebarRegistry` (`getPanelsBySide`) and `DockShell` keeps per-side active state persisted through `sidebarPersistence` (`ttyd-sidebar-active`, per-side `{left, right}` with read-time legacy migration).

The data the badge needs already flows: `GitQueryStore` exposes session/repo-scoped git snapshots (its keying was lifted for the Info panel in `add-right-panel`, so the store already serves subscribers outside the GitPanel), and the Info panel's Session section renders the same change count from it. The ui-kit carries openchamber-derived Tooltip, Checkbox, Dialog, and ContextMenu primitives; `@dnd-kit` is not yet a dependency. `DockShell` owns the capture-phase window keydown pattern (Ctrl/Cmd+B, Ctrl/Cmd+J) that guarantees chords never reach a focused xterm.

openchamber's `ContextPanelRail.tsx`, `ContextRailSurfacesDialog.tsx`, and `lib/surfaces/registry.ts` are the reference implementation this change ports.

## Goals / Non-Goals

**Goals**
- The right rail's presentation, ordering, visibility, and shortcuts as a port of the reference rail, built on existing kit primitives and tokens — no new design language.
- One persisted rail state (order + hidden set) shared by the rail UI and the digit shortcuts.
- The git badge from the one shared git query; no parallel fetching.

**Non-goals**
- Touching the left rail, panel content components, or the Lumino dock.
- Panels moving between rails or into zones (`add-surface-zone-layout`).
- A configurable keybinding map (existing open question from `add-right-panel`, unchanged).

## Decisions

### D1: A dedicated `ContextPanelRail` component; `ActivityBar` becomes left-only

The rail is a new component under `packages/app/src/dock/` (rail + item + dialog), rendered by `DockShell` for the right side. `ActivityBar` drops its `side="right"` mirror mode and stays the left bar.

*Alternative:* restyle the shared `ActivityBar` for both sides. Rejected — the two rails are different instruments (navigation bar vs inspection launcher) and the rail needs dnd-kit, tooltips, and badges that the activity bar has no reason to carry.

### D2: Order and hidden set persist beside the active-panel state, in the same key

`sidebarPersistence`'s object gains `rightOrder: string[]` and `rightHidden: string[]`. Read-time hygiene mirrors the reference registry: unknown ids are dropped, unlisted panels append in registration order, so registry changes never strand the rail. Hidden persists as the *set* (not the visible list) so panels registered later default to visible.

*Alternative:* a separate localStorage key for rail composition. Rejected — two keys for one rail invites divergence and a second migration story.

### D3: Badge subscribes to `GitQueryStore`; suppression keys off the active panel

The rail item for `git` subscribes to the same store the Info panel and GitPanel use. The badge is suppressed exactly while `info` is the right side's active panel — the Info panel then shows the same count a few pixels away ("two live counts for one fact is one too many"). Counts render as `99+` beyond 99. Accessible name and tooltip line carry the count (single/plural wording), ported from the reference.

*Trade-off:* the suppression rule is special-cased to `info` rather than a general "any surface showing the count" check. Accepted — today only the Info panel shows the count; generalize if a second count-bearing panel appears.

### D4: Digit chord = Ctrl/Cmd+number, capture-phase, with hold-to-reveal order numbers

One window-level capture-phase keydown handler beside the existing B/J handler: a held modifier arms a 500ms timer that reveals order-number badges; a digit while armed activates the Nth visible panel and consumes the reveal; release/blur dismisses. The visible order comes from one helper (`visibleRightPanels(registry, persisted)`) shared by rail render, digit mapping, and the dialog — the spec's "rail and digits share one visibility filter" holds by construction.

*Alternative:* Alt+digit (the reference's unconfigured default territory). Rejected — Alt is ESC to every terminal application; a multiplexer must not eat it.

### D5: dnd-kit pinned to the reference's versions

`@dnd-kit/core@^6.3.1`, `@dnd-kit/sortable@^10.0.0`, `@dnd-kit/utilities@^3.2.2` (the versions the openchamber rail and dialog build against). Sensors: mouse with an 8px activation distance, touch with 200ms delay/6px tolerance — matching the reference so drag-vs-click behaves identically. The dialog's rows reuse the same sensors plus a keyboard sensor for accessibility.

### D6: Rail chrome in app-level SCSS on kit tokens; icons at 18px from the existing sprite

Geometry ports from the reference: 44px rail, 28px buttons, 18px glyphs, 8px gaps. Styles live in a `contextPanelRail.scss` beside `activitybar.scss`, consuming the kit's CSS custom properties (`--sidebar`, `--color-accent`, status tokens) the way the activity bar and panels already do; existing icon glyphs render at 18px via the `Icon` size seam — no new assets.

## Risks / Trade-offs

- [Ctrl/Cmd+digit swallows digit chords on non-macOS] → Same accepted bargain as Ctrl/Cmd+B and +J (documented in `add-right-panel` D4); capture-phase handling guarantees no bytes reach the PTY.
- [Hold-to-reveal timer fights the digit shortcut on slow presses] → A digit press while armed cancels the timer and consumes the reveal; the numbers only come back on the next press-and-hold — ported behavior, covered by DOM tests.
- [Badge count and the Info panel's count could drift] → Both read one store; drift is impossible by construction. Verify the store's refresh cadence stays acceptable for an always-mounted subscriber (the rail) in tasks.
- [Existing users' saved state lacks order/hidden fields] → Absent fields default to registration order and nothing hidden — one-time visual change to the rail's spacing only; no crash, no lost selection.

## Migration Plan

1. Add dnd-kit dependencies; extend `sidebarPersistence` with read/write + hygiene for `rightOrder`/`rightHidden` (unit tests first).
2. Build the rail item + rail component with tooltips and tonal styles; swap `DockShell`'s right side over; retire `ActivityBar`'s mirror mode.
3. Add the badge, then reorder + dialog, then digit switching — each behind the shared `visibleRightPanels` helper.
4. Playwright pass over the four spec requirements (persistence across reload included); manual acceptance against the delta scenarios.

Rollback: revert the component swap; persisted order/hidden fields are additive and ignored by the old code path.

## Open Questions

- Whether the left rail should eventually adopt the same tonal language (a `Dual sidebar rails` wording already permits it). Safe to defer: presentation of the left rail is untouched and unspecified beyond "activity bar".
- Tooltip delay (150ms ported from the reference) and hold-reveal delay (500ms) as user settings. Safe to defer; both are constants today, as in the reference.
