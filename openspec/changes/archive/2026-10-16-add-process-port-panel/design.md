# Design

## Context

The server creates a `Session` before a PTY exists and lazily spawns the PTY on the first WebSocket connection. The PTY spawn path already receives the child process identifier for logging, but the identifier is not retained in session state. The frontend uses a registry-driven activity bar, and existing session APIs are authenticated at the router boundary. The `add-right-panel` change introduces a right rail whose Info panel exposes an `InfoSectionRegistry` (`{id, title, content}`) for contributed sections; this change's UI registers there instead of shipping a standalone sidebar panel.

Process ownership must be derived from the PTY root rather than from arbitrary client-supplied PIDs. On Linux, `/proc` provides the process parent relationship, process metadata, file-descriptor socket inodes, and kernel socket tables needed to build a bounded snapshot.

## Goals / Non-Goals

**Goals:**

- Produce one authenticated snapshot containing all current sessions and their observable process descendants.
- Associate only sockets owned by those process trees with session listener records.
- Keep collection bounded to the session roots and make the UI resilient to normal process churn.
- Contribute the UI through the Info panel's section registry, scoped to the active session, rather than a standalone cross-session sidebar panel.

**Non-Goals:**

- Cross-platform process discovery abstraction in this change; unsupported platforms return an inspection-unavailable state.
- Continuous server-side streaming, process control, port forwarding, or service proxying.
- Discovery of host processes that are not descendants of a session PTY.

## Decisions

### Retain the PTY root PID in session state

Store the root PID alongside the existing PTY handle when the lazy spawn succeeds. The process endpoint reads a stable snapshot of session metadata under the session manager, then performs OS inspection without holding the session map lock while traversing `/proc`. If the PTY has not been created, the response uses an explicit not-started state.

Alternative considered: infer the active process from terminal output or shell prompts. This cannot identify descendants reliably and breaks for arbitrary commands, so it is rejected.

### Use a server-owned all-session endpoint

Expose one authenticated `GET /api/sessions/processes` endpoint rather than accepting a client-selected PID. The endpoint returns session groups, process records, listener records, and collection status. This keeps the authorization boundary aligned with the existing session API and prevents PID probing.

Alternative considered: one endpoint per PID or session. That would require the client to coordinate multiple requests and would make arbitrary PID validation easier to get wrong.

### Build process trees from parent relationships

For each root PID, read process entries and repeatedly include records whose parent PID is already in the session set. Deduplicate roots and mark a process as belonging to the first matching session if an unusual reparenting race makes roots overlap. A process that exits during collection is skipped or reported with missing optional fields rather than failing the whole response.

### Discover listeners from socket ownership

For each included PID, resolve `/proc/<pid>/fd` links of the form `socket:[inode]`, then match those inodes against `/proc/net/tcp`, `/proc/net/tcp6`, `/proc/net/udp`, and `/proc/net/udp6`. TCP entries are listeners only in the kernel LISTEN state. UDP has no TCP-style LISTEN state, so a UDP socket bound to a local port is treated as a listener. Decode hexadecimal addresses and ports into displayable local endpoints and deduplicate records shared by duplicated descriptors.

Alternative considered: inspect only the command line for common development-server ports. That misses arbitrary services and would be both incomplete and misleading.

### Render as contributed sections of the Info panel

Register a `processes` section and a `ports` section through the Info panel's `InfoSectionRegistry` (from `add-right-panel`). The sections fetch the all-session snapshot on mount and every three seconds while mounted, select the active session's group from the response, re-render when the active session changes, cancel or ignore stale responses on unmount, retain the last good snapshot after an error, and display a stale indicator inside their own section frame. The sections contain no mutation or navigation controls, and each owns its loading, empty, not-started, and unavailable states independently of the Info panel's Session section.

Alternative considered: a standalone `Processes` activity-bar panel grouping data by session (the original plan). Abandoned because the right-rail Info panel is the coherent session-inspector home; a cross-session, host-wide process view remains available through the planned `add-resource-monitor-panel`.

### Treat inspection failure as data, not a server crash

Per-session collection failures are represented in the response while the endpoint remains useful for other sessions. A completely unsupported inspection environment returns a structured unavailable response that the panel can render. Authentication failures continue to use the existing middleware response.

## Risks / Trade-offs

- [Risk] `/proc` contents can change while being read, causing incomplete trees or missing metadata. -> Mitigation: collect a best-effort snapshot, omit vanished optional records, and expose a stale/unavailable status rather than failing unrelated sessions.
- [Risk] Large descendant trees make polling expensive. -> Mitigation: traverse only descendants of known session roots, use one snapshot request, and keep the client interval at three seconds.
- [Risk] PID reuse could associate a new process with a stale root. -> Mitigation: verify the root and process start identity where available during collection and treat an exited root as unavailable.
- [Risk] UDP does not expose a TCP-style listening state. -> Mitigation: define UDP listeners as locally bound UDP sockets and label them by protocol so the UI does not imply TCP semantics.
- [Risk] Process and command metadata may contain sensitive host paths. -> Mitigation: include only session-owned records, keep the endpoint authenticated, and avoid host-wide process enumeration.

## Migration Plan

No data migration is required. Deploying the server adds the read-only endpoint and retaining the root PID is backward-compatible; clients that do not know the endpoint continue to work unchanged. Rolling back removes the endpoint and the contributed sections without affecting stored sessions or terminal state.

## Open Questions

None. The listener scope, refresh interval, read-only boundary, and unsupported-inspection behavior were resolved during exploration.