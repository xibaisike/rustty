# Proposal

## Why

The center of the shell is a Lumino `DockPanel` — a second UI framework with its own DOM, chrome, and per-widget React roots. It costs more than it looks: the kit's design language never matched Lumino's tab bars, `ReactWidget`'s separate roots cut every docked component off from React context (active-session updates reach them only through a fallback path that does not re-render), and the hash-based layout persistence never actually worked (Lumino's saved layout holds live `Widget` references; serialization throws and the error is swallowed). Meanwhile stages 1–2 deliver openchamber's zone system, which can host terminals themselves.

This is stage 3 of the `MainLayout` port: terminals move out of Lumino into the center and the zones, and Lumino is removed. The accepted trade-off: the zone model caps simultaneous views at four — the center plus three zones — instead of Lumino's arbitrary split grids.

## What Changes

- **BREAKING**: the Lumino `DockPanel` is removed, and with it free-form terminal split grids. At most four terminals are visible at once: the center terminal plus one per zone.
- The center becomes the active terminal's host, with a sortable terminal tab strip above it (dnd-kit, ported from openchamber's `SessionTabsStrip`: reorder, close, per-session icons, a "+" new-terminal action). Switching center tabs does not remount terminals — see keep-alive below.
- Terminals become surfaces: a terminal can move to the left, right, or bottom zone like any other surface, and moves its DOM rather than remounting via ported `MovablePane` + `ContextSurfacePanes` + `zoneHosts` — one detached keep-alive element per surface, portalled into zone bodies, preserving xterm scrollback, canvas, and focus across tab and zone switches (`moveBefore` where the webview provides it).
- `file-editor` becomes the multi-instance **Editor surface** (open files as tabs, disambiguating folder labels), and `git-diff` becomes the **Diff surface**; both live in zones, opened by the search panel, the explorer, and the git panel through the surface registry instead of Lumino widgets.
- The welcome page becomes an on-demand center overlay (openchamber's full-page-view pattern), shown until the first terminal exists.
- `ReactWidget`, `ContentRegistry`, and the hash layout persistence are deleted; the app renders one React tree and `ActiveSessionProvider` covers terminals and panels alike, removing the cross-root context seam.
- Workspace persistence becomes real: center tab set, terminal surface placements, and surface/zone state persist through the stage-2 store; on reload the workspace restores its terminals and arrangement (the inert hash never did).
- xterm fit moves to per-pane-body `ResizeObserver` with fit-on-settle (the openchamber `layoutAnimation` pattern), replacing `ReactWidget.onResize`'s window-resize dispatch.

## Capabilities

### New Capabilities

- `terminal-workspace`: the workspace hosts terminals as first-class surfaces — one active in the center with a tab strip, others as keep-alive zone surfaces that never remount on switch or move, a welcome overlay before the first terminal, and persisted workspace state that restores the arrangement on reload.

### Modified Capabilities

- `surface-zones`: zones gain keep-alive panes and multi-instance surfaces (editor file tabs, terminal tabs); zone tab strips list instances of the active multi-instance surface.
- `context-panel-rail`: the surface registry gains the editor, diff, and terminal surfaces with content-driven availability (hidden on the rail until a file/diff/split exists, visible once one does).
- `file-explorer`: search-match activation and the explorer's open-file flow target the editor surface instead of the Lumino dock widget.

Stage 2's rewording of `sidebar-placement` and `session-info-panel` deliberately uses "work area" phrasing that stays true after this change, so neither capability changes again here.

## Impact

- **Removed** (`packages/app/src/dock/`): `ReactWidget.ts`, `ContentRegistry.ts`, `register.tsx` content factories, `layoutPersistence.ts`, and the `@lumino/widgets` + `@lumino/messaging` dependencies.
- **Reworked**: `DockShell.tsx` renders the center host + tab strip + zone panes; `SessionTerminal` hosting moves into the center host and the terminal surface pane; `FileSearchPanel` and git views open editor/diff surfaces; welcome overlay replaces the welcome widget.
- **New ports**: `MovablePane`, `ContextSurfacePanes`, `zoneHosts`, `SessionTabsStrip` analog, per-pane fit-on-settled resize.
- **Coordination**: author after `add-surface-zone-layout` is archived/synced; this change modifies capabilities that change introduces.
- **Out of scope**: per-session workspace state, more than three zones, openchamber surfaces with no ttyx analog (browser, notes, walkthrough, PR, chat splits, guest/plugin panes, context-usage ring), the sessions sidebar restyle.
