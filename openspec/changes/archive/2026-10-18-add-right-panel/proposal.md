# Proposal

## Why

All sidebar panels today share a single left slot next to the activity bar, so navigation (Sessions) competes with inspection (Files, Search, Git) for one strip of screen. Meanwhile per-session context — cwd, shell, branch, change counts, processes — is scattered across the status bar, the git panel, and not-yet-built process views. Inspired by tty7's side panel, a second, right-hand panel region gives us a session-scoped inspector beside the terminal dock: the pane you are typing in is explained in one column, and the existing Files/Search/Git panels land next to it where the inspection context lives.

## What Changes

- Add a `position` (`"left" | "right"`) field to sidebar panel registration; panels without a position default to `"left"`.
- Render two sidebar regions in the shell: the existing left activity bar + outlet, and a mirrored right activity bar + outlet. Each side toggles independently and shows at most one panel at a time.
- Persist active panel per side (replacing the single-slot persistence entry) and add a right-side toggle keybinding (Ctrl/Cmd+J); Ctrl/Cmd+B keeps toggling the left.
- Set the shell's default placement: `sessions` stays left; `info`, `files`, `search`, and `git` (Changes) register on the right.
- Add a new session-scoped **Info** panel as the first right-side tab: a Session section showing the active session's cwd, shell, git branch, and change counts, with rows that follow the active session and hover/click affordances (copy cwd, copy branch, open changes view).
- Lay out the Info panel as titled sections (Session first) so the Processes and Ports sections from the updated `add-process-port-panel` change can be contributed there next.
- Extend the session metadata flow with the session's shell (from the PTY spawn command) so the Info panel can display it; coordinated with the still-open `add-session-metadata` change to avoid a delta-on-delta conflict on the `session-metadata` capability.
- Narrow-viewport overlay mode hosts the active panel from either side using the existing hamburger flow.

Placement is static per registration in this change: users cannot drag panels between sides yet (future work).

## Capabilities

### New Capabilities

- `sidebar-placement`: the shell hosts sidebar panels on a left and a right rail, each with its own activity bar, panel outlet, toggle keybinding, and persisted active panel; panels declare their side at registration and the shell ships a default placement mapping (navigation left, inspection right).
- `session-info-panel`: a right-side Info panel that inspects the active terminal session — cwd, shell, branch, and change counts in a Session section, following the active session, with a section layout ready to host contributed sections such as Processes and Ports.

### Modified Capabilities

- `file-explorer`: the explorer and filename search panels register through the placement system and default to the right rail; the explorer is no longer required to sit alongside the sessions panel specifically.

## Impact

- **Frontend shell** (`packages/app/src/dock/`): `SidebarRegistry.ts` gains the position field; `DockShell.tsx` renders dual rails and outlets; `sidebarPersistence.ts` moves to per-side entries; a new keyboard binding is added; narrow-viewport overlay accepts panels from both sides.
- **Panel registrations** (`components/session/index.tsx`, `components/git/registerGitPanel.tsx`): existing panels receive default positions matching the new layout.
- **New component**: `components/info/InfoPanel.tsx` plus wiring to `ActiveSessionContext`, session metadata, and the git query layer for change counts.
- **Session metadata protocol**: an added `shell` value sourced from the PTY spawn command; small additive change to the message introduced by `add-session-metadata` (same authoring window, so it lands as a task there or here depending on which change finishes first — see design).
- **Coordination**: `add-process-port-panel` is updated by this effort — its UI moves from a standalone left panel into Processes/Ports sections of the Info panel; its session-scoped API design is unchanged.
- **Out of scope**: user-rearrangeable panels, right-panel width presets, pill-style tab strips (the mirrored icon activity bar is reused as-is).
