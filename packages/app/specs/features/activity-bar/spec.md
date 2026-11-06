# Activity Bar — Feature Spec

## Feature: Activity Bar sidebar with dockable panels

The sidebar SHALL transform from a single-purpose Session List into a VS Code-style **Activity Bar** that hosts multiple switchable **Sidebar Panels**. A narrow icon strip on the left edge allows the user to toggle between panels, and only one panel is visible at a time.

---

### Background

Currently the `DockShell` renders a fixed 260 px sidebar containing only `SessionListPanel`. There is no mechanism to add, switch, or collapse sidebar views. Users who need future panels (file tree, search, settings, etc.) have no way to access them.

VS Code's activity bar pattern is well understood: a thin vertical icon strip where each icon toggles a side panel; clicking the active icon collapses the panel; only one panel is visible at a time.

---

### Actors

| Actor | Description |
|-------|-------------|
| **User** | A person interacting with the ttyd web UI in a browser. |
| **System** | The ttyd frontend application (React + Lumino dock). |

---

### Business Terms

| Term | Definition |
|------|------------|
| **Activity Bar** | A narrow vertical strip (≤ 48 px) on the leftmost edge of the shell, containing one icon per registered Sidebar Panel. |
| **Sidebar Panel** | A named, icon-identified view that can be displayed in the sidebar region beside the activity bar (e.g. "Sessions"). |
| **Active Panel** | The Sidebar Panel currently visible in the sidebar region. At most one panel is active at any time. |
| **Panel Registry** | The runtime collection of registered Sidebar Panels, ordered by registration sequence. |
| **Sidebar Region** | The combined area of Activity Bar + active Sidebar Panel, to the left of the dock container. |
| **Hamburger Menu** | A single toggle button shown in place of the Activity Bar on narrow viewports (< 600 px). Tapping it slides the sidebar panel over the dock area. |

---

### Assumptions

1. The existing `SessionListPanel` is the first and mandatory Sidebar Panel.
2. Lumino `DockPanel` continues to manage the main dock area; the activity bar lives outside it.
3. The app runs in modern browsers that support CSS flexbox and `localStorage`.
4. Panel icons are provided via the canonical `lucide-react` icon library, re-exported through `src/components/icons.tsx` (no binary assets; see [ADR-002](../../adr/ADR-002-icon-library.md)).

---

### Non-Goals

- Drag-and-drop reordering of activity bar icons.
- User-customizable panel ordering or visibility preferences.
- Split sidebar (two panels visible simultaneously).
- Badge/counter overlays on activity bar icons.
- Backend or API changes.
- Panel contributed by third-party plugins at runtime.
- Per-panel configurable width (all panels share a global fixed width).
- Activity bar on the bottom or right side in the current release. The architecture SHALL NOT preclude a future **Secondary Sidebar** on the right side.

---

## Rules

### Rule 1: Activity Bar renders one icon per registered panel

```gherkin
Scenario: Activity bar shows all registered panels on load
  Given the Panel Registry contains panels "sessions" and "settings"
  When the Shell mounts
  Then the Activity Bar displays an icon for "sessions" and an icon for "settings"
  And the icons appear in registration order (top to bottom)

Scenario: Activity bar is absent when no panels are registered
  Given the Panel Registry is empty
  When the Shell mounts
  Then the Activity Bar is not rendered
  And the Sidebar Region is not rendered
```

---

### Rule 2: Clicking a panel icon activates that panel

```gherkin
Scenario: Activate a panel from collapsed state
  Given no Sidebar Panel is currently active (sidebar is collapsed)
  When the User clicks the "sessions" icon in the Activity Bar
  Then the "sessions" panel becomes visible in the Sidebar Region
  And the "sessions" icon is visually marked as active

Scenario: Switch from one panel to another
  Given the "sessions" panel is currently active
  When the User clicks the "settings" icon in the Activity Bar
  Then the "sessions" panel is hidden
  And the "settings" panel becomes visible in the Sidebar Region
  And the "settings" icon is visually marked as active
  And the "sessions" icon is no longer visually marked as active

Scenario: Click the active panel icon to collapse the sidebar
  Given the "sessions" panel is currently active
  When the User clicks the "sessions" icon in the Activity Bar
  Then the "sessions" panel is hidden
  And no Sidebar Panel is active (sidebar is collapsed)
  And only the Activity Bar icon strip remains visible
```

---

### Rule 3: Only one panel is visible at a time

```gherkin
Scenario: Activating a new panel deactivates the previous one
  Given the "sessions" panel is currently active
  When the User activates the "settings" panel
  Then exactly one panel ("settings") is visible
  And the "sessions" panel content is not rendered in the DOM
```

---

### Rule 4: Active panel persists across page reloads via localStorage

The System SHALL store the active panel ID (or `null` for collapsed) in `localStorage` under a dedicated key. The URL hash is NOT used for sidebar state.

```gherkin
Scenario: Reload restores the previously active panel
  Given the "sessions" panel is currently active
  When the User reloads the page
  Then the "sessions" panel is active after the page loads

Scenario: Reload preserves collapsed state
  Given no Sidebar Panel is currently active (sidebar is collapsed)
  When the User reloads the page
  Then no Sidebar Panel is active after the page loads

Scenario: Persisted panel no longer registered
  Given localStorage records "settings" as the last active panel
  And the Panel Registry does not contain "settings"
  When the Shell mounts
  Then no Sidebar Panel is active (sidebar is collapsed)

Scenario: localStorage cleared or unavailable
  Given localStorage is empty or blocked
  When the Shell mounts
  Then the "sessions" panel is active by default (falls back to Rule 9)
```

---

### Rule 5: Activity bar width is fixed and narrow

```gherkin
Scenario: Activity bar occupies minimal horizontal space
  Given the Shell is rendered
  Then the Activity Bar width is at most 48 px
  And the Sidebar Region total width equals activity-bar-width + panel-width
  And the dock container fills the remaining horizontal space
```

---

### Rule 6: Sidebar panel width is globally fixed

All panels share the same sidebar width. Per-panel width configuration is explicitly out of scope.

```gherkin
Scenario: All panels share the same sidebar width
  Given the "sessions" panel is active with width 240 px
  When the User switches to the "settings" panel
  Then the "settings" panel also has width 240 px

Scenario: Sidebar region width when collapsed
  Given no Sidebar Panel is active
  Then the Sidebar Region width equals the Activity Bar width only
```

---

### Rule 7: Keyboard accessibility

```gherkin
Scenario: Focus activity bar icons with Tab
  Given the Shell is rendered
  When the User presses Tab to focus the Activity Bar
  Then each panel icon is individually focusable in registration order

Scenario: Activate panel with Enter or Space
  Given a panel icon has keyboard focus
  When the User presses Enter or Space
  Then that panel is activated (or deactivated if already active)

Scenario: Navigate between icons with arrow keys
  Given an Activity Bar icon has keyboard focus
  When the User presses ArrowDown
  Then focus moves to the next icon (wrapping at the end)
  When the User presses ArrowUp
  Then focus moves to the previous icon (wrapping at the start)
```

---

### Rule 8: Panel registration API

```gherkin
Scenario: Register a panel at startup
  Given the application calls registerSidebarPanel with id "sessions", an icon, and a content component
  When the Shell mounts
  Then the "sessions" icon appears in the Activity Bar

Scenario: Register multiple panels
  Given the application registers "sessions" then "bookmarks" then "settings"
  When the Shell mounts
  Then the Activity Bar displays icons in order: sessions, bookmarks, settings

Scenario: Duplicate panel id is rejected
  Given a panel with id "sessions" is already registered
  When the application attempts to register another panel with id "sessions"
  Then the duplicate registration is ignored
  And a warning is logged to the console
```

---

### Rule 9: Sessions panel is the default first panel

```gherkin
Scenario: First load with no persisted state shows Sessions panel
  Given no active panel is persisted in localStorage
  And the Panel Registry contains "sessions"
  When the Shell mounts
  Then the "sessions" panel is active by default
```

---

## Edge Cases

### Edge Case 1: Very long panel label / tooltip

Activity bar icons show a `title` attribute tooltip on hover. If a panel label exceeds 30 characters, the tooltip SHALL display the full label but the icon itself remains unchanged (icon-only, no text).

### Edge Case 2: Window resize while panel is active

The sidebar panel width is fixed; only the dock container resizes. No special handling needed beyond the existing Lumino `dock.fit()` on window resize.

### Edge Case 3: Narrow viewport (< 600 px) — hamburger menu

On viewports narrower than 600 px the Activity Bar icon strip is hidden. A **Hamburger Menu** button (☰) appears in its place. Tapping the hamburger button slides the currently-selected sidebar panel over the dock area as an overlay. A backdrop dimmer dismisses the panel on tap.

---

## Rules (continued)

### Rule 10: Ctrl+B toggles the sidebar

The System SHALL bind `Ctrl+B` (and `Cmd+B` on macOS) as a global keyboard shortcut to toggle the sidebar. This works regardless of which element has focus.

```gherkin
Scenario: Ctrl+B opens the last active panel when sidebar is collapsed
  Given no Sidebar Panel is currently active (sidebar is collapsed)
  And the last active panel was "sessions"
  When the User presses Ctrl+B
  Then the "sessions" panel becomes visible in the Sidebar Region

Scenario: Ctrl+B collapses the sidebar when a panel is active
  Given the "sessions" panel is currently active
  When the User presses Ctrl+B
  Then the sidebar collapses (no panel visible)

Scenario: Ctrl+B does not interfere with terminal input
  Given the terminal has focus
  When the User presses Ctrl+B
  Then the sidebar toggles
  And no "B" character or control sequence is sent to the terminal
```

### Rule 11: Narrow viewport responsive layout

On viewports narrower than 600 px, the sidebar uses a hamburger/overlay pattern.

```gherkin
Scenario: Activity bar hidden on narrow viewport
  Given the viewport width is less than 600 px
  When the Shell mounts
  Then the Activity Bar icon strip is not rendered
  And a Hamburger Menu button is rendered in its place

Scenario: Hamburger button opens the default panel as overlay
  Given the viewport width is less than 600 px
  And no Sidebar Panel is currently active
  When the User taps the Hamburger Menu button
  Then the "sessions" panel slides over the dock area as an overlay
  And a backdrop dimmer covers the dock area

Scenario: Tapping backdrop dismisses the overlay panel
  Given the sidebar panel is displayed as an overlay
  When the User taps the backdrop dimmer
  Then the panel is dismissed (sidebar collapses)

Scenario: Selecting a session from overlay panel keeps it open
  Given the sidebar panel is displayed as an overlay
  When the User selects a session
  Then the terminal opens in the dock area beneath the overlay
  And the overlay panel remains visible until dismissed

Scenario: Resize above threshold restores normal layout
  Given the sidebar panel is displayed as an overlay on a narrow viewport
  When the viewport is resized to 600 px or wider
  Then the overlay is dismissed
  And the Activity Bar icon strip appears
  And the previously active panel (if any) is restored in the normal sidebar layout
```

---

## Resolved Questions

| # | Question | Decision |
|---|----------|----------|
| Q1 | Narrow viewport behaviour? | **Hamburger menu + overlay panel** on viewports < 600 px. Activity bar is hidden; a ☰ button opens the sidebar as an overlay with backdrop dismiss. |
| Q2 | Per-panel width or global fixed? | **Global fixed width** (240 px). Per-panel configuration is out of scope. |
| Q3 | URL hash or localStorage for persistence? | **localStorage**. The URL hash continues to store dock layout only. Sidebar active-panel state uses a dedicated localStorage key. |
| Q4 | Keyboard shortcut to toggle sidebar? | **Yes — `Ctrl+B`** (and `Cmd+B` on macOS). Toggles sidebar open/closed. Must not leak keystrokes to the terminal. |
| Q5 | Bottom/right position for secondary sidebar? | **Future "right" position** is planned. The current architecture SHALL NOT preclude a secondary sidebar on the right side, but it is out of scope for this release. |

---

## Scenarios Summary

| Rule | Scenarios |
|------|-----------|
| R1: Icon rendering | Shows all panels; absent when empty |
| R2: Click to activate | Activate from collapsed; switch panels; collapse by re-clicking |
| R3: Single panel visible | Deactivating previous on switch |
| R4: Persistence (localStorage) | Restore active; restore collapsed; stale id fallback; localStorage cleared |
| R5: Activity bar width | Fixed ≤ 48 px |
| R6: Panel width (global fixed) | Consistent across panels; collapsed = bar only |
| R7: Keyboard accessibility | Tab focus; Enter/Space activate; arrow navigation |
| R8: Registration API | Register single/multiple; reject duplicates |
| R9: Default panel | Sessions active on first load |
| R10: Ctrl+B toggle | Open from collapsed; collapse when active; no terminal leak |
| R11: Narrow viewport | Hamburger hidden; overlay open; backdrop dismiss; session select; resize restore |

---

## Test Implications

- **Unit tests**: Panel Registry (register, duplicate rejection, ordering), persistence helpers (save/restore active panel).
- **Component tests**: Activity Bar renders correct icons, click toggles active panel, keyboard interactions.
- **Integration tests**: Full shell mount with two panels, verify switching, collapsing, and reload persistence.
- **E2E (Playwright)**: Load session mode → verify activity bar visible → click icon → panel appears → click again → panel collapses. Also: Ctrl+B toggle, narrow-viewport hamburger overlay.
- Test location: `e2e/activity-bar.spec.ts` for E2E; colocated `*.test.tsx` files for unit/component tests.

---

## ADR / DBML / Glossary / Docs Impact

| Artifact | Action |
|----------|--------|
| **Glossary** | Add terms: Activity Bar, Sidebar Panel, Panel Registry, Sidebar Region. |
| **ADR** | New ADR: "ADR-001: Activity Bar pattern for sidebar navigation" — records decision to adopt VS Code activity-bar pattern over tab-bar or accordion alternatives. |
| **Architecture docs** | Update component diagram to show Activity Bar + Panel Registry as siblings to DockShell. |
| **DBML** | No impact (no database schema involved). |
| **README** | No impact (user-facing docs unchanged). |

---

## Files Expected to Change (informational, not prescriptive)

| Path | Nature |
|------|--------|
| `src/dock/DockShell.tsx` | Refactor: extract sidebar into ActivityBar + panel outlet |
| `src/dock/SidebarRegistry.ts` | New: panel registration API |
| `src/components/activitybar/ActivityBar.tsx` | New: icon strip component |
| `src/components/activitybar/activitybar.scss` | New: styles |
| `src/components/session/SessionListPanel.tsx` | Adapt: register as sidebar panel instead of hardcoded in DockShell |
| `src/style/index.scss` | Update: sidebar region layout rules + hamburger/overlay responsive styles |

---

*Spec version: 1.1 — 2026-06-21*
