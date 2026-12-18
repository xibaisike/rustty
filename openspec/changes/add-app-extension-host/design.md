# Design

## Context

See proposal.md - Why. The state this design builds on:

- **The host core is complete and app-agnostic.** `packages/extension-host` exports the RPC, the service registry, initialization-data authoring, the worker and node adapters, `resolveHostKind`, the credential-carrying worker fetch and `$asBrowserUri`. Its services take ports, not app types.
- **`packages/app` has the ports, not the wiring.** `packages/app/src/extensionHost/*` holds the editor registry, dock, file-system, clipboard, configuration, window, status-bar, output, editor-tabs and storage ports, plus a lifecycle that only reads the server's opt-in flag. Nothing mints a worker, opens the node socket, builds a registry or authors initialization data.
- **The only complete wiring is the example** (`examples/exthost-browser/src/main.ts`) and the verify pages under `packages/extension-host/tests/browser`.
- **The scan lives inside a node session.** `packages/vscode/server/pipe/session.ts` opens the runtime's management connection, performs the control handshake and calls `remoteExtensionsScanner`; the result reaches the browser as the leg's first control frame. The pipe listener only exists when the launcher was given `--pipe-bind-addr`, which ttyx passes only under `--browser-extension-host`.
- **The worker kind has no scan at all**; the example and the verify script synthesize an authority and an environment.
- **The existing list route is thin.** `GET /api/vscode/extensions` spawns the launcher's CLI and parses `id@version`, which carries none of the fields kind resolution needs.
- **Resource routes are gated and outside the API namespace.** `/ext/*path` and `/ext-host/extensionHostWorkerMain.js` are mounted only under the opt-in, in front of the static catch-all.
- **`file_root` is one optional path**, defaulting to `$HOME`; the host core's file-system service and `pathForWorkspaceUri` take a single root, while `authorWorkspaceData` already takes a folder list.
- **The app's workspace is per session.** The file API takes a `cwd` per call and the explorer follows the active session, so nothing in the app hands the host a root today.

## Goals / Non-Goals

**Goals:**

- One bootstrap module the app imports, with the app's ports injected rather than reimplemented.
- One scan that is the source of truth for both hosting and the dialog.
- The browser kind started in the browser worker, from a scan the app filters to the extensions that ship a `browser` entry point; no node session from the app.
- Resource serving that keeps its confinement and stops depending on the hosting opt-in.

**Non-Goals:**

- The extension gallery, keystroke routing to an extension's `type` command, and multiple workspace roots.
- Starting a node-kind session from the app.
- Archiving `add-browser-extension-host`, consolidating the relay with this host, or moving any `MainThread*` service to the server.
- Changing the host core's behavior. The bootstrap composes what it exports.

## Decisions

### 1. The bootstrap lives in `packages/vscode/browser`

```
packages/app                      packages/vscode/browser
  ports (editor, fs, ...)  ---->   bootstrap
  settings section                  |- fetch scan
                                    |- resolveHostKind partition
                                    |- per kind: session + registry + initData
                                    \- lifecycle (start / end / re-bootstrap)
```

The module is browser-targeted TypeScript with its own configuration — DOM libraries, bundler resolution — because `packages/vscode`'s own configuration is node-shaped (`lib: es2023`, `types: node`, `nodenext`) and includes only `server`, `common` and `extensions`. It is published to the app through an export subpath pointing at the source, the way `@ttyx/extension-host` is consumed, so no build step sits between the module and the app's bundler.

*Alternatives considered:* the bootstrap in `packages/app` (rejected — the example and the verify pages would keep their own copies, and the app is the consumer, not the owner of the wiring); the bootstrap in `packages/extension-host` (rejected — that package is deliberately port- and app-agnostic; a bootstrap that knows about ttyx's Monaco registry, file API and settings belongs beside the runtime integration).

### 2. Ports are shared; stateful services are per session

The ports — Monaco editor registry, file access, clipboard, storage, status bar, output, window — are created once and shared by both hosts. Anything that holds extension-host state is built per session: the editor mirror, the command registry, and every handler that pushes events back over that session's `rpc`. A document change is reported to both mirrors; a command executes in the session that registered it.

*Alternative considered:* one registry answering both sessions (rejected — a handler that pushes through `rpc` would need to know which session it is answering, and the mirror is per host by construction).

### 3. The scan is exposed on the launcher's own HTTP server

The launcher already intercepts `/healthz` before delegating to the runtime. A scan route is added the same way: it opens the management connection to the runtime's own bound address, performs the control handshake, calls the scanner and answers with the pipe-shaped payload `{ authority, environment, extensions }`. The pipe's first half is extracted into one function that both the pipe session and the route call. ttyx's Rust server proxies the route under `/api/vscode`, next to the existing inventory route, and answers with the authority and the extensions alone: the runtime's environment data describes the server's own paths, which a client has no use for.

*Alternatives considered:* a CLI mode beside `--list-extensions` (rejected — it loads the runtime a second time for a read-only answer); a scan-only connection on the pipe listener (rejected — it inherits the opt-in gate, and the dialog must not depend on it); reading manifests in Rust (rejected — it duplicates the manifest semantics the runtime owns, and would disagree with what gets hosted).

### 4. One fetched scan is the source of truth

The app fetches the scan once per bootstrap. The full scan is what the dialog and the configuration defaults read; the descriptions that ship a `browser` entry point are what the host is initialized with. This keeps the dialog and the host describing exactly one set.

The node session's pipe cross-check has no session to apply to in ttyx, since the app starts no node session; the comparison the bootstrap module performs stays available to a caller that does start one.

### 5. Kinds are partitioned for the dialog; only the browser kind starts

The fetched scan is first reduced to the operator-installed extensions: the runtime's own built-ins (`isBuiltin`, `isUserBuiltin`) live in the runtime package, beside the extensions directory rather than under it, so no kind hosts their code. The reduction happens once, on the scan the app publishes, so the host, the configuration defaults and the dialog all describe one set.

`resolveHostKind` still decides each description's kind, with no override in normal operation, and that partition is what the dialog's two tabs render. Hosting is filtered by entry point instead: `startAppExtensionHosts` keeps the descriptions that ship a `browser` entry point, and the browser-kind worker is initialized with that list alone. The node partition starts nothing — no socket — and a scan with no browser-kind description starts no worker either.

The entry-point filter is deliberately looser than the declared side: an extension that ships a `browser` entry point is hosted in the browser worker even when its `extensionKind` prefers `workspace`, because the browser worker is the only host ttyx starts.

*Alternatives considered:* hosting the built-ins as well, now that the resource route serves their files (rejected — the operator's extensions are the ones ttyx's own host runs; the built-ins belong to the runtime); starting the node kind beside the browser kind (rejected — the app hosts the browser kind alone).

### 6. The workspace root is `file_root`, minted as a real path

The bootstrap takes a folder list and authors one folder today: ttyx's configured file root, as a URI under the host's remote authority whose path is the root's real path. The real path keeps `uri.fsPath` equal to what a node-kind extension's own `fs` sees, since that kind runs in the runtime process on the server. The file-system service still confines to a single root; several roots later means a root list and a "which folder holds this URI" resolver.

A document outside the root has no workspace URI and is not announced, which is the same boundary the explorer already shows as "cwd is outside file_root".

### 7. Resource routes move under the API namespace and lose the gate

```
{base}/ext/<dir>/<path>                  ->  {base}/api/vscode/ext/<dir>/<path>
{base}/ext-host/extensionHostWorkerMain.js -> {base}/api/vscode/ext-host/extensionHostWorkerMain.js
mounted only with the opt-in             ->  mounted always
```

Confinement is unchanged: canonicalized inside the configured extensions directory, installed extension directories only, `Cache-Control: private`, behind ttyx's authentication. `$asBrowserUri` mints the new prefix. The worker's credential fetch keys off the origin, not the path, so the worker keeps working. Moving under the API namespace also ends the arrangement where `/ext/*path` sits permanently in front of the static catch-all.

The runtime addresses an extension by its **absolute** path: its URI transformer maps `file:` to `vscode-remote://<authority><fsPath>`, so a scanned `extensionLocation.path` is `/…/extensions/<directory>`, not `/<directory>`. The route is keyed by the directory under the extensions root, so `$asBrowserUri` takes that root as an option and strips it before minting the URL; the app reads it from `extensionsDir` on `/api/vscode/status`.

The route serves two roots — the configured extensions directory and the runtime package's built-in extensions directory — and the path says which one it addresses:

```
{base}/api/vscode/ext/$GLOBAL/<extension directory>/<path>
{base}/api/vscode/ext/$BUILTIN/<extension directory>/<path>
```

The marker is what tells the two apart: the built-ins live in the runtime package, so a directory name alone cannot say where its files are. A path that names no marker keeps addressing the extensions directory, which is where the route was keyed before. Each root keeps the confinement it had — an installed extension directory only, and the resolved file inside the canonical root — so naming the built-in root admits the runtime's own extensions and nothing else. The app reads both roots from `/api/vscode/status` (`extensionsDir` and `builtinExtensionsDir`) and passes them to `$asBrowserUri` and to the dialog, so a path under either root is minted with its marker.

The scan addresses its extensions the same way, so that the marker is the only form a client has to handle: the Rust route replaces each absolute location with the marker of the root it lies under and the path beneath it, and a location no root holds keeps the path the runtime reported. The worker kind fetches its code through the resource route, so it keeps the marker — prefixed with the slash a URI that carries an authority requires (decision 10) — and the node kind `require`s the extension's code from the disk, so it resolves the marker back into the absolute path through the roots the status reported (`packages/extension-host/src/services/roots.ts`).

### 8. Lifecycle follows the scan and the server, and a stopped server ends nothing

Bootstrap runs when the opt-in is on and a scan succeeds. Every session ends when the opt-in is turned off, the extensions are re-synced, or the VS Code server restarts; a re-sync ends the sessions and bootstraps again. An ended session takes only itself down.

A server that merely stops ends nothing. The browser-kind worker runs in the page and its main-thread calls are answered in the page, so the extensions it activated keep working — the keys they take, the commands they registered, the entries they showed. What the host cannot answer while the server is down fails on its own: extension code and storage it has not fetched yet, and every file access, since ttyx's file API is the server's. A restart is a new server identity, so the app ends the running session and bootstraps again from a fresh scan.

*Alternative considered:* ending the session when the server stops, as a node session must (rejected — a node session's transport is the server's socket and dies with it; the worker's transport is a page worker, and ending it takes working extensions away for nothing).

### 9. The dialog reads the same scan

A new Extensions section renders two tabs from the fetched scan and the partition: browser and node. The browser tab lists what the worker was initialized with; the node tab lists the installed extensions no app host runs. Rows show the name or identifier, publisher, version and resolved kind; an extension that resolves to no kind is listed with the reason `resolveHostKind` gives. A failed scan renders as unavailable, never as an empty list.

The requirement enumerating the dialog's sections is being modified concurrently by `add-general-settings-section`; this change adds the section's own requirement and leaves that enumeration alone, so whoever syncs the specs folds "Extensions" into the list once.

### 10. The session authors what the runtime dereferences as it starts

The scan no longer carries the runtime's environment (decision 3), so two things the runtime reads while it starts are the session's to author:

- **Storage homes.** `ExtensionStoragePaths` joins the workspace id onto `environment.workspaceStorageHome` and an extension id onto `environment.globalStorageHome` while the extension host is being constructed, and a session that leaves either out fails every activation. Both are authored inside the folder the host serves — `.ttyx/extension-host/workspace-storage` and `.ttyx/extension-host/global-storage`, beside the logs location — so the host's own file access, which is confined to that folder, creates and reads them.
- **Joinable extension locations.** The runtime joins an extension's entry point onto `extensionLocation` as it activates it, and a URI that carries an authority must have a path that begins with a slash. The scan addresses an extension by root marker (`$GLOBAL/<directory>`), so the session prefixes the slash before handing a description to the runtime; the marker is untouched, so `$asBrowserUri` and the resource route still address the same root.

*Alternatives considered:* keeping the runtime's environment in the scan response (rejected — decision 3: those paths describe the server, and a browser worker has no use for them); having the scan route emit absolute paths instead of markers (rejected — the marker is what tells the two roots apart, and the node kind resolves it back through the status roots).

## Risks / Trade-offs

- **The default file root is `$HOME`** → an extension host initialized against it sees a very large workspace, and anything that scans or watches at activation pays for it. Mitigation: the operator sets an explicit file root; the choice is recorded here so it is not discovered in production.
- **Two hosts double the per-session state** → a document change must reach both mirrors, and a command must run in the session that registered it. Mitigation: stateful services are built per session by construction, and shared ports are stateless.
- **Node-kind extensions can read the real filesystem** in the runtime process regardless of the host's confinement → that kind's confinement is advisory. Mitigation: accepted, unchanged from the existing node kind; only operator-installed extensions are hosted.
- **Ungated resources widen what an authenticated session can read** → extension code is readable with the host opt-in off, including whatever sits in the default extensions directory when none is configured. Mitigation: authentication and confinement are unchanged, and the exposure is limited to extensions the operator installed.
- **A stale scan after an install that bypasses re-sync** → sessions keep the old extension set. Mitigation: re-sync is the supported path and triggers a re-bootstrap; a status poll is not treated as an install signal.
- **A wildcard route under the existing `/api/vscode` nest could shadow `GET /extensions` or `POST /extensions/sync`** → Mitigation: the resource route requires a directory segment plus a path, and a test asserts both existing routes still answer.
- **A node-kind extension runs nowhere in the app** → an operator who installs an extension that ships no `browser` entry point sees it listed in the dialog while no host runs it. Mitigation: the dialog keeps both tabs and shows the kind each extension resolves to, so the list and what is hosted cannot be confused.
- **Each bootstrap opens a management connection** → frequent re-bootstraps cost a handshake each. Mitigation: bootstraps are tied to opt-in, server and sync events, not to polling.
- **A session outlives the server that loaded it** → the extensions keep running with the code the stopped server served, and every call that needs the server fails while it is down. Mitigation: a restart or a re-sync ends the session and bootstraps again, and the host reports whatever its ports fail with.

## Migration Plan

Additive, with no data migration:

1. The bootstrap, the scan route and the dialog section land behind the existing `--browser-extension-host` flag for hosting; the resource routes move path and lose the gate in the same change, since the host mints the new URLs.
2. With the flag off, no session attaches and the dialog reports the list as unavailable only when the scan cannot be obtained; nothing about the existing language session changes.
3. Rollback is disabling the flag and, if needed, reverting the route paths; the host persists no state.

## Open Questions

- ~~Which display fields the runtime's scan descriptions actually carry~~ **Resolved against a live scan:** the scanner spreads the whole manifest into each description, so `displayName`, `publisher`, `icon`, `description`, `name` and `version` are all present when the manifest declares them. No `package.json` fallback is needed; a row reads them from the scan, and an icon URL is minted from `extensionLocation` plus the manifest's relative `icon` through the resource route.
- Whether the launcher's scan route should cache its answer, and for how long. The bootstrap scans once per lifecycle event today, so a cache is an optimization, not a requirement.
- How the app learns that a re-sync happened — polling the supervisor's status or an explicit signal from the sync response. Either satisfies the requirement; the choice affects only the app's wiring.
