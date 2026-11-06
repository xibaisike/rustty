# Glossary

Canonical business terms for the ttyd frontend.

| Term | Definition | See also |
|------|------------|----------|
| **Activity Bar** | A narrow vertical icon strip (≤ 48 px) on the leftmost edge of the shell that hosts one icon per registered Sidebar Panel. Inspired by VS Code's activity bar. | [Activity Bar spec](../features/activity-bar/spec.md) |
| **Sidebar Panel** | A named, icon-identified view displayed in the sidebar region beside the activity bar. Examples: Sessions, Bookmarks, Settings. Only one panel is visible at a time. | [Activity Bar spec](../features/activity-bar/spec.md) |
| **Panel Registry** | The runtime ordered collection of registered Sidebar Panels. Panels are added at application startup via `registerSidebarPanel()`. Duplicate IDs are rejected. | [Activity Bar spec](../features/activity-bar/spec.md) |
| **Sidebar Region** | The combined horizontal area of the Activity Bar + the currently active Sidebar Panel, positioned to the left of the dock container. When no panel is active, the region equals the activity bar width only. | [Activity Bar spec](../features/activity-bar/spec.md) |
| **Hamburger Menu** | A single toggle button (☰) shown in place of the Activity Bar on narrow viewports (< 600 px). Tapping it slides the active sidebar panel over the dock area as an overlay. | [Activity Bar spec](../features/activity-bar/spec.md), Rule 11 |
| **Backdrop Dimmer** | A semi-transparent overlay covering the dock area when a sidebar panel is displayed in overlay mode (narrow viewport). Tapping it dismisses the panel. | [Activity Bar spec](../features/activity-bar/spec.md), Rule 11 |
| **Secondary Sidebar** | A planned future sidebar position on the right side of the dock container. The current architecture SHALL NOT preclude it. Out of scope for the current release. | [ADR-001](../adr/ADR-001-activity-bar-sidebar.md), SD5 |
| **Active Panel** | The Sidebar Panel currently visible in the sidebar region. At most one panel is active at any time. The active panel state persists across page reloads. | [Activity Bar spec](../features/activity-bar/spec.md) |
| **Dock Panel** | The Lumino `DockPanel` widget that manages tabbed and split layouts for terminal sessions and other content widgets in the main content area. | `src/dock/DockShell.tsx` |
| **Session** | A named terminal instance managed by the ttyd backend. Sessions can be created, listed, attached to, and deleted via the REST API. Multiple browser tabs can share one session. | `specs/sessions/frontend.md` |
| **Solo Mode** | The default application mode (no `?mode=` param) that renders a single full-screen terminal with no sidebar or session UI. | `src/contants/env.ts` |
| **Session Mode** | The application mode (`?mode=session`) that renders the sidebar region and dock panel for multi-session management. | `src/contants/env.ts` |
| **Content Registry** | A map of content-type strings to React component factories used by `ReactWidget` to render dock panel content. | `src/dock/ContentRegistry.ts` |
| **ReactWidget** | A Lumino `Widget` subclass that hosts a React component tree via `createRoot`, bridging the Lumino widget system with React rendering. | `src/dock/ReactWidget.ts` |
| **Sidebar Toggle Shortcut** | The `Ctrl+B` (`Cmd+B` on macOS) keyboard shortcut that toggles the sidebar open/closed. Intercepted before reaching the terminal to prevent keystroke leakage. | [Activity Bar spec](../features/activity-bar/spec.md), Rule 10 |
| **Canonical Icon Library** | The `lucide-react` package, re-exported through `src/components/icons.tsx`. All UI icons SHALL be sourced from this module. Decorative illustrations are excluded. | [ADR-002](../adr/ADR-002-icon-library.md) |

---

*Last updated: 2026-06-21*
