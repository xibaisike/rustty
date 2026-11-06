# Tasks

Prerequisites (other changes, do not duplicate): land `add-session-metadata` and `align-file-explorer-with-session-cwd` first — the Info panel consumes `ActiveSessionContext` and server-pushed `SessionMetadata`.

## 1. Sidebar placement foundation

- [x] 1.1 Add optional `position?: "left" | "right"` to `SidebarPanelDef` in `SidebarRegistry.ts`; verify existing registrations compile unchanged and a unit test shows panels filter correctly by side (omitted => `"left"`).
- [x] 1.2 Rework `sidebarPersistence` to per-side `{left, right}` entries with read-time migration of the legacy single-id value; verify unit tests cover legacy-string migration, unknown id fallback, and side-foreign id rejection.
- [x] 1.3 Replace single `activePanelId` state in `DockShell.tsx` with per-side state plus per-side last-active refs, and render two `ActivityBar` instances and two outlets around the dock; verify in the running app that both outlets can be open simultaneously and that rail toggles still trigger the ResizeObserver/`dock.fit()` path.

## 2. Keybindings and narrow mode

- [x] 2.1 Extend the existing window keydown handler so Ctrl/Cmd+J toggles the right rail and restores its last active panel, with the same modifier policy and preventDefault as Ctrl/Cmd+B; verify a DOM-level test that J changes only right-side state and a manual browser check with a focused terminal.
- [x] 2.2 Make the narrow-viewport overlay host the active panel of either side, recording which side it presents; verify with a <600px viewport that the overlay shows the right rail's active panel and that widening dismisses it with per-side state restored.

## 3. Default placement

- [x] 3.1 Register default positions: `sessions` left in `components/session/index.tsx`; `files` and `search` right in the same file; `git` right in `registerGitPanel.tsx`; verify a registry-level test asserting each panel's default side matches the `sidebar-placement` spec's default-placement scenario.
- [x] 3.2 Register the new `info` panel first among right-side panels (implemented in group 4) so it is the right rail's fallback; verify a test that a fresh profile resolves the right rail's active panel to `info`.

## 4. Info panel

- [x] 4.1 Verify `GitQueryStore` keying supports a session/repo-scoped subscription outside the GitPanel, lifting the store's keying if it is panel-instance-scoped; verify GitPanel and a second subscriber observe identical change-count data from one store (no parallel query).
- [x] 4.2 Create `components/info/InfoPanel.tsx` with active-session tracking via `ActiveSessionContext` and an explicit no-active-session placeholder; verify a component test that switching the active session re-renders from the new session and that editor-only focus shows the placeholder.
- [x] 4.3 Implement the Session section rows — cwd, shell (only when session metadata reports one), branch, change counts — with explicit unknown / not-a-repository states; verify component tests for full data, outside-repository cwd, missing shell, and unknown cwd.
- [x] 4.4 Add row interactions: copy affordances on cwd and branch (`navigator.clipboard`), and counts-row activation that switches the right rail to the git panel for the session's repository (no-op if git is not registered right); verify component tests and a manual click-through.
- [x] 4.5 Add an `InfoSectionRegistry` (`{id, title, content}`) and render the panel as titled stacked sections, Session first, contributed sections after, each owning its own loading/empty/error frame; verify registry unit tests (order preserved, duplicate id rejected) and a render test with a mock contributed section failing independently of the Session section.

## 5. Shell metadata value (backend)

- [x] 5.1 Add a `shell` value to the session metadata payload, seeded server-side from the PTY spawn command (per design D5: if `add-session-metadata` is still open when this is implemented, add this task there instead of touching its capability delta here); verify a server test that the attach-time metadata frame carries the spawned shell, and update the frontend protocol handling/tests so the Info shell row renders from it.

## 6. Integration

- [x] 6.1 Playwright pass over both rails: independent toggles, per-side persistence across reload, Ctrl/Cmd+B vs Ctrl/Cmd+J, narrow-mode overlay; verify `playwright.config.ts` suite goes green.
- [x] 6.2 Manual acceptance against the `session-info-panel` spec scenarios with two sessions (one in a dirty repo, one outside any repo); verify every spec scenario maps to an observed behavior and note any gaps back into the change.

## Workflow follow-up

- `add-process-port-panel` implements its Processes/Ports UI against the `InfoSectionRegistry` from task 4.5; its artifacts were re-scoped alongside this change's planning.
- Archive this change after implementation and review; then sync/archive `add-process-port-panel` (its UI scope depends on artifacts shipped here).
