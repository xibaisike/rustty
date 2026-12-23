# Proposal

## Why

ttyx binds every workspace capability to a single configured root: `--file-root` bounds the file API, the explorer shows that one tree, and the VS Code extension host initializes its workspace folder from that same path. A user who works across several codebases cannot reach more than one of them at a time, and the extension host — which extensions resolve their files against — is welded to whichever root was configured at launch.

## What Changes

- The shell's far-left sidebar gains **one workspace panel that lists projects and sessions together**: each project is a group header carrying its alias and path, the sessions it owns are listed beneath it, and a session that owns no project falls into a trailing group. The panel lets the user add, rename, remove and choose the active project, and start a session inside a project. Projects do not register a panel of their own.
- The **welcome overlay** in the workspace center starts its session in a project — the active one by default, another registered project on request — and drops its decorative terminal illustration for the quiet layout the sidebar panel uses.
- Each project's path is its **own file root**: every workspace file operation resolves against the active project's root instead of one server-wide root.
- The **VS Code extension host** initializes its workspace folder from the active project's path and re-initializes when the active project changes.
- The **file explorer**, filename search and editor surfaces follow the active project; a session's Git enrichment resolves against the project that owns its working directory.
- The server gains an optional **permitted parent**: a project path registered by a client is accepted only when it resolves inside that area. The flag defaults to `/`, so the administrator can narrow it but is not required to.
- The configured `--file-root` keeps its meaning as the **default project**; a new optional `--projects-parent` names the area in which further projects may be added and defaults to `/`.

## Capabilities

### New Capabilities

- `projects`: the project registry, the permitted-parent trust boundary, the workspace panel's project groups, the active project selection, and the per-device persistence of the user's project list.

### Modified Capabilities

- `workspace-file-api`: file operations become project-scoped — a request names a project and resolves against that project's root; the root endpoint reports the named project's canonical path.
- `file-explorer`: the explorer follows the active project, and the condition that states a working directory as outside the workspace is stated against the active project.
- `extension-host`: the workspace folder comes from the active project rather than the configured file root, and the host re-initializes when the active project changes.
- `sidebar-placement`: the left rail's default registration becomes the single workspace panel; the rail keeps showing one panel at a time and keeps its persisted active panel for panels parked from zones.
- `terminal-workspace`: the welcome overlay starts a session in a project instead of creating a session that owns none.

## Impact

- Rust server: `Config` gains a permitted parent; `FileService` and `GitService` become per-project instances behind a registry; the workspace file handlers resolve a project per request; session creation, the Git metadata enricher and the LSP root walk scope to the project's root; the session list reports each session's owning project.
- Frontend: a projects model and persistence module, one workspace panel in the far-left sidebar that groups sessions under their projects, the welcome overlay's project-scoped session start, a project selector on every workspace file API call, and extension-host re-initialization on a project switch.
- HTTP API: new project registration and listing endpoints; workspace file endpoints gain a project parameter; the file root endpoint reports a named project's root; the session list reports a project per session.
- Specs: `projects` is new; `workspace-file-api`, `file-explorer`, `extension-host`, `sidebar-placement` and `terminal-workspace` change.
- Supersedes: this change's `file-explorer` delta supersedes the one in `align-file-explorer-with-session-cwd`, which must be archived first.
- Depends on: this change's `extension-host` delta modifies a capability that `add-app-extension-host` creates, which must be archived first.
