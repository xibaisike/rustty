## Context

See [proposal.md](./proposal.md) for motivation and scope. The current file explorer uses an empty workspace-relative path for its tree and watch requests. Terminal cwd is decoded by each terminal widget's status-bar addon, while session selection is local state in the session sidebar; these values are not shared. The file service intentionally enforces a fixed server-side `file_root`, so an absolute terminal cwd cannot be sent directly to tree or watch endpoints.

## Goals / Non-Goals

**Goals:**

- Provide one shared active-session state containing the active session id/name and per-session cwd values.
- Resolve an active absolute cwd to a safe workspace-relative explorer root without exposing or authorizing arbitrary host paths.
- Reset the explorer tree and watch stream deterministically when the active session or resolved root changes.
- Give users an explicit explanation when the active cwd cannot be mapped inside `file_root`.

**Non-Goals:**

- Changing the file service authorization boundary or allowing absolute paths in file APIs.
- Making the explorer follow a cwd reported by an inactive session.
- Persisting cwd values across browser reloads or server restarts.
- Adding a second filesystem root per session.

## Decisions

### 1. Use one shared active-session model as the source of truth

Add `dock/models/ActiveSessionModel` — a plain class over a zustand vanilla store — and expose it through `dock/controller/ActiveSessionController`: `useActiveSession` (optionally with a selector) for React consumers, and `activeSessionApi` for the non-hook call sites. The model tracks:

- active session id;
- latest cwd keyed by session id;
- latest server-pushed session metadata keyed by session id (the Info and Git panels read branch/commit from it).

Session selection writes the active id. Each terminal pane receives its session id from its instance id and publishes the server-pushed metadata frame into the model; a frame's `cwd` lands in the cwd map. Cwd updates are keyed by session id, preventing inactive terminals from moving the explorer.

Tab activation is the same edit. Clicking a terminal tab — in the center strip or a zone's strip — never passes through a session action, so `dock/activeSessionSync` derives the active session from the zone store (the terminal tab with the newest `lastActive`, which every activation path stamps) and publishes it into the model once at shell boot. Non-terminal tabs (editor, diff, notebook) never become the active session, and the publish is a no-op when the identity did not change. Publishing from each activation control is rejected: activation converges in `SurfaceZonesModel.activateInstance`, but the controls reach it by different doors (tab click, rail reopen, workspace restore, host move), and one derivation over the store cannot be missed by a future one. A host pick — center active tab versus a zone's — is avoided too: the newest terminal stamp is the tab the user just chose, whichever host shows it.

A React provider/context is rejected: the session actions (`openTerminalSession`, `openVimFile`) activate a session from module code that runs outside any component, so a context would have to be threaded through every call site or shadowed by a non-reactive fallback. The module-level model also outlives panel unmounts by construction, which the active-session facts require, and tests can instantiate `ActiveSessionModel` directly. Passing callbacks through every pane factory is rejected for the same reason: sidebar panels and portalled panes would each need their own plumbing instead of one subscription.

### 2. Resolve cwd on the server without exposing file_root

Add an authenticated file-service metadata operation that accepts the absolute cwd only as navigation metadata and returns whether it is inside the fixed `file_root` plus its workspace-relative path when it is. The operation must use the same canonical/root-confined checks as file operations and must never grant access based on the submitted path. The frontend uses the returned relative path for tree/search/watch requests.

This avoids putting the server's absolute `file_root` into frontend configuration and avoids comparing platform-specific absolute paths in browser code. Sending the absolute cwd directly to existing tree/watch endpoints is rejected because those endpoints intentionally accept workspace-relative paths only. Returning the absolute root to the browser is also rejected because it unnecessarily discloses server filesystem layout.

The resolver should treat equal-to-root as the empty relative path, normalize separator and platform-prefix handling consistently with the existing file-service validation, and return an outside result rather than a permissive fallback for invalid or unrelated paths.

### 3. Treat root changes as a tree session switch

The explorer derives one navigation key from the resolved state. When that key changes, it creates a fresh tree store (or explicitly resets the existing store), expands and loads the new root, and closes the prior watch stream before opening a watch for the new relative path. Requests for an outside cwd are never issued. Manual tree navigation remains relative to the selected root and does not alter the active session's cwd.

The outside state renders the exact banner `Current cwd is outside file_root`. No banner is shown when there is no active session cwd; that state simply uses the configured workspace root.

Keeping the prior tree visible while resolving a new cwd is rejected because it can display stale context from another session. Sharing one store across roots is rejected because cached relative paths would become ambiguous after a root switch.

### 4. Preserve session lifecycle semantics

The session list publishes activation before opening/focusing the terminal widget, allowing the explorer to react immediately to the selected session's cached cwd. Activating another session's terminal tab publishes that session the same way, so no control can leave a panel on the previously activated session's cwd. Terminal cwd updates arriving after activation update the current root. Deleting the active session clears the active id and returns the explorer to the configured workspace root — or to whichever terminal is still on screen when the deleted session's tab was not the last one; a deleted identity is never retained. Cwd values for inactive sessions remain cached for the current page lifetime so switching back does not require a new cwd event.

## Risks / Trade-offs

- **[Resolver request latency]** → The explorer may briefly show a loading state after activation or cwd change; keep the last resolved state out of the tree and show a neutral transition rather than issuing unsafe requests.
- **[OSC 7 path differences across platforms]** → Normalize only on the server and treat failed resolution as outside; add Linux, macOS, and Windows-style path tests where supported.
- **[Restored terminal widgets]** → Register the shared model before pane restoration and derive session identity from the restored pane's instance id so restored terminals publish cwd updates.
- **[Shared-store lifecycle coupling]** → Expose a narrow hook API with selector subscriptions and keep the model React-free; reset the singleton through the controller's test seam so tests stay isolated.

## Migration Plan

1. Add the resolver contract and shared context behind the existing file-explorer UI.
2. Update session activation and terminal widgets to publish into the shared model.
3. Switch explorer tree/watch initialization to the resolved navigation key and add banner/error states.
4. Run focused unit, component, and end-to-end tests; no data migration or server rollout sequencing is required.
5. Rollback by reverting the frontend model/controller and resolver integration; the existing fixed-root file endpoints remain compatible.
