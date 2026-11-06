# Design

## Context

Motivation and scope: see `proposal.md` — Why / What Changes. Requirement-level behavior lives in the four spec deltas (`lsp-runtime`, `ui-kit`, `file-explorer`, `app-settings`); this document records the technical decisions behind them and the porting relationship to the reference implementation.

Current state that shapes the approach:

- **Monaco is a vendored AMD artifact.** `@ttyx/ui-kit/monaco` injects `loader.js` from a served static asset and requires `vs/editor/editor.main` (add-monaco-code-editor design, decisions 1 and 3). npm `monaco-editor` is deliberately absent from the bundle graph. `CodeEditor` owns its editor instance internally (`editorRef`); the surface is props-in/callbacks-out with no instance seam.
- **The engines/agent-run stack is the house template for exactly this problem shape**: named server-side templates clients select by id and never send argv (`src/config.rs` engine registry), a shared multi-consumer JSON config document (`--engines-config`, foreign keys ignored), fail-fast loading, `${secret:NAME}` resolution via `resolve_secret_refs`, secret values never serialized, `/ws/agent` attach → frames → exit-frame WebSocket lifecycle, `tokio::process::Command` with piped stdio (`src/agent/spawn.rs`), and every route behind the shared auth middleware.
- **Settings persistence** uses versioned localStorage envelopes with corrupt-payload fallback (`packages/app/src/settings/persistence.ts`); the dialog is a section registry with dirty-guarding (`SettingsDialog.tsx`).
- **The workspace model** is `--file-root`: the browser only ever handles workspace-relative paths; the server owns absolute paths.
- **terax-ai** (read-only reference, `/home/xibai/terax-ai/src/modules/lsp/`) contributes proven data and protocol behavior: the 17-preset catalog (`lib/presets.ts`), the server→client request shim (`lib/transport.ts` — answers `workspace/configuration`, progress creation, capability registration), and session-lifecycle constants we partially drop (see D6). Its CodeMirror wiring, Tauri transport, and eviction/cap machinery do not port.
- **ui-kit already bundles sonner** (`components/sonner.tsx`), the toast surface terax's session manager also used.

## Goals / Non-Goals

**Goals:**

- Zero-config attach: a detected CLI on the server plus an opened file in monaco yields live language features, with no per-file setup.
- One source of truth: the server's `lsp` registry owns preset definitions; the browser consumes a projection and references presets by id only.
- The kit stays generic: ui-kit's LSP client knows JSON-RPC, monaco, and an injected transport — never ttyd, files, or sockets.
- Full parity with the engines conventions (validation, secrets, fail-fast, naming, auth) so the two registries read as siblings.

**Non-Goals:**

- Desktop-bundled preset catalog (Tauri ships `lsp_config: None`, mirroring `engines_config: None`); a bundled default file is a follow-up.
- Browser-side catalog editing (engines-style `PUT`); deliberately excluded by decision D2.
- RSS memory budgets (terax's `maxMemoryMb` enforcement) — deferred; the slimming `initializationOptions` still ship.
- Rename, code actions, inlay hints, workspace symbols; vim/notebook surfaces; multi-root workspace sessions; cross-tab or cross-client session sharing.

## Decisions

### D1 — Hand-rolled JSON-RPC LSP client inside ui-kit, transport injected

`monaco-languageclient` requires npm `monaco-editor` as an ESM import plus the vscode-languageclient stack: it would collide with the vendored AMD artifact, double the editor payload, and fork the runtime the kit already themes and loads. Instead the kit gains a small JSON-RPC engine (id ↔ pending-request map, notification dispatch, server-request responder ported from terax's `transport.ts`) and registers monaco providers directly against the loaded runtime. Implementing it **inside** the kit (rather than exposing the editor instance to the app) follows from `CodeEditor`'s existing encapsulation: the kit owns mount/unmount and model lifecycle, so binding at that boundary needs no new instance-leaking seam, and every consumer (FileEditor, GitDiffViewer, storybook) gets the capability uniformly. The client is constructed against a three-method `LspTransport` interface (`send`, message subscription, close subscription); the app implements it over WebSocket. Alternatives: app-level client + `onEditorReady` prop (rejected: leaks monaco internals to consumers, provider wiring escapes kit discipline); bundling npm monaco alongside (rejected: contradicts the vendoring decision). Zero new npm runtime dependencies; protocol types are hand-written minimal shapes for the v1 feature set.

### D2 — Presets only, spawned server-side by id

Verbatim the engines trust model: the browser names a registry id; command, args, env, and cwd come only from the server's registry. This closes arbitrary-command execution from any authenticated browser, which a network-facing ttyd cannot assume away (terax, as a local desktop app, never had to). Consequences: no custom-server UI, no `command` field in any request, and the catalog endpoint is the browser's only view of what exists. Alternative considered: terax-style custom servers stored in browser settings (rejected — it re-opens exactly the surface D2 closes).

### D3 — Registry lives in an `lsp` key of the shared config document, loaded via `--lsp-config`

The repository `config.json` is already a multi-consumer document (`env`/`args` for the dev runner, `engines` for agents; `engines.rs` explicitly ignores foreign keys). The LSP loader reads only its `lsp` key from the file `--lsp-config` names — which may be the same file `--engines-config` points at. Semantics copy `load_engines`: no flag = empty registry with routes mounted and rejecting; a named-but-unreadable/invalid file fails startup fast; preset ids follow the engine-name charset validation; unknown per-preset keys are tolerated for forward compatibility; `env` values never serialize and `${secret:NAME}` resolves at spawn through the existing `resolve_secret_refs`. Field naming follows engines (`cmd`, `args`, `env`). Alternatives: hardcoded Rust registry (rejected — user chose operator-tunable config); a bespoke standalone file format (rejected — the shared-document convention already exists).

### D4 — One WebSocket per session; control envelopes plus bare JSON-RPC text frames

`GET /ws/lsp?preset=<id>&path=<workspace-relative>` behind the shared auth middleware, mirroring `/ws/agent`'s lifecycle. Server→client frames are either JSON control envelopes (`{"type": "ready" | "exit" | "error", ...}` — never carrying a `jsonrpc` key) or bare JSON-RPC text frames (always carrying `"jsonrpc": "2.0"`, which makes the two unambiguous on a single socket). Client→server frames are bare JSON-RPC only. The bridge strips `Content-Length` framing from the child's stdout (one complete message = one text frame) and re-applies it on stdin, so the browser never deals with header framing. The exit frame carries code-or-signal plus a bounded stderr tail, then the socket closes — the agent-run pattern. Alternative: one multiplexed socket per tab with session envelopes (rejected: per-session sockets make decision C's "dies with the tab" exactly `onClose → kill`, match the agent precedent, and avoid coupling unrelated servers' flow control; a tab holds a handful of sockets at most, bounded by refcounting in D6).

### D5 — Server resolves the root; the ready frame publishes absolute URIs; sharing by containment

Root resolution stays server-side (spec: walk up markers, clamp to file root, file-root fallback) because the browser cannot see the server filesystem. The `ready` control frame reports the resolved absolute root and the absolute file root; from those the browser constructs `rootUri`/`workspaceFolders` for `initialize` and per-document `file://` URIs (`fileRoot + workspace-relative path`). Session sharing within the tab: a newly opened file joins an existing session of the same preset when its path falls **under that session's reported root**; otherwise a new socket spawns. Alternative: an HTTP root-probe endpoint consulted before each connect (exact terax parity — terax keyed sessions by server-resolved root). Rejected for v1: an extra endpoint and round-trip per open, while containment matches terax's behavior in every single-project case and merely joins outward in the deep-monorepo-marker edge (a file with its own closer marker under an already-connected root joins the outer session) — servers handle subdirectory documents under a broader root fine, and it can never spawn *more* sessions than the exact scheme.

### D6 — Lifecycle: dies with the tab, refcounted in the app, no auto-respawn in v1

The server kills and reaps the child when its socket closes for any reason (spec); the browser-side session map refcounts editors per session and closes the socket when the last editor releases (tab close and navigation close it implicitly). On an exit frame the app marks the session dead, unbinds editors (markers cleared by the kit), and surfaces the stderr tail through the existing sonner toast; editors fall back to syntax-only. Deliberately **not** ported from terax: the crash-window/backoff counters, generation-bump re-acquisition, idle-shutdown timer, per-preset session caps, and idle eviction — that machinery protected a long-lived desktop process pool; here the blast radius is one tab, orphan risk is covered by disconnect-kill plus WS pings (the terminal protocol's `ping_interval` precedent), and respawn is a user-visible reopen. Auto-restart with backoff can be added later without spec changes. Alternative: full terax sessionManager port (rejected: substantial complexity with no v1 requirement driving it).

### D7 — Settings: read-only LSP section between Files and Agents; per-device enablement store

A new `lsp` section id in the existing registry (rendered after Files — it configures editor behavior; the MODIFIED app-settings requirement pins the order). Rows render from the served catalog: name, covered extensions, detection status (checking / resolved path / not found + install hint), and an enable switch. The catalog is fetched once at app start into an app-level model (the attach path needs it without a settings visit) and refetched whenever the section opens (spec: fresh status per open). Enablement persists through `settings/persistence.ts` as a versioned envelope mapping preset id → boolean; absent entry = enabled, so **detected ⇒ active by default** and the switch is the opt-out; the section reset clears the store. Attach condition everywhere: enabled AND detected. Disabling stops new acquisition and closes that preset's live sockets in the tab (spec scenario). Alternatives: terax's three-state enabled/dismissed activation with a statusbar hint pill (simplified away — default-enabled removes the nag flow); engines-style editable registry with dirty-guard (rejected by D2/decision b); server-side enablement storage (rejected: enablement is a per-device preference like hotkeys, and keeping it client-side means the server stays stateless about users).

### D8 — `initializationOptions` served to the browser; `env` and memory fields stay server-side

The browser's client is the protocol endpoint that sends `initialize`, so operator tuning must flow through the catalog projection — `initializationOptions` is not secret and ships in `GET /api/lsp/servers`. `env` values (spawn-side, secret-capable) and `maxMemoryMb` (unenforceable without the deferred RSS monitor) never leave the server. Alternative: the bridge mutating the client's `initialize` params in flight (rejected: invisible protocol tampering that breaks the client-as-endpoint model and any future option validation).

### D9 — Built-in smart services muted via a last-bind flip

monaco's built-in TS/JSON/CSS/HTML semantic validation is configured **globally per language** (`typescriptDefaults.setDiagnosticsOptions` and siblings) — there is no per-model switch. The kit therefore tracks bound documents per language: first bind of a language disables the built-in semantic validation for it; last unbind restores it. Trade-off accepted: an *unbound* TS editor coexisting with a *bound* one loses built-in diagnostics while the bound one lives — in practice binding presence tracks "preset detected + enabled", which claims all files of that extension uniformly, so mixed states are rare and server diagnostics are the better source anyway.

### D10 — Preset data ports as configuration, not code

The 17 terax presets migrate into the dev `config.json` `lsp` section (and serve as the documented example for deployments), keeping terax's extension → LSP-languageId `languages` maps — the app inverts them for path → preset lookup and sends the preset's LSP languageId in `didOpen` (never the monaco id, which differs: monaco `shell` vs LSP `shellscript`, `jsx` → `typescriptreact`). rust-analyzer's measured memory-slimming `initializationOptions` and `CARGO_BUILD_JOBS` env port unchanged; install hints (`command` + `docsUrl`) port for the settings rows. Detection itself runs per catalog request with no caching — one `locate_in_path` stat-walk per preset is cheap at the request frequencies involved (app start, section open).

## Risks / Trade-offs

- [Half-open TCP strands a child process] → the bridge sends periodic WS pings (terminal protocol's `ping_interval` precedent) and treats missed pongs as closure → kill; normal closes are covered by the disconnect-kill requirement.
- [No RSS budget: rust-analyzer/pyright can consume gigabytes server-side] → slimming `initializationOptions` ship in the preset data; dies-with-tab bounds lifetime; documented operator responsibility; RSS monitor is the natural follow-up.
- [File-root fallback can hand an indexer a huge tree] → the marker walk prefers tighter roots; per-preset per-tab refcounting bounds concurrency; README guidance to point `--file-root` at a project.
- [Global built-in-service mute (D9) affects unbound editors of the same language] → last-bind/last-unbind flip; documented; per-model muting does not exist in monaco's defaults API.
- [A server needing richer client capabilities stalls] → the responder shim ports terax's conservative answers (empty configuration, null results), proven against the same 17 binaries; unknown server requests get `-32601`.
- [Large `publishDiagnostics`/completion payloads over WS] → axum/tungstenite default limits are MiB-scale, ample for JSON-RPC; the stderr tail is bounded by spec; bridge reads stdout with a framed codec that never buffers unboundedly.
- [Detection staleness: a CLI installed after app start goes unnoticed] → the section refetches on open; attach uses the start-of-day catalog until reload. Accepted for v1; a watch/refresh path can come later.
- [Stacked archive ordering] → the `app-settings` delta MODIFIES a requirement whose main spec is still in flight in `add-settings-dialog-sections`; the delta carries the MUST-archive-after note (same convention as `add-notebook-run-history` → `agent-notebook`).

## Migration Plan

Purely additive; no data migrations. Without `--lsp-config` the server behaves exactly as today (routes mounted, catalog empty, spawns rejected; the settings section renders its not-configured explanation). Deploy: add the flag to server args and the `lsp` section to the deployment's config document; the desktop build changes only by gaining `lsp_config: None` explicitly. Rollback: drop the flag (clients degrade to syntax-only on next catalog fetch) or remove the `lsp` key. The new localStorage enablement key follows the persistence store's corrupt-payload fallback, so poisoned state self-heals to defaults.

## Open Questions

- An "LSP connected" indicator in the editor chrome (`headerExtra` chip) — cosmetic, additive, decidable during implementation.
- Whether a crashed session gets an explicit Restart affordance in v1 or stays reopen-driven — spec is silent either way.
- Server-side idle-connection timeout as an extra orphan backstop — tuning detail, no spec impact.
