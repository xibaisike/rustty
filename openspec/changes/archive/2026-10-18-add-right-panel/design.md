# Design

## Context

The shell (`packages/app/src/dock/DockShell.tsx`) owns exactly one sidebar slot, hardcoded left: a single `activePanelId` state, one `ActivityBar`, one outlet, one `localStorage` entry (`sidebarPersistence`). Panels register through `SidebarRegistry.registerSidebarPanel({id, icon, label, content})` and are plain React components — they neither know nor care which container mounts them. The Lumino dock sits to the right of the sidebar and is persisted separately (URL hash).

Data the Info panel needs is already in motion: `add-session-metadata` pushes `{cwd, git_branch, git_commit}` per session over the terminal WebSocket and lands in `ActiveSessionContext`; the git HTTP routes are session-scoped (`validate_request(session_id, cwd)`); `GitQueryStore` backs the existing GitPanel changes view.

See proposal.md – Why for motivation, and `specs/` for the behavior contract.

## Goals / Non-Goals

**Goals**
- Two sidebar rails with independent state around the existing dock; panels declare their side once, at registration.
- An Info panel that composes existing data sources; no new backend services except the `shell` metadata value.
- Composition seams (sections) so `add-process-port-panel` contributes Processes/Ports without the Info feature importing process internals.

**Non-goals**
- User-rearrangeable panels (drag between sides), rail width presets or drag-resize, pill-style tab strips. Static per-registration placement only.
- Moving the sidebar UI into the Lumino dock.
- The Processes/Ports sections themselves (owned by the updated `add-process-port-panel` change); this design only provides their host.

## Decisions

### D1: Placement lives in the existing registry as an optional field — not a second registry

`SidebarPanelDef` gains `position?: "left" | "right"`; omitted means `"left"`. One registry keeps the duplicate-id guard and global ordering in one place, and every existing call site compiles unchanged.

*Alternative:* a separate `RightPanelRegistry`. Rejected — two registries drift (id collisions across sides, divergent APIs), and "which panels exist" is one question with one answer today.

### D2: Mirrored `ActivityBar` + per-side state in `DockShell` — sidebar stays outside the dock

`ActivityBar` is already a pure controlled component (`{panels, activePanelId, onTogglePanel}`); render it twice, each fed the panels for its side. `DockShell` replaces `activePanelId` with `{left: string|null, right: string|null}` plus per-side `lastActive` refs. The narrow-viewport overlay records which side it is presenting. The Lumino dock is untouched and keeps fitting between the two outlets via the existing `ResizeObserver` → `dock.fit()` path.

*Alternative:* make the right panel a Lumino `DockPanel` area. Rejected — it would let panel widgets mix with terminal widgets in one layout, entangle URL-hash layout persistence with sidebar state, and buy nothing (we don't want terminals drop-targeted into the rail).

### D3: Per-side persistence with a read-time migration

`sidebarPersistence` moves from one stored id to `{left, right}`. On read, a legacy bare string migrates to `{left: value, right: null}`. Validation becomes side-aware: a saved id that isn't registered **on that side** is discarded (fall back to the side's first panel). Consequence, intended: users with an existing layout see the new default arrangement on first load after upgrade — their saved "files-on-left" won't pin files left.

### D4: Ctrl/Cmd+J toggles the right rail, reusing the existing keydown path

Same window-level handler and modifier policy as Ctrl/Cmd+B (`e.ctrlKey || e.metaKey`), plus `preventDefault`. On macOS this matches tty7's ⌘J exactly.

*Trade-off (accepted):* on Linux/Windows, Ctrl+J is line-feed (^J) to a terminal — taken as a global shortcut it no longer reaches the shell. This is the same bargain the app already made with ^B (tmux's prefix). If it stings, configurable keybindings are a separate change; the specs pin behavior, not modifiers... see Open Questions.

### D5: Info panel composes existing data; `shell` extends the session-metadata message

- **cwd, branch**: consumed from session metadata via `ActiveSessionContext` (dependency: `add-session-metadata` lands first — it is 12/14).
- **shell**: added to the `SessionMetadata` payload, seeded server-side from the PTY spawn command (`pty.rs` already knows it; same seeding path as the spawn cwd). Additive field on the struct/message introduced by the still-open `add-session-metadata` change — *deliberately not* a `session-metadata` spec delta here, to avoid delta-on-delta between two in-flight changes. If `add-session-metadata` is still open when this is implemented, the task lands as one more task there; if it has archived, this change carries the backend task directly. The Info spec only requires the row "when metadata reports a shell", so neither order blocks the frontend.
- **change counts**: the Info panel subscribes to the same `GitQueryStore` the GitPanel uses, keyed for the active session's repository. Counts stay in sync with the changes view *by construction* (spec: "Session change counts") rather than by a second, drifting query. Early verification: confirm `GitQueryStore`'s key supports session/repo-scoped subscription outside the GitPanel; if it is GitPanel-instance-scoped, lift the store's keying — do not fork a parallel query.
- **counts row click**: resolves to "open the git changes view for this repo" = activate the right rail's git panel (present by default; if the git panel is absent from the rail, no-op). Copy rows use `navigator.clipboard`, consistent with existing UI.

### D6: Contributed sections via a tiny `InfoSectionRegistry`

The Info panel is `SessionSection` first, then any registered contributed sections (`{id, title, content}`), each rendering its own loading/empty/error states inside a titled section frame. `add-process-port-panel`'s updated UI registers `processes` and `ports` there. Mirrors the `SidebarRegistry` pattern already in the codebase; keeps the info feature free of process-feature imports, and keeps section failures visually local (spec: "Sectioned panel layout").

*Alternative:* static imports of the process components into InfoPanel. Rejected — couples the two changes at build time and makes the process sections impossible to omit when the API is disabled.

### D7: `add-process-port-panel` UI re-scoped into the Info panel

Its API design (session-scoped `/processes` tree + ports, 3s polling, read-only) is unchanged and is what the Processes/Ports sections consume. Its frontend tasks are rewritten: no standalone activity-bar panel, no per-session grouping view; instead two Info sections bound to the *active* session, plus registration into the right rail defaults via this change. Its proposal/design/tasks/specs are updated in place as part of this effort.

*Trade-off:* the "all sessions at a glance" process overview disappears before it ever shipped. Acceptable — the right-rail inspector is the coherent home, and a host-wide view remains available via the planned `add-resource-monitor-panel` (left rail by default, registered through the same placement system when it lands).

## Risks / Trade-offs

- [Ctrl+J swallows shell line-feed on non-macOS platforms] → Same accepted trade-off as the existing Ctrl+B binding; document in the keyboard shortcut reference when it exists; revisit with configurable keybindings.
- [`GitQueryStore` may be keyed per GitPanel instance, not per session/repo] → Verify first in tasks; lift keying if needed so Info and GitPanel share one source of truth. Forking a parallel query would silently violate the "counts in sync" spec.
- [Delta-on-delta with in-flight `add-session-metadata` if `shell` were spec'd there too] → `shell` appears in specs only as "shown when reported"; backend field is additive; landing order documented in tasks.
- [Existing users' persisted panel ids point at panels that moved sides] → Side-aware validation discards stale ids and falls back to that side's first panel; one-time layout surprise, no crash, no data issue.
- [Three rails' worth of chrome on small windows] → Rails collapse independently; below 600px the existing overlay mode takes over (now for both sides).

## Migration Plan

1. Land prerequisites: `add-session-metadata` (12/14) and `align-file-explorer-with-session-cwd` (11/14).
2. Ship registry + shell changes with per-side persistence migration (D3). Existing single-id state migrates on first read; invalid/foreign-side ids fall back to defaults.
3. Re-register defaults (left: sessions; right: info/files/search/git) and add the Info panel with the Session section only.
4. `add-process-port-panel` implements against `InfoSectionRegistry`; Processes/Ports sections appear without another Info change.

Rollback: all frontend state lives in `localStorage`; reverting the change re-reads the legacy single-id value after one more migration cycle — no persistent damage either direction.

## Open Questions

- Whether rails should be drag-resizable and whether the right rail wants a default width distinct from the left's. Safe to defer: current fixed width applies to both; specs are silent on width.
- Whether Ctrl+J belongs in a (future) configurable keybinding map rather than hardcoded beside Ctrl+B. Deferrable for the same reason as the width question.
