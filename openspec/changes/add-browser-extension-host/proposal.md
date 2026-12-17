# Proposal

## Why

ttyx can only host VS Code extensions through a server-side relay that imitates the VS Code main thread for a narrow set of services, so extensions are limited to language features and a few UI contributions. Extensions that drive the editor itself cannot run, and web (`browser`-entry) extensions have no path at all.

The acceptance target is VSCodeVim 1.33.1: `extensionKind: ["ui"]`, shipping both `main` and `browser`, activating on `onStartupFinished` and `onCommand:type`. It needs editor, document, clipboard, filesystem, configuration, quick-pick and workbench-command services — none of which the relay answers today. Both extension kinds are required, and VS Code's own extension-host protocol is the specification, so ttyx needs a host that speaks it for both kinds.

## What Changes

- **New browser-side extension host core** in a new `packages/extension-host` package: `initData` authoring, the shipped 172-identifier proxy table, typed-reply RPC with cancellation, and a `MainThread*` service registry backed by ttyx's editor and APIs.
- **Worker kind**: the shipped `extensionHostWorkerMain.js` bundle runs in a browser Web Worker under VS Code's own bootstrap contract — one init message carrying a port map, a worker-minted `MessageChannel`, `Ready` → `initData` → `Initialized`, and `Terminate` as a protocol message.
- **Node kind**: a server-side pipe keeps the management connection, control handshake and extension scan, then forwards the extension-host RPC leg to the browser over an authenticated binary WebSocket route. The browser host authors `initData` and owns every `MainThread*` answer.
- **Extension resource serving**: ttyx serves extension code and the worker bundle under its base path behind its existing authentication. `$asBrowserUri` maps `vscode-remote:` URIs to extension-root-relative URLs.
- **Unsupported-service policy**: services the acceptance target does not use answer with explicit unsupported errors instead of the current silent `undefined`; methods the runtime has but the host has never seen are recorded as drift.
- **Acceptance**: VSCodeVim activates and drives the editor in ttyx, in both the worker and node kinds.

## Capabilities

### New Capabilities

- `extension-host`: Hosting VS Code extensions for ttyx's editor — the browser-side host core and its `MainThread*` surface, both extension-host kinds and how they attach, extension resource serving, and the policy for services the host does not implement.

### Modified Capabilities

None. The existing relay, language facade and `/ws/lsp` `vscode` path keep their current behavior; this change adds a second, independent host. See Non-goals.

## Non-goals

- Retiring the relay's `MainThread*` implementation, the `ttyx-language-facade` extension, the root-path pairing rendezvous, or the `vscode` `/ws/lsp` path. Consolidation is a follow-up change; the constraint that one extension host has exactly one main thread is recorded in the design.
- Implementing `MainThread*` services the acceptance target does not need. They are answered with unsupported errors.
- Isolating extension code in a separate origin. Extensions are operator-installed, as they are today, and run in the page origin with ttyx's session attached.
- Server-owned `MainThread*` services. Every service is answered by the browser host in this change.

## Impact

- **New**: `packages/extension-host`, browser-targeted TypeScript. No new runtime dependencies.
- **`packages/vscode`**: a new server-side extension-host pipe module; the protocol files (`nids`, `rpc`, `wire`, `channel`) are promoted to a shared, browser-safe package, which moves `server/tests/nids.test.mjs` with them and extends its drift guard to the worker bundle.
- **Rust server**: a new authenticated HTTP route for extension resources and the worker bundle, and a new binary WebSocket route bridged to the pipe listener.
- **`packages/app`**: consumes the host core; editor-backed services are implemented against Monaco, the rest against existing ttyx APIs.
- **`@rustty/vscode-server-worker`**: consumed as shipped. The runtime version stays pinned; both bundles share one identifier table, so no version skew is introduced by hosting two kinds.
