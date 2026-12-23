# Design

## Context

Motivation and scope: see `proposal.md` — Why / What Changes. Requirement-level behavior lives in the five spec deltas (`dock-status-bar`, `lsp-session-status`, `lsp-runtime`, `ui-kit`, `app-design-system`); this document records the technical decisions behind them.

Current state that shapes the approach:

- **A session is a socket.** `/ws/lsp` spawns one child per socket and kills it when the socket closes (`src/lsp/ws.rs`); the `vscode` entry is the same wire protocol over a loopback relay (`src/lsp/relay.rs`). The server has no session registry, and the app's session map is private (`packages/app/src/lsp/sessionManager.ts`).
- **The app already owns session identity.** The `ready` frame reports the resolved root and file root, so the browser keys sessions by `(presetId, root)` and joins by containment. Handles carry `presetId`, `path`, and `lspLanguageId`; the session carries `initializationOptions`; `rebind` already moves handles between sessions.
- **Logs exist only as a failure tail.** Child stderr is reduced to a bounded tail delivered in the exit frame (`src/lsp/bridge.rs`); the relay has no child and reports a bounded reason in the same field.
- **The kit's JSON-RPC engine already dispatches arbitrary notifications** (`monaco/lsp/jsonrpc.ts`), but `LspClient` keeps its connection private.
- **The shell is a flex row.** `.ttyd-shell` composes the sidebar, the workspace row, and the floating layer as row children (`surfaces/dock/dock-shell.tsx`, `styles/dock.css`); there is no status bar slot. Zone fit arbitration measures only the workspace row's width (`dock/adapters/ZoneFitArbiter.tsx`).
- **"Focused tab" has two existing readings**: the per-tab `lastActive` stamp in the zone store (already used to pick the newest tab across hosts) and DOM focus tracking in the shell layout controller (host-level, used for digit chords).

## Goals / Non-Goals

**Goals:**

- Status, restart, stop, start, and logs for a language-server session without giving the server a session registry or a new management API.
- One source of truth for session state: the existing session manager, observed rather than mirrored.
- A status bar that is general chrome — the LSP item is the first tenant, not the bar's identity.
- No change to the pinned wire protocol beyond an additive frame.

**Non-Goals:**

- A process-level status item for the VS Code server or its management API (`/api/vscode/status`, `/restart`) — deliberately out of scope; session-level only.
- A server-side session registry, log endpoint, or persisted logs.
- Protocol progress (`$/progress`) in the status item, diagnostics counts, or a dedicated output surface in the bottom zone.
- Persisting the stopped state across reloads.

## Decisions

### D1 — Control stays in the app; the server keeps "a session is a socket"

Restart closes the session's socket (the server kills and reaps the child) and re-acquires; stop closes it and suppresses re-acquisition. The server gains no session registry and no management endpoints.

Alternative considered: a server-side session registry with `GET /api/lsp/sessions` plus restart/stop/logs endpoints. Rejected — it breaks the lifecycle invariant that a language server never outlives the connection that spawned it, widens the authenticated management surface (CSRF-checked POSTs that kill processes), and buys nothing the app cannot do: the browser already knows `(presetId, root)` from the `ready` frame and already drives the socket's lifetime. The one thing the server must add is the log frame (D5).

### D2 — Observe the existing session manager; do not mirror it

`sessionManager` gains a read/control surface: an enumerable view of live sessions (preset, root, phase, attached handles), a subscription, and `restart`, `stop`, and `start` per session. Restart re-spawns from each handle's original request and rebinds the handles to the replacement, so handle identity — and therefore every editor's subscription — survives.

Alternative considered: a parallel status store that mirrors the manager's state. Rejected — two sources of truth that drift on every merge and exit; the manager is already the only place that knows about provisional keys, containment joining, and duplicate merges.

### D3 — Stop is a user state in a new status model, not the enablement store

A stopped set keyed by session key `(presetId, root)`, held in memory and cleared on reload, is consulted by the attach path. `useLspDocument` re-runs its acquire effect when that state changes — today its dependencies are only eligibility, language id, path, and preset id, so an epoch or stopped flag has to join them for "start" to reattach open editors and for "stop" to keep newly opened files syntax-only.

Alternative considered: reuse the settings enablement store (`ttyd-lsp-enabled`) for stop. Rejected — enablement is a persisted per-device preference covering every root of a preset; stop is a transient, per-session action. Conflating them would make Stop survive reloads and silently disable the server everywhere.

### D4 — "Current file" is the newest editor tab by `lastActive`

A selector over the zone store picks the editor tab with the highest `lastActive` across every pane host, mirroring the newest-tab rule the active-session sync already uses; the editor instance id is the workspace-relative path the catalog lookup takes. A tab whose pane is currently replaced by a panel still counts, and activating a terminal or diff tab afterwards does not change the item.

Alternatives considered: DOM focus tracking in the shell layout controller (rejected — it resolves a host, not a tab, and fires on editor internals); the center host's active tab only (rejected — the user works in zones as much as in the center).

### D5 — Logs: an additive `log` control frame plus a bounded app-side buffer

The bridge forwards child stderr as `{"type":"log","stream":"stderr","text":"…"}` envelopes in bounded chunks, through a bounded channel that drops log chunks rather than blocking JSON-RPC; the exit frame and its tail are unchanged. The kit's `LspClient` exposes a subscription to otherwise-unhandled server notifications so `window/logMessage` and `window/showMessage` land in the same per-session ring buffer — this is what gives extension-hosted sessions, which have no child stderr, anything to show. The buffer is bounded and outlives the session so a crash can be read.

Alternatives considered: a server-side ring buffer with an HTTP logs endpoint (rejected — needs D1's registry); writing child stderr to a log file (rejected — new filesystem surface, cleanup, and log files holding server-side paths); protocol notifications only (rejected — registry servers such as rust-analyzer log primarily to stderr).

### D6 — The bar is a kit surface with a controlled item contract

`DockStatusBar` renders keyed items in leading and trailing groups, each with a label, optional icon, status tone, activation intent, and an optional anchored menu; the app supplies items and intents from its models, and the kit owns the DOM and styling (app-design-system). The LSP item is one app adapter over the status model; the menu's content is app-rendered inside the kit's menu.

Alternative considered: the app renders the bar itself with app stylesheets. Rejected — the dock chrome is kit-owned by spec, and a second styling source is exactly what `app-design-system` forbids.

### D7 — In-flow slot beneath the row; the floating chrome offsets by a height token

The shell composes a status bar slot beneath the workspace row, which makes `.ttyd-shell` a column with the row inside it. The floating pill bar's fixed floor becomes `calc(14px + var(--ttyd-status-bar-height))`; on a narrow viewport the bar renders beneath the horizontal rail and the center reserves both heights. Zone fit is untouched because the arbiter measures only the row's width.

Alternative considered: an out-of-flow bar with reserved padding, like the narrow rail. Rejected — the rail precedent exists only because the rail floats into a gutter; a full-width strip that takes real layout space is simpler to reason about and cannot overlap a zone's resize handle.

### D8 — The `vscode` entry is an ordinary session for status and control

Restarting or stopping a `vscode` session ends that extension-host session and, on start, begins a new one for the same root; it never restarts the VS Code server process. Its logs come from server notifications (D5) and its end reason from the exit frame.

### D9 — Item state is derived, not fetched

The item composes three existing sources — the catalog lookup (claimed / not installed with install hint / disabled in settings), the session view (connecting / ready / dead), and the stopped set — and adds no server request. The catalog is already fetched once per session and refetched by the settings section.

## Risks / Trade-offs

- [A restart races an in-flight handshake] → the replacement goes through the same provisional → `ready` → merge path as any spawn; a duplicate resolving to the same root merges into the canonical session, and the manager already handles that.
- [Stop leaks through the attach path and a session respawns immediately] → the stopped set is consulted in exactly one place (the attach effect) and is covered by a test that stops a session and then opens another file of the same type.
- [Log frames flood a slow client and starve JSON-RPC] → bounded chunks, a bounded channel that drops log chunks when full, and an app-side ring buffer that drops its oldest entries. Logs are best-effort; JSON-RPC is not.
- [Restart churns every attached editor] → each editor rebinds to the replacement and its markers are rebuilt; a brief syntax-only flash is accepted.
- [A dead session's status goes stale after a merge or a reattach] → observation is published per canonical session only; merged duplicates never publish.
- [Kit drift on the new notification seam] → the app's structural mirror (`lsp/kitTypes.ts`) and its compile-time contract check (`lsp/kitContract.ts`) are extended with the new member, so drift fails typecheck.
- [Stacked archive ordering] → the `lsp-runtime` delta stacks on a capability whose main spec is still in flight in `add-lsp-editor-integration`; this change MUST archive after it.

## Migration Plan

Purely additive: one new control frame, one new kit surface and slot, one new app model, and new members on the session manager and the kit client. No persisted data and no server flag. A server that does not send `log` frames leaves the buffer empty and the item still works; a client that does not know `log` frames ignores them. Rollback is removing the bar slot from the app adapter — the shell renders as today.

## Open Questions

- Whether the log menu offers copy and clear actions — cosmetic, decidable during implementation.
- Whether a stopped session should later persist per device — the spec says no today.
