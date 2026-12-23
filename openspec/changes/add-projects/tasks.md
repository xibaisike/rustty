# Tasks

## 1. Server: project registry and permitted parent

- [x] 1.1 Add an optional `--projects-parent` option to `Config` that defaults to `/`, leaving `file_root` as the default project's root, and verify `cargo test` covers the default and an explicitly narrowed value.
- [x] 1.2 Add a `ProjectRegistry` holding `id -> Arc<Project>`, where a project carries its canonical root and its `FileService` and `GitService`, seeded with the default project, and verify a unit test shows the default project resolving for an unnamed lookup.
- [x] 1.3 Add the registration operation that accepts a project path only when it names an existing directory that, after canonicalization, lies at or under the permitted parent, pinning that canonical path as the project's root and refusing everything else with a structured error, and verify unit tests cover an accepted path, a path outside a narrowed parent, a missing directory and a symlink resolving outside the parent.
- [x] 1.4 Add the authenticated project listing operation, and verify it returns every registered project's identifier and path.
- [x] 1.5 Document `--projects-parent`, its `/` default and the default-project meaning of `--file-root` in the README flag table and the Chinese README, and verify both tables match the CLI help output.

## 2. Server: project-scoped workspace file API

- [x] 2.1 Replace the one-line `service(&state)` helper with a project-aware resolution that reads the named project, falls back to the default project when the request names none, and returns a structured error for an unknown project, and verify a unit test covers all three outcomes.
- [x] 2.2 Thread the project parameter through every workspace file handler — tree, navigation, root, name search, content search and replace, text read, write and delete, upload, mkdir, rename, download and watch — and verify each handler's route test resolves against the named project's root.
- [x] 2.3 Make the file root endpoint report the named project's canonical path, and verify it reports the default project's path when no project is named.
- [x] 2.4 Verify the watch path maps events back through each project's own root by testing a watch under a second project alongside the default one, and confirm the watch registry keeps one native watcher per canonical root.

## 3. Server: sessions, Git and LSP scope to a project

- [x] 3.1 Let session creation name a project and validate the requested working directory against that project's file service, recording the project on the session, and verify a request with a working directory outside the named project is refused and leaves no session behind.
- [x] 3.2 Resolve the Git service for a session by the project that owns its working directory, and verify a session under a non-default project reports that project's branch and commit.
- [x] 3.3 Resolve the LSP workspace root against the project that owns the opened file and clamp the root-marker walk to that project's root, and verify an opened file under a second project resolves there while a file outside every project is refused.
- [x] 3.4 Verify the LSP bridge's ready frame reports the owning project's root rather than the server-wide file root.

## 4. Frontend: projects model and persistence

- [x] 4.1 Add a projects persistence module storing the project list and the active project per device, in the style of `surfaceZonesPersistence.ts`, and verify a unit test round-trips the stored shape and ignores malformed storage.
- [x] 4.2 Add a projects model over a zustand vanilla store exposing the list, the active project and the actions that add, rename, remove and choose, and verify a unit test drives each action and observes the resulting state.
- [x] 4.3 Add client helpers for listing, registering and removing projects, and make every workspace file API helper take a required project id rather than defaulting it, and verify the compiler rejects a call site that omits it.
- [x] 4.4 Verify the client falls back to the default project when the server does not offer the project operations, so an older server still shows the workspace.

## 5. Frontend: the projects panel in the far-left session sidebar

> Superseded by section 8: projects no longer register a left-rail panel of their own, and the rail no longer switches between sessions and projects. Tasks 5.3, 5.4 and 5.5 are replaced by 8.2–8.4; the rest of the section records what shipped.

- [x] 5.1 Host a chosen left-rail panel in the shell's far-left column instead of the first registered one, and verify a shell test shows the left rail rendering the panel the model selects.
- [x] 5.2 Persist the left rail's active panel id in the shell's sidebar persistence, falling back to the first registered panel when the id is stale or absent, and verify a unit test round-trips the id and covers the stale and absent cases.
- [x] 5.3 Add the left rail's switcher — a tab strip in the sidebar's header row listing the registered left-rail panels — and verify a component test asserts that selecting one swaps the hosted content.
- [x] 5.4 Register the projects panel with `position: "left"` and verify it appears in the left rail beside the sessions panel.
- [x] 5.5 Build the panel to list each project with its alias and path and mark the active one, and verify a component test asserts the rendered rows.
- [x] 5.6 Add the add, rename and remove interactions, showing the server's reason when a registration is refused, and verify a component test covers an accepted addition, a refused addition and a removal.
- [x] 5.7 Make choosing a project set the active project, and verify a component test asserts the model and the panel's active marker follow the choice.
- [x] 5.8 Resolve the narrow-viewport overlay against the left rail's active panel, and verify a test asserts the overlay renders that panel's content.

## 6. Frontend: the active project drives the workspace

- [x] 6.1 Point every workspace file API call at the active project, and verify a test asserts the project parameter reaches the request for the tree, the text endpoints and the watch stream.
- [x] 6.2 Re-root the file explorer when the active project changes, discarding the previous tree and watch, and update the outside-cwd banner to name the active project, and verify a test asserts the tree resets and the banner text.
- [x] 6.3 Carry the active project into the extension host's bootstrap and the ports it creates, and re-initialize the host when the project changes, and verify a test asserts the workspace folder is the active project's root and that a change ends the host's sessions.
- [x] 6.4 Verify the file system's editor port confines documents to the active project's root, and that a document outside it is refused rather than rewritten.

## 7. Integration check

- [x] 7.1 Run the workspace file API, extension host and explorer flows against two registered projects in one session and verify the tree, the editor and the extension workspace all address the active project.

## 8. Frontend: one workspace panel for projects and sessions

- [x] 8.1 Report each session's owning project from `GET /api/sessions` — the project whose root contains the session's current working directory, the longest root when several contain it, the project it was created in when it has no working directory, none otherwise — and verify a route test covers all four outcomes.
- [x] 8.2 Register one left-rail panel `workspace` that lists project groups and their sessions, replacing the `sessions` and `projects` registrations, and verify the default-registration tests assert `getLeftRailPanels()` holds exactly that panel.
- [x] 8.3 Group the session rows under the project each session owns and list sessions that own no project in a trailing group, and verify a component test covers a grouped session, a trailing-group session and a project that owns no session.
- [x] 8.4 Move add, rename, remove and choose into the project group headers, showing the server's reason for a refused registration, and verify the panel tests cover an accepted add, a refused add, a rename, a removal and a removal that moves its sessions to the trailing group.
- [x] 8.5 Add a per-group new-session action that creates the session in that project with its working directory at the project's root, and verify a test asserts the request names the project and that the session appears under that group.
- [x] 8.6 Render session and project row actions through a row that shows them — the kit's `HoverActionRow` suppresses its actions slot today — and verify a component test asserts a session's delete action is reachable.
- [x] 8.7 Persist the collapsed state of project groups per device beside the project list, and verify a unit test round-trips it and ignores malformed storage.
- [x] 8.8 Update the shell tests that name the two panels — `leftRailPanels.test.tsx`, `defaultPanelRegistrations.test.ts`, `defaultPanelPlacement.test.tsx`, `WorkspaceRestore.test.tsx`, `DockShell.test.tsx` — for the single panel, and verify `pnpm --filter ttyd-app test` passes.

## 9. Frontend: the welcome overlay starts sessions in a project

- [x] 9.1 Create the welcome overlay's session through the project-scoped path — naming the active project by default, letting the user choose another registered project, with the working directory at that project's root — and verify a component test asserts the request names the project for the default and for a chosen project, and that choosing one leaves the active project unchanged.
- [x] 9.2 Replace the overlay's decorative terminal illustration and aura with the quiet layout — title, project choice, optional session name, one action — and verify a component test asserts no decorative art renders and that the offline pane still renders when the server is unavailable.
- [x] 9.3 Cover the `terminal-workspace` welcome-overlay scenarios in the app's welcome tests and verify `pnpm --filter ttyd-app test -- welcome` passes.

## Workflow follow-up

- Archive `align-file-explorer-with-session-cwd` before this change; this change's `file-explorer` delta supersedes its version of the same two requirements.
- Archive `add-app-extension-host` before this change; it creates the `extension-host` capability this change modifies.
- Re-check this change's `file-explorer` and `extension-host` deltas against the archived specs after both prerequisites land.
- Archive the change after the project's review requirements are satisfied.
