# Design

## Context

See proposal.md - Why. The state this design builds on:

- **The runtime is the specification, and it is shipped, not built.** `@rustty/vscode-server-worker` provides two bundles: `extensionHostWorkerMain.js` (web-worker kind) and the node extension host. Neither has source maps, so the contract is what the bundles do at runtime.
- **Both bundles create the same 172 proxy identifiers in the same order** (`MainThreadAuthentication` = 1 … `MainThreadRemoteAgentHosts` = 90, `ExtHostCodeMapper` = 91 … `ExtHostBrowsers` = 172). One host surface can therefore serve both kinds. ttyx already has this table in `packages/vscode/server/relay/nids.ts`, guarded by `server/tests/nids.test.mjs` against the node bundle only.
- **ttyx already speaks half the protocol on the server.** `packages/vscode/server/relay/` implements NID RPC (`rpc.ts`), the `PersistentProtocol` wire (`wire.ts`), the HTTP-upgrade connect and control handshake (`connect.ts`), a channel client (`channel.ts`) and `initData` authoring (`session.ts`). That code is node-targeted and answers ~24 `MainThread*` methods, returning `undefined` for everything else.
- **The editor lives in the browser.** Monaco is in `packages/app`; documents, selections, visible ranges, tabs and the clipboard exist only there. The server has the workspace root, the extension scan and the runtime process.
- **Worker-kind extensions never read manifests.** The worker receives `initData.extensions.allExtensions` and loads code only through `$asBrowserUri` + `fetch`. `patchFetching` rewrites only `^(file|vscode-remote):` URLs; everything else passes through unmediated.
- **ttyx's HTTP surface** is an axum router (`src/lib.rs`) with a `static_handler` that rejects `..` but does not canonicalize symlinks and caches `public, max-age=86400`. Authentication is HTTP Basic (`credential` in `src/config.rs`), and every request from the page already carries it.
- **Two kinds are structurally different.** The worker kind is a thin slice: browser entry point, `require` resolving only `vscode` and fake modules, no ESM, no node builtins. The node kind is the full ecosystem host and keeps its management connection, control handshake and extension scan on the server side.

## Goals / Non-Goals

**Goals:**

- One host core that answers the shipped runtime's protocol for both kinds, with the same service implementations behind both transports.
- Attachment sequences that follow the bundles' own contracts rather than ttyx's relay rendezvous.
- A resource path that is confined to installed extensions, authenticated, and usable by the worker's own `fetch`.
- A deliberate, observable boundary between implemented, known-unsupported and never-seen methods.

**Non-Goals:**

- Replacing or modifying the relay, the language facade, the root-path pairing rendezvous, or the `vscode` `/ws/lsp` path. They keep their current behavior.
- Implementing `MainThread*` services the acceptance target does not use.
- Any server-owned `MainThread*` answer. The per-service `owner` field exists so a later change can move a service without touching the protocol.
- Origin isolation for extension code, and a re-implementation of the extension host in ttyx's own code.

## Decisions

### 1. One host core in the browser, two transports

```
                    +--------------------------------------+
                    |        packages/extension-host       |
                    |                                      |
                    |  initData authoring                  |
                    |  NID table + typed-reply RPC         |
                    |  MainThread* service registry        |
                    |    editor | documents | clipboard    |
                    |    config | fs | commands | window   |
                    +------------------+-------------------+
                                       |
                    +------------------+-------------------+
                    |            transport adapter          |
                    +---------+--------------------+--------+
                              |                    |
             MessagePort      |                    |  binary WebSocket
             (in-process)     |                    |  (through the server pipe)
                              v                    v
                    +-----------------+   +------------------------+
                    | extensionHost   |   | node extension host    |
                    | WorkerMain.js   |   | (runtime process)      |
                    | in a Web Worker |   +-----------+------------+
                    +-----------------+               |
                                                      v
                                        +---------------------------+
                                        | server-side pipe          |
                                        | management + control      |
                                        | handshake + scan          |
                                        +---------------------------+
```

The host core is transport-agnostic: it consumes a framed byte/message channel and a "send a frame" function. The worker adapter wraps a `MessagePort`; the node adapter wraps an authenticated binary WebSocket whose far end is the server-side pipe.

*Alternatives considered:* a server-owned main thread (rejected — every editor call would round-trip through Rust and back, and the editor state is in the browser); two independent hosts per kind (rejected — duplicated `initData` authoring and duplicated service implementations, with drift between them); a ttyx-written extension host (rejected — the point is to reuse the shipped runtime and its ecosystem).

### 2. The browser host authors the initialization data for both kinds

The browser owns the workspace, the open documents, the configuration model and the extension descriptions, so it authors everything the extension host is initialized with: the `initData` payload (workspace, environment, remote authority, telemetry, logs and the scanned extension descriptions), the workspace handed to `ExtHostWorkspace.$initializeWorkspace`, the configuration model handed to `ExtHostConfiguration.$initializeConfiguration`, and the opening document set handed to `ExtHostDocuments.$acceptDocumentsAndEditorsDelta`. The pinned runtime carries none of those three in `initData` itself — the workspace folders, the configuration model and the document set all arrive by call — and the performance marks travel the other way: the extension host reports them to `MainThreadExtensionService.$setPerformanceMarks` and the host records them. The server-side pipe performs the scan and hands the descriptions to the browser, which embeds them.

*Alternative considered:* the server authors `initData` as `packages/vscode/server/relay/session.ts` does today. Rejected — the server would have to mirror editor state it cannot see, and the node kind would then be a different host from the worker kind.

### 3. The node kind splits at the RPC leg

The server-side pipe owns everything the runtime process expects from a local peer — the management channel (`remoteextensionsenvironment.getEnvironmentData`, `remoteExtensionsScanner.whenExtensionsReady` / `scanExtensions`), the control handshake (`auth` → `sign` → `connectionType`), the readiness byte and the `initData` / initialized exchange — and forwards the extension-host RPC leg as raw binary frames. The browser sees only that leg. One authenticated WebSocket upgrade starts one node session: the pipe opens both runtime connections for that upgrade, sends the scanned extension descriptions as the first message, and forwards everything after it byte for byte.

```
browser host                     ttyx server                    runtime
     |                                |                            |
     |  WS upgrade (authenticated)    |  management + control      |
     |------------------------------->|--------------------------->|
     |                                |  scan extensions           |
     |                                |<---------------------------|
     |  extension descriptions        |                            |
     |<-------------------------------|                            |
     |  readiness                     |                            |
     |<-------------------------------|  readiness byte            |
     |                                |<---------------------------|
     |  initData (authored here)      |                            |
     |------------------------------->|  initData JSON             |
     |                                |--------------------------->|
     |  initialized                   |                            |
     |<-------------------------------|  initialized byte          |
     |                                |<---------------------------|
     |  <========= binary RPC leg, forwarded byte for byte =======> |
```

*Alternatives considered:* bridging the leg through Rust the way `/ws/lsp` bridges text JSON-RPC (rejected — the RPC leg is the runtime's `PersistentProtocol` binary wire with ack, keepalive, replay and pause/resume, not JSON-RPC; a text bridge would mean re-encoding a protocol Rust has no business knowing); having the pipe terminate the RPC protocol and re-expose it as JSON-RPC to the browser (rejected — it discards the typed-reply and cancellation semantics the spec requires, and adds a translation layer that must track runtime changes).

The forwarded leg keeps the runtime's own framing and acknowledgement behavior unchanged. A WebSocket already guarantees ordered delivery, so the wire's replay buffer is redundant on this hop, but stripping it would mean the pipe understands the protocol; it stays a byte pipe.

### 4. Kind selection follows the manifest, with an explicit override

The kind is resolved from `extensionKind` and the entry points an extension actually ships: an extension with a `browser` entry that resolves to the UI side runs in the worker kind; an extension with a `main` entry that resolves to the workspace side runs in the node kind; an extension with no entry point for its resolved kind is reported as not hosted. Because the acceptance target (VSCodeVim, `extensionKind: ["ui"]`, shipping both entries) would otherwise only ever exercise the worker kind, the host also accepts an explicit kind override used to verify the node path against the same extension.

### 5. `$asBrowserUri` is a pure rewrite to an extension-root-relative URL

The host mints only `vscode-remote:` URIs under its own authority and rewrites them to a URL under ttyx's base path, addressed relative to the extension root:

```
vscode-remote://<authority>/<extension-id>/<path>   -->   <base_path>/ext/<extension-id>/<path>
```

No credential is appended: ttyx authenticates with HTTP Basic, and the worker's requests carry the session through the credential-carrying `fetch` the worker adapter installs (see the risk note below — a browser does not attach the page's session to a worker's own requests). `file:` URIs are rejected rather than mapped — the worker only needs its own extension root, and mapping `file:` would give extension code a path it has no business reading.

*Alternative considered:* a signed or token-bearing URL per resource (rejected — it duplicates the existing session mechanism and puts credentials in URLs that get logged and cached).

### 6. Extension resources get a stricter route than `static_handler`

The Rust route serving extension code and the worker bundle is authenticated like the rest of ttyx, and additionally:

- resolves the request to a real path and refuses it unless the canonical path is inside the configured extensions directory, which also refuses traversal through symbolic links;
- serves only paths belonging to an installed extension directory, so the route is not a general file server;
- answers with `Cache-Control: private`, because extension code is per-session content under an authenticated surface.

### 7. Unsupported calls: error for values, record for everything

Each service entry declares its methods and whether each returns a value. On a call the host does not implement:

- value-returning → an error reply naming the service and method, so the extension observes a rejection rather than an empty success;
- void → the protocol's empty reply, plus a record. A rejected void call would surface as an unhandled rejection inside the extension host and could take down an otherwise healthy session.

Both are recorded by service and method. A method absent from the host's own service table is recorded as drift, separately from a known-but-unimplemented method — that distinction is what makes a runtime upgrade visible instead of silent.

The relay's current fallback (`main-thread.ts`, `unknown.add(...)` then `return undefined`) is the behavior this replaces on the browser host. The relay itself is untouched.

### 8. Per-service ownership defaults to the browser

Every service entry carries an `owner` field, defaulting to the browser. In this change every service is browser-owned; the field exists so a later change can move a service (filesystem, terminal, search) to the server without changing the call protocol or the host's shape.

### 9. The protocol files move to a shared browser-safe package

`nids.ts`, `rpc.ts`, `wire.ts` and `channel.ts` are promoted out of `packages/vscode/server/relay/` into a package both the relay and `packages/extension-host` can import, with no node builtins in the shared surface. `server/tests/nids.test.mjs` moves with them and its drift guard is extended to assert the identifier order of the **worker** bundle as well as the node bundle — that assertion is what keeps one host surface valid for both kinds when the pinned runtime changes.

### 10. Sessions are claimed per host, and failure is per session

A workspace session is served by one host; the browser host claims sessions through its own route and never through the relay's root-path pairing rendezvous. When a worker extension host exits (including an unexpected exit) or the forwarded node leg closes, the host ends that session, reports the reason, and leaves terminals, files and other sessions working.

### 11. Activation stays where the runtime puts it

`onStartupFinished` is driven by the extension host itself, so the host only has to answer what activation reads (configuration, performance marks, documents). `onCommand:` is host-driven: before executing a command the host asks the extension host to activate extensions declaring that command, then executes it. Commands the host does not implement fail with an error naming the command; commands an extension registered are executed in the extension host and their result returned to the caller.

### 12. The host mints the worker, and initializes it after the port

The shipped worker bundle cannot evaluate in a worker scope as it stands: while it loads it evaluates `vs/base/browser/window.ts`, which reads `window` — a global a worker scope does not have. The runtime's own bootstrap (`webWorkerExtensionHostIframe.html`) mints a blob module worker that sets `_VSCODE_NLS_MESSAGES`, `_VSCODE_NLS_LANGUAGE` and `_VSCODE_FILE_ROOT` and then imports the bundle; the host mints the same worker and additionally sets `globalThis.window = globalThis` before the import.

That bootstrap imports the bundle with a top-level await, so the bundle installs `self.onmessage` after the worker has started taking messages: an initialization message posted as soon as the worker exists is delivered to a scope with no handler and is dropped. The host therefore waits for the port the bundle hands back and only then posts `vscode.init` — the order the shipped workbench uses, which resolves a barrier on the port before initializing.

When the host hands the worker a credential, the prelude fetches the bundle through that credential-carrying `fetch` and imports it from a blob URL instead: an import of the served URL is a request the browser makes without the page's session, so it is refused by the resource route. The bundle's own `import.meta.url` and dynamic imports are node-only paths, so a blob URL changes nothing the browser worker evaluates.

*Alternative considered:* loading the bundle directly with `new Worker(url, { type: "module" })` (rejected — the bundle needs the window shim and the runtime's globals, and a static import in a prelude would evaluate before the shim runs).

## Risks / Trade-offs

- **Rejecting value-returning unimplemented calls may destabilize this runtime** → the extension host treats a rejected proxy call as a failed extension operation; some code paths may not expect it. Mitigation: a spike runs VSCodeVim in both kinds with the policy enabled before the rest of the unsupported surface is filled in; if a specific call must be answered benignly, it is listed explicitly as an implemented no-op with a comment, never as a blanket fallback.
- **The worker's `fetch` does not attach ttyx's Basic credentials** → verified in the first integration task: a worker's request for the bundle comes back `401`, because the browser does not attach the page's session to a worker's own requests. The fallback is implemented: the worker adapter installs an explicit `Authorization`-carrying fetch for requests to ttyx's origin (every other origin passes through untouched), and the prelude loads the bundle through it. `$asBrowserUri` stays a pure rewrite.
- **The pinned runtime can change under a stable-looking contract** → the bundles carry no source maps, so a version bump can move identifiers or change a bootstrap step silently. Mitigation: the identifier-order test against both bundles, plus drift recording for never-seen methods, plus keeping the runtime version pinned.
- **Extension code runs in the page origin with ttyx's session** → a hostile or broken extension can act as the user. Mitigation: only extensions present in the configured extensions directory are hosted or served, and the host is opt-in. Accepted because extensions are operator-installed today and origin isolation is a non-goal.
- **A 3.3 MB worker bundle with no source maps is hard to debug** → failures inside the runtime are opaque. Mitigation: frame-level logging at the transport adapter, and drift/unsupported records that name the exact service and method.
- **The forwarded node leg keeps wire-level acks and replay over a WebSocket** → redundant work and a larger buffer on that hop. Mitigation: accepted; a byte pipe is worth more than the overhead, and the browser-side adapter bounds its own queue.
- **Two hosts exist at once (relay + browser host)** → duplicated protocol code and two ways to host an extension. Mitigation: the shared protocol package, and a named follow-up change for consolidation; the relay's behavior is unchanged so there is no migration risk in this change.

## Migration Plan

Additive, with no data or configuration migration:

1. The host core, the resource route and the binary WebSocket route land behind the server's `--browser-extension-host` flag, which `/api/vscode/status` reports as `browserExtensionHost`; with the flag off no extension-host session attaches and nothing about today's behavior changes.
2. Enabling it starts a browser host session alongside the existing language session. The `vscode` `/ws/lsp` relay path is untouched, so language features keep working whether or not the host is enabled.
3. Rollback is disabling the toggle; no state is persisted by the host beyond what ttyx already stores, and an ended session leaves terminals, files and other sessions working.

The consolidation of the relay and the browser host into a single host is a separate change, constrained by one extension host having exactly one main thread.

## Open Questions

- Which host ends up owning language features after consolidation, and whether `vscode.executeFoldingRangeProvider` is added to that host or to the facade — decided in the follow-up change, not here.
- Which services eventually become server-owned through the `owner` field (filesystem and terminal are the likely first candidates) — decided when a concrete need appears; the protocol does not change either way.
- Whether the worker bundle's `file:` handling should ever be mapped rather than rejected — deferred; rejecting is the current decision and no acceptance target needs it.
