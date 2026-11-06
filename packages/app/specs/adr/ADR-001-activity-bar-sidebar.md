# ADR-001: Activity Bar pattern for sidebar navigation

**Status**: Accepted
**Date**: 2026-06-21
**Deciders**: Frontend team

## Context

The ttyd frontend currently renders a fixed sidebar containing only a Session List panel. As the application grows, additional sidebar views (bookmarks, file browser, settings, search) are anticipated. A navigation pattern is needed to host multiple sidebar panels without consuming excessive horizontal space.

## Decision

Adopt the **VS Code Activity Bar** pattern:

- A narrow (≤ 48 px) vertical icon strip on the left edge of the shell.
- Each icon represents a registered Sidebar Panel.
- Clicking an icon reveals that panel beside the activity bar.
- Clicking the active icon collapses the panel.
- Only one panel is visible at a time.
- Active panel state persists across page reloads.

## Alternatives Considered

### 1. Tab bar above sidebar

A horizontal tab strip at the top of the sidebar (like browser tabs). Rejected because:
- Consumes vertical space in an already height-constrained terminal UI.
- Does not scale well as panels are added — tabs overflow horizontally.
- Less visually distinct than icon-based navigation.

### 2. Accordion / collapsible sections

A single sidebar with vertically stacked collapsible sections. Rejected because:
- Multiple sections open simultaneously would consume too much vertical space.
- Does not match user mental model from VS Code / IDE tooling.
- Harder to add panels without visual clutter.

### 3. Command palette only (no persistent sidebar)

Panels accessible only via keyboard shortcut / command palette. Rejected because:
- Sessions panel needs to be glanceable (connection state, running/paused badges).
- Terminal users expect persistent visual affordances, not hidden panels.

### 4. Bottom panel bar

Activity bar at the bottom of the screen. Rejected because:
- Terminal applications are height-sensitive; bottom bars compete with status bars.
- Does not match the dominant IDE convention (left-side activity bar).

## Subsidiary Decisions

### SD1: Global fixed sidebar panel width

**Decision**: All sidebar panels share the same fixed width (240 px). Per-panel width configuration is out of scope.

**Rationale**: Simplifies layout logic and avoids jarring width changes when switching panels. If a future panel genuinely needs a different width, the architecture can be extended without breaking existing panels.

### SD2: localStorage for active-panel persistence

**Decision**: The active panel ID (or `null` for collapsed) is stored in `localStorage` under a dedicated key. The URL hash continues to store dock layout only.

**Rationale**: localStorage survives clearing the URL hash (which happens when dock layout changes). Sidebar state is a user preference, not a shareable URL concern. Keeps the two persistence concerns independently evolvable.

### SD3: Ctrl+B keyboard shortcut to toggle sidebar

**Decision**: `Ctrl+B` (`Cmd+B` on macOS) toggles the sidebar open/closed, matching VS Code. The shortcut is intercepted before reaching the terminal.

**Rationale**: Familiar shortcut for IDE users. Must be intercepted at the `keydown` level to prevent leaking `B` or control sequences to the terminal PTY.

### SD4: Hamburger menu + overlay on narrow viewports (< 600 px)

**Decision**: On viewports narrower than 600 px, the activity bar icon strip is hidden. A hamburger (☰) button replaces it. Tapping the button slides the sidebar panel over the dock area as an overlay with a backdrop dimmer. Tapping the backdrop dismisses the panel.

**Rationale**: A 48 px activity bar + 240 px panel would consume over half the screen on a 360 px mobile viewport. The overlay pattern preserves the dock area for terminal use while keeping panel access one tap away.

### SD5: Architecture shall not preclude a future right-side secondary sidebar

**Decision**: The component architecture SHALL be designed so that a secondary sidebar on the right side can be added in the future without refactoring the primary activity bar.

**Rationale**: VS Code and JetBrains IDEs support a secondary side bar. While out of scope for this release, the layout and registry abstractions should not assume "sidebar is always on the left." Concretely, the Panel Registry and Sidebar Region should be position-agnostic, and the DockShell layout should use named slots rather than hardcoded `flex-direction` assumptions.

## Consequences

**Positive:**
- Familiar pattern for developers coming from VS Code / JetBrains.
- Scales to many panels without layout changes.
- Minimal horizontal space cost (48 px for the icon strip).
- Clear extension point: new panels only need to register with an icon and component.
- Ctrl+B provides fast keyboard-driven workflow.
- Responsive hamburger/overlay keeps the terminal usable on mobile.

**Negative:**
- Icon-only navigation requires tooltips for discoverability.
- Users unfamiliar with IDE patterns may need onboarding.
- Adds a registration layer (Panel Registry) that must be maintained.
- Ctrl+B interception adds complexity to the terminal key-event pipeline.

**Neutral:**
- The current `SessionListPanel` must be refactored from a hardcoded DockShell child into a registered sidebar panel.
- Position-agnostic architecture for future right-side sidebar adds minor abstraction overhead now.

## Related

- [Activity Bar feature spec](../features/activity-bar/spec.md)
- [Glossary](../glossary/GLOSSARY.md)

---

*ADR version: 1.1 — 2026-06-21*
