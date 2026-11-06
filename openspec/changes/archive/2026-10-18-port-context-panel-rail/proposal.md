# Proposal

## Why

The right rail still wears the mirrored VS Code-style activity bar it was born with: 32px strip, 24px icons, a border indicator for the active panel, native `title` tooltips, and a fixed registration order. It gives no glanceable signal (the git panel carries a live change count that is invisible until opened), no description of what a panel does, and no user control over which panels exist on the rail or in what order. The openchamber `ContextPanelRail` is the mature answer to exactly this surface: tonal geometry, rich tooltips, count badges, drag reorder, hide/show configuration, and hold-the-modifier digit switching.

This is stage 1 of the three-stage port of openchamber's `MainLayout` surface architecture (with `add-surface-zone-layout` and `replace-lumino-dock`): it delivers the rail UX on today's shell, before zones or any Lumino changes exist.

## What Changes

- Replace the right rail's mirrored `ActivityBar` with a dedicated context rail component ported from openchamber's `ContextPanelRail`: 44px rail, 28px rounded icon buttons with 18px glyphs, tonal active state (accent-tone fill, no border indicator) built on existing ui-kit tokens. The left activity bar is unchanged; the asymmetry is intentional (navigation bar vs inspection rail).
- Rich tooltips via the ui-kit Tooltip (150ms delay, opening toward the workspace): label plus a short description line; panel descriptors gain a description field.
- A numeric count badge on the git panel's rail icon (changed-files count from the existing git query layer, capped at `99+`, info-tone chip, accessible label and tooltip line). The badge is suppressed while another on-screen surface already shows the same count (the Info panel's Session section), following the "two live counts for one fact is one too many" rule.
- User-controlled rail composition: icons drag-reorder (adding `@dnd-kit/core` + `sortable` + `utilities`), and a configure button at the rail's foot opens a surfaces dialog — checkbox per panel plus drag-handle ordering plus "show all". Visibility persists as the *hidden set* so panels added later appear for everyone; hidden panels also leave the digit shortcuts. The active panel being hidden collapses the rail's selection to the next visible panel.
- Digit switching: Ctrl/Cmd+number jumps to the Nth visible rail panel, handled capture-phase like the existing Ctrl/Cmd+B and Ctrl/Cmd+J chords so nothing leaks into the PTY. Holding the modifier for 500ms reveals the order-number badges on the rail icons; the rail and the shortcut share one visibility filter.
- Per-side active panel persistence keeps its current shape and key; rail order and hidden set join it as new persisted fields.

Placement remains static per registration in this change: panels cannot move to the other rail or into zones yet (that arrives with `add-surface-zone-layout`).

## Capabilities

### New Capabilities

- `context-panel-rail`: the right rail as a configurable launcher for the shell's inspection panels — tonal presentation, descriptive tooltips, live count badges, user-controlled order and visibility, digit shortcuts, and the configure dialog that governs both.

### Modified Capabilities

- `sidebar-placement`: the right rail no longer renders a mirrored activity bar — it renders the context rail, whose icon set is the user-ordered visible subset of right-side panels. Requirement "Dual sidebar rails" changes as a result; the other requirements (persistence, keybindings, defaults, narrow-viewport overlay) are untouched.

## Impact

- **Frontend shell** (`packages/app/src/dock/`): new `ContextPanelRail` component + rail item + surfaces dialog; `DockShell.tsx` renders it for the right side only; `ActivityBar.tsx` remains the left bar (its `side="right"` mirror mode retires).
- **Registry and persistence** (`SidebarRegistry.ts`, `sidebarPersistence.ts`): panel descriptors gain `description`; new persisted order and hidden-set fields beside the existing per-side active panel entries.
- **Dependencies**: adds `@dnd-kit/core`, `@dnd-kit/sortable`, `@dnd-kit/utilities` (first use of dnd-kit in the app; it later carries zone tab strips too).
- **Git query layer** (`GitQueryStore`): read-only consumption for the badge count; the Info panel's Session section keeps rendering the same count when active.
- **Coordination**: this change's `sidebar-placement` delta builds on the same-named delta in the completed-but-unarchived `add-right-panel` change — archive or sync that change first so this delta is authored against main specs, not against another change's delta.
- **Out of scope**: left rail restyle, panels moving between rails or into zones, keep-alive panes, any Lumino changes.
