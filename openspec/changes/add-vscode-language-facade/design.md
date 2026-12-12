# Design

## Context

See `proposal.md` for motivation and the capability spec for observable behavior. Discovery established the following constraints:

- The imported runtime (`packages/vscode/lib/server-main.js`) is the upstream remote-extension-agent server: it exposes a management connection, one extension-host connection per client, and the workbench RPC channels over them. It exposes no LSP endpoint. Language servers are started by extensions inside the extension host process (`extensionHostProcess.js`) and speak LSP over private stdio pipes.
- The extension host process is spawned on demand when a client connects. In upstream VS Code the client supplies the extension host's startup data (workspace folders, trust, open documents, configuration) and evaluates `workspaceContains:*` activation events using its file search. Both steps are now traced against this patched bundle; see "Bootstrap spike report" below.
- `rust-lang.rust-analyzer` 0.3.2836 is the installed extension. It declares `untrustedWorkspaces.supported: false`, has no dependency on built-in extensions, contributes the `rust` language, and activates only on `workspaceContains:Cargo.toml`-style events. It reads `rust-analyzer.*` settings, not LSP initialization options.
- ttyx's own language-server path is `packages/app/src/lsp/sessionManager.ts` → `/ws/lsp?preset=&path=` → `src/lsp/ws.rs`, which spawns a registry child and bridges framed stdio (`src/lsp/bridge.rs`). The browser wire protocol is pinned: `ready`/`error`/`exit` control frames plus bare JSON-RPC text frames.
- The app picks a server through `LspCatalogModel.lookup`: the first catalog entry claiming the file's extension wins, in server order. `useLspDocument` then requires the entry to be detected and enabled.
- The Monaco client (`packages/ui-kit/src/monaco/lsp/`) consumes completion, hover, signature help, definition, references, formatting, document symbols, and `publishDiagnostics`. It sends full document text on open and on change.
- The VS Code server child is spawned in `src/vscode/process.rs` without PATH augmentation, unlike registry children (`src/lsp/bridge.rs`).
- rust-analyzer returns no results for files on the NAS mount used for development (`packages/vscode/EXTENSION-HOST-METADATA.md`, section 8).
- The imported runtime resolves `../product.json`, `../package.json`, and `../web` relative to `lib/`, and `packages/vscode/tests/runtime.test.mjs` asserts those root-relative paths together with `runtime-manifest.json`; moving `lib/` would rewrite the imported snapshot's recorded provenance.
- `src/config.rs` resolves a package directory to `<dir>/server.mjs`, and `src/vscode/process.rs` starts the child in the launcher's parent directory.
- `tauri/src/main.rs` builds the desktop `Config` with `vscode_server: None`. `bundled_path(app, name, repo_relative)` already prefers a bundled resource and falls back to the repository path in development, and `tauri/tauri.conf.json` bundles only `build-in/catalog` and `config.json`.
- The package's installed dependencies (about 96 MB) include native modules (`node-pty`, `@parcel/watcher`, `@vscode/spdlog`, `kerberos`, `@vscode/ripgrep`) that must match the target platform and the host Node ABI.

## Goals / Non-Goals

**Goals:**

- Serve language features from installed extensions to the existing Monaco editor without changing the browser's socket wire protocol.
- Keep version-specific knowledge of the VS Code runtime inside `packages/vscode`, the package replaced together with the runtime snapshot.
- Keep ttyx's existing registry path working unchanged when the VS Code backend is off, unavailable, or disabled.
- Fail soft: a broken backend leaves terminals, files, and registry sessions working.

**Non-Goals:**

- Running the VS Code web workbench or reimplementing its UI services.
- Supporting features the Monaco client does not consume.
- A settings interface, trust prompts, or marketplace installation.
- Sharing one extension host between workspace roots.

## Decisions

### 1. A ttyx-owned relay acts as the VS Code client, in Node, beside the server

```
 browser (wire unchanged)        ttyx server (Rust)                 packages/vscode (Node)
+--------------------+    +--------------------+   +--------------------------------------------+
| Monaco LspClient   |    | /ws/lsp handler    |   | server/server.mjs                          |
| sessionManager     |<-->| preset = "vscode"  |<->|   + relay: VS Code client                  |
+--------------------+    | relays framed LSP |   |     | management + extension-host connection  |
                          +--------------------+   |     | pushes documents, relays JSON-RPC      |
                                                   |     v                                      |
                                                   |   extension host                          |
                                                   |     + ttyx facade extension (LSP server)    |
                                                   |     + installed extensions                 |
                                                   +--------------------------------------------+
```

The relay is a module of `packages/vscode/server`, started by `server/server.mjs` in server mode and running in the launcher process. It connects to the launcher's own loopback listener as a WebSocket client using the host Node's built-in `WebSocket`.

Alternatives rejected:

- *Browser as client* (`packages/app`): would put version-locked RPC in the browser and change the pinned `/ws/lsp` contract.
- *Reimplementing the workbench language-feature channels*: the facade approach (decision 3) needs only the bootstrap part of the client, so less protocol surface is exposed to runtime upgrades.

### 2. Rust owns the session; the relay is reached over loopback TCP

Rust reserves a loopback port for the relay (default `0`) and passes `--lsp-bind-addr 127.0.0.1:<port>` to the launcher, the same reserve-and-release pattern as `--vscode-server-port`. A new optional `--vscode-lsp-port` flag overrides the port.

For a `vscode` session, `src/lsp/ws.rs` resolves the workspace root, sends the unchanged `ready` frame, opens a TCP connection to the relay, and relays `Content-Length`-framed JSON-RPC using the existing `FrameParser` and `encode_frame`. The child-exit path becomes "relay connection closed"; the `exit` frame's `stderr` field carries the relay's bounded reason text.

The relay's first frame from the editor is a JSON-RPC request `{"jsonrpc":"2.0","id":<n>,"method":"ttyx/session","params":{"root":"<absolute path>"}}`. The relay withholds the result until the session's extension host has started **and** a facade has paired with that root, then answers `{"root":"<path>","folder":{...the vscode-remote URI of the workspace folder...}}`; from then on both directions are relayed verbatim, and notifications are also mirrored into the extension host. A root that is not an absolute path is answered with a JSON-RPC error and the socket closes. When a session ends for any reason the relay sends one notification `{"jsonrpc":"2.0","method":"ttyx/exit","params":{"reason":"<text bounded to 4096 characters>"}}` and then closes, which Rust maps to the `exit` frame. Frames the editor sends before the result are held and relayed in order, never dropped.

Alternatives rejected: a Unix domain socket (no Windows path), and connecting the browser to the relay directly (would bypass ttyx auth and the pinned wire).

### 3. A ttyx-owned facade extension is the LSP server

The facade (`packages/vscode/extensions/ttyx-language-facade/`, id `ttyx.language-facade`, activation event `*`) connects back to the relay and speaks LSP over that socket. It answers requests by opening nothing and instead calling VS Code's built-in provider commands on the document the relay has already pushed into the extension host:

| LSP request | VS Code command |
|---|---|
| `textDocument/completion` | `vscode.executeCompletionItemProvider` |
| `textDocument/hover` | `vscode.executeHoverProvider` |
| `textDocument/signatureHelp` | `vscode.executeSignatureHelpProvider` |
| `textDocument/definition` | `vscode.executeDefinitionProvider` |
| `textDocument/references` | `vscode.executeReferenceProvider` |
| `textDocument/documentSymbol` | `vscode.executeDocumentSymbolProvider` |
| `textDocument/formatting` | `vscode.executeFormatDocumentProvider` |

Diagnostics are pushed: `languages.onDidChangeDiagnostics` plus `languages.getDiagnostics(uri)` are converted to `textDocument/publishDiagnostics`. Results are converted from VS Code types to LSP types; positions need no conversion because both use UTF-16 columns.

The provider commands validate their first argument with `URI.isUri`, so the facade passes the extension host's own `vscode.Uri` taken from `workspace.textDocuments` rather than the editor's URI string, and passes a plain `{line, character}` position, which the host converts to its 1-based wire form itself.

The relay mirrors documents into the extension host under the server's own authority (`vscode-remote://<authority>/<path>`), while the editor addresses them with the `file://` URIs it built itself. Only the path is shared, so the facade identifies a document by its decoded path and publishes diagnostics with the editor's URI string, which is what the Monaco client looks up.

Pairing: each session starts one extension host, and sessions are unique per workspace root. The launcher sets `TTYX_LSP_FACADE` in its own environment, which the extension host inherits. The address is `host:port`, with IPv6 hosts bracketed. The facade's first frame is a `Content-Length`-framed JSON-RPC request `{"jsonrpc":"2.0","id":0,"method":"ttyx/pair","params":{"root":"<workspaceFolderUri>"}}`; a `result` accepts the pairing, an `error` rejects it, and the facade closes the socket without retrying. The relay pairs it with the one session awaiting a facade for that root. A facade whose root matches no pending session is closed.

Alternatives rejected:

- *Launching the language-server binary an extension bundles*: gives nothing beyond the registry path, because the extension's own logic is skipped.
- *Reimplementing the workbench's language-feature proxy channels in the relay*: highest fidelity, but exposes far more version-locked protocol.

### 4. The facade is written by the launcher and installed through the extension CLI

In server mode the launcher writes `ttyx-language-facade-<version>.vsix` (a zip of `extensions/ttyx-language-facade/`, built by `scripts/facade-package.js` with the runtime's existing archive dependency) into `<user-data>/ttyx-facade/`. The Rust manager then installs it through the existing extension CLI with `--force`, before the user's `.vsix` files, only when the inventory does not report the built version. Its install result appears in status alongside the others.

Alternatives rejected: a separate build step that produces a checked-in or manually built package (stale artifacts, an extra manual step before the feature works), and using the built-in extension directory (the previous change deliberately keeps that directory empty, and the server launcher rejects a non-empty one).

### 5. The reserved catalog entry selects the backend; the app falls back in order

When the VS Code server reports running and the facade is installed, `GET /api/lsp/servers` prepends an entry with id `vscode`, a detected status, null initialization options and install hint, and a language map built in Rust from the installed extensions' manifests: each contributed language's file extensions and filenames map to the language id. When several extensions claim one extension, the claim of the extension whose directory sorts first wins.

The entry is first in the list, so it wins ties. The app's lookup changes from "first claimant" to "first claimant that is detected and enabled", so disabling the entry in Settings falls back to the registry preset. The entry is omitted when its language map is empty, because the app's catalog parser rejects an empty map.

Alternatives rejected: a separate query parameter or endpoint for the backend (new wire surface in the browser), and letting registry presets win (would require operators to remove presets to get extension-backed features).

### 6. One session per workspace root, resolved like registry sessions

The workspace root is the nearest ancestor containing any of ttyx's project markers, clamped at the file root: `Cargo.toml`, `package.json`, `pyproject.toml`, `go.mod`, `pom.xml`, `build.gradle`, `Gemfile`, `composer.json`, `mix.exs`, and `.git`. The relay opens that folder as the session's single workspace folder.

Rationale: the browser already merges editors into one session per root, and most language extensions expect the project directory as the workspace. This is a ttyx-defined list, not something the runtime derives; it is recorded here so it can be revised.

### 7. The relay supplies trust and settings

The relay declares the workspace trusted in the extension host's startup data, always. ttyx already gives the same user a shell on the same host, so a trust prompt would add no protection here.

Settings come from `<user-data>/User/settings.json`. The relay reads the file when a session starts and supplies it as the session's configuration; a missing or unparsable file yields defaults and a server log line. Settings are not watched in this version.

### 8. Document content flows from the editor to the extension host

The relay mirrors each session's open documents from `textDocument/didOpen` and `textDocument/didChange` and pushes the content to the extension host the way the workbench does when a model changes, so extensions see unsaved text and nothing is written to disk. `textDocument/didClose` removes the document. ttyx never writes a file for this.

The exact channel calls are confirmed in "Bootstrap spike report" below.

### 9. No reconnection, no auto-restart

The relay does not implement the runtime's reconnection protocol. Any loss of the server, extension host, or facade ends the session: the client gets an exit frame and editors fall back to syntax-only, as for a crashed registry server. A later acquire opens a new session against the current server.

### 10. The toolchain PATH is shared with the VS Code child

`src/vscode/process.rs` sets `PATH` through `augmented_path`, the same seam the registry bridge uses, so the extension host and the tools extensions spawn can find the toolchain.

### 11. ttyx-owned code is grouped by role; the imported runtime stays at the package root

```
packages/vscode/
  package.json, product.json, runtime-manifest.json   imported-runtime metadata (unchanged)
  lib/, web/                                          imported runtime (unchanged)
  server/
    server.mjs              ttyx-owned launcher
    relay/                  VS Code client
    tests/
  extensions/
    ttyx-language-facade/   facade extension source
      tests/
  scripts/
    facade-package.js       .vsix packaging
    tests/
```

The launcher keeps module-relative imports (`../lib/server-main.js`, `../scripts/facade-package.js`, `./relay/index.js`), so no path depends on the working directory. Rust resolves a package directory to `<dir>/server/server.mjs` and keeps the child's working directory at the package root, because `process.rs` derives it from the launcher's parent directory today.

Tests move beside their subjects, so the package test script and the Biome test override both widen to the new locations.

Alternatives rejected:

- *Moving `lib/` under `server/`*: the runtime reads `../product.json`, `../package.json`, and `../web`, and `runtime-manifest.json` records root-relative paths, so the move would rewrite the imported snapshot's provenance and its layout test.
- *One flat `tests/` directory*: three unrelated suites would stay mixed, and the existing `packages/*/tests/**` Biome override would not follow them.

### 12. The desktop shell bundles the package as a resource and defaults to it

`tauri/tauri.conf.json` maps `../packages/vscode` to a `vscode` resource, and `tauri/src/main.rs` sets `vscode_server` through the existing `bundled_path(app, "vscode", "packages/vscode")`, so a packaged build uses the resource and a development build keeps using the repository path. `vscode_node` stays `None`: Node remains host-provided, and a missing Node or resource leaves the backend unavailable without affecting the desktop shell.

The bundled package must stay read-only. The launcher writes the facade `.vsix` and the empty built-in extension directory under the user-data directory, never inside the package. The artifact carries the package's installed dependencies, including native modules, so it has to be produced on the target platform with dependencies rebuilt for the host Node ABI.

Alternatives rejected:

- *Bundling a Node runtime*: roughly another 100 MB and a second update channel for a development-only backend.
- *Bundling only the ttyx-owned sources*: a packaged app could not start the runtime at all.
- *A new Rust flag for the resource directory*: the existing `bundled_path` seam already covers it.

## Risks / Trade-offs

- **The bootstrap handshake was unverified** -> Resolved by the spike: it recorded the exact framing, channel calls and startup-data fields in this document, and showed that activation needs three main-thread services rather than a workbench.
- **`workspaceContains` activation depends on client-side file search** -> Covered by the spike; the relay implements only the channels the spike proves necessary.
- **Pulling features through commands is lossy** -> No semantic tokens (no command exists), no code lenses, and provider metadata such as completion item resolution quality may differ from the workbench. Acceptable for the first-version scope.
- **NAS mount defeats rust-analyzer** -> Spike and verification use a crate on local disk; in-repo verification is not claimed.
- **One extension host per workspace root is expensive** -> Same model as registry sessions today; sessions end when the last editor leaves.
- **Runtime upgrades can change the RPC** -> The relay and its tests live with the runtime snapshot and are replaced with it; the facade uses only the public `vscode` API.
- **Always-trusted workspaces run extension tooling on opened code** -> Accepted: the same user already has shell access through ttyx.
- **Document mirroring bugs show up as wrong or stale results** -> The relay's session tests drive open, change, undo, and close against a fixture extension host.
- **Moving ttyx-owned files breaks path assumptions** -> Every consumer is named in decision 11: the launcher's imports, the facade source the packaging script reads, the co-located tests' imports, `src/config.rs`, `src/vscode/process.rs`, the relay path documented in `src/lsp/relay.rs`, and the documented commands; the reorganization tasks verify each one.
- **The desktop artifact is platform- and ABI-specific** -> It is produced on the target platform with dependencies rebuilt for the host Node ABI; a mismatched native module surfaces as a backend that fails to start, which the desktop shell reports without failing itself.
- **The bundle grows by about 96 MB** -> Accepted for a development-only backend; the README records the size and the reason.

## Bootstrap spike report (task group 1)

A throwaway Node client (`/tmp/ttyx-spike/spike.mjs`, deliberately outside the repository) drove the real runtime in `packages/vscode` (remote-agent 1.103.0, `runtimeDistro 5545a7bc`) against `rust-lang.rust-analyzer` 0.3.2836 and a crate copied to local disk (`/tmp/ttyx-spike/crate`). The runtime was started with `node server.mjs --bind-addr 127.0.0.1:<port> --user-data-dir <data> --extensions-dir <ext> --disable-telemetry --disable-update-check`.

**Verdict: activation does not need a large part of the workbench.** 44 distinct main-thread methods were called across bootstrap, activation and one hover; 41 of them can be no-ops returning `undefined` and 3 need real behavior. The runtime ships no workbench or renderer bundle and none was needed.

### 1. Transport framing

Upgrade, on both connections:

```
GET /?reconnectionToken=<uuid>&skipWebSocketFrames=true HTTP/1.1
Upgrade: websocket
Connection: Upgrade
Sec-WebSocket-Key: <key>

HTTP/1.1 101 Switching Protocols
Upgrade: websocket
Connection: Upgrade
Sec-WebSocket-Accept: <accept>
```

With `skipWebSocketFrames=true` the socket is a raw stream. Bytes that arrive together with the 101 response belong to the protocol stream and must be fed to the reader, exactly as `server.mjs` does with `socket.unshift(head)`.

PersistentProtocol: a 13-byte header `[u8 type][u32BE id][u32BE ack][u32BE dataLength]`. Types: 0 None, 1 Regular, 2 Control, 3 Ack, 5 Disconnect, 6 ReplayRequest, 7 Pause, 8 Resume, 9 KeepAlive.

- Regular ids must be strictly sequential. The receiver silently drops `id <= lastIncoming` and answers a gap with a type 6 ReplayRequest.
- Ack is type 3 with id 0 and ack = last received Regular id.
- KeepAlive is type 9 with id 0 and ack = last received Regular id, every 5000 ms.
- Pause and Resume must be honored: on type 7 the client stops writing and queues, on type 8 it flushes. The extension-host connection sends Pause right after its control handshake, so anything written before Resume has to be queued.

### 2. Control handshake (identical on both connections)

1. client control `{type: "auth", auth, data}`
2. server control `{type: "sign", data, signedData}`
3. client control `{type: "connectionType", signedData, desiredConnectionType, args}`

`desiredConnectionType: 1` (management) is answered with control `{type: "ok"}`. `desiredConnectionType: 2` (extension host) is answered with an empty control message `{}`, then Pause, after which the server hands the raw socket to a forked `bootstrap-fork --type=extensionHost`. The forked extension host builds a **fresh** PersistentProtocol, so ids restart at 0, and it sends Resume itself.

The launcher sets `without-connection-token: true`, so `auth` is not validated and the `sign` step is an unvalidated round trip.

### 3. Management connection

The **first Regular message** must be the serialized client context, a single serialized Object value:

```json
{ "clientId": "renderer", "remoteAuthority": "127.0.0.1:<port>" }
```

The server answers with the channel-layer `[200]` Initialize header.

Channel-layer encoding: a message is `serialize(headerArray)` followed by `serialize(body)`. DataType is 0 undefined, 1 string, 2 Buffer, 3 VSBuffer, 4 array, 5 object (JSON), 6 int; ints use `writeInt32VQL` (0 is a single 0 byte, otherwise 7-bit little-endian groups with a continuation bit). A request header is `[100, id, channelName, name]` with the argument as the body; responses are 201 ok, 202 error or unknown channel, 203 cancel, 204 event.

Channel calls accepted, none failed:

| channel | command | argument | result |
|---|---|---|---|
| `remoteextensionsenvironment` | `getEnvironmentData` | `{remoteAuthority}` | `pid`, `connectionToken`, `appRoot`, `settingsPath`, `mcpResource`, `logsPath`, `extensionHostLogsPath`, `globalStorageHome`, `workspaceStorageHome`, `localHistoryHome`, `userHome`, `os`, `arch`, `marks`, `useHostProxy`, `profiles`; every URI is `vscode-remote://<authority>/...` carrying `$mid: 1` |
| `remoteExtensionsScanner` | `whenExtensionsReady` | none | resolved |
| `remoteExtensionsScanner` | `scanExtensions` | `["en", undefined, undefined, undefined, undefined]` | one extension description for rust-analyzer, `extensionLocation` a `vscode-remote` URI carrying `$mid: 1` |

### 4. Extension-host startup data

`args` on the `connectionType` control message is the extension host's start params; `{language: "en", env: {PATH, HOME}}` was accepted, and the server spreads `env` over its own environment before prepending the remote CLI bin folder to `PATH`.

Bootstrap byte exchange: the extension host sends one Regular message holding the single byte `2` (Ready); the client sends exactly one Regular message whose payload is the JSON `initData`; the extension host answers with one Regular message holding the single byte `1` (Initialized).

Fields accepted, and nothing else was needed:

- top level: `autoStart: true`, `version: "1.103.0"`, `quality: "stable"`, `uiKind: 1`, `logLevel: 3`, `loggers: []`, `logsLocation`, `consoleForward: {includeStack: false, logNative: false}`, `remote: {authority, isRemote: true, connectionData: null}`, `telemetryInfo`, `environment`, `extensions`, `workspace`
- `environment`: `appHost: "desktop"`, `appLanguage: "en"`, `appName`, `appRoot`, `appUriScheme: "vscode"`, `globalStorageHome`, `workspaceStorageHome`, `isExtensionTelemetryLoggingOnly: false`, `useHostProxy: false`
- `extensions`: `activationEvents` (map of lowercased extension id to `string[]`), `allExtensions` (the `scanExtensions` result verbatim), `myExtensions` (array of extension ids)
- `workspace`: `{id, name, transient: false, configuration: null, isUntitled: false}`

Omitted on purpose and verified unnecessary: `commit` and `parentPid` (`product.json` has neither a version nor a commit), `nlsBaseUrl`, `messagePorts`, `environment.extensionDevelopmentLocationURI`, `environment.extensionTestsLocationURI`, `environment.extensionLogLevel`.

Failures and corrections found while spiking; these are the traps the relay has to avoid:

- `configurationScopes` must be an **array of `[key, value]` pairs**, not an object.
- `environment.extensionLogLevel` must be an array of `[identifier, level]` pairs or absent.
- Every URI in `initData` must carry `$mid: 1`; the extension host revives them explicitly.
- A URI whose path begins with `//` and which has no authority makes the host's URI transformer throw inside `RPCProtocol._receiveOneMessage`. That kills the offending message **and every later message on the connection**: no RPC-level ack or reply ever arrives, while transport-level acks keep flowing. The only traces are `MainThreadErrors.$onUnexpectedError` with an empty argument and a stack in `<logsPath>/remoteexthost.log`. The spike hit this by prefixing an already absolute path.
- Positions travelling from the main thread to the extension host are **1-based `{lineNumber, column}`**, not `{line, character}` (`Position.to` in this bundle computes `lineNumber - 1` and `column - 1`). Sending `{line, character}` yields `NaN`, which serializes to `{"line": null, "character": null}` and rust-analyzer rejects the request with `data did not match any variant of untagged enum PositionOrRange`.

### 5. RPC layer and startup calls

A message is `[u8 type][u32BE requestId][payload]`. A request with JSON arguments is `[u8 rpcId][u8 methodLength][method utf8][u32BE argLength][args JSON]` with type 1, or type 2 when the host should append a `CancellationToken` argument. Replies are 5 Acknowledged, 6 Cancel, 7 ReplyOKEmpty, 8 ReplyOKVSBuffer, 9 ReplyOKJSON, 10 ReplyOKJSONWithBuffers, 11 ReplyErrError, 12 ReplyErrEmpty.

The host sends Acknowledged **synchronously** after entering the handler, so an ack proves the payload parsed; a missing ack means the payload was rejected before the handler ran.

Startup calls accepted, all acked, none failed:

| target | method | argument shape |
|---|---|---|
| `ExtHostConfiguration` | `$initializeConfiguration` | `{defaults, policy, application, userLocal, userRemote, workspace, folders: [[uri, model]], configurationScopes: []}`, each model `{contents: {}, keys: [], overrides: [], raw: undefined}` |
| `ExtHostWorkspace` | `$initializeWorkspace` | `({id, name, transient, configuration, isUntitled, folders: [{uri, name, index}]}, trusted = true)` |
| `ExtHostDocumentsAndEditors` | `$acceptDocumentsAndEditorsDelta` | `{addedDocuments: [{uri, lines, EOL, versionId, languageId, isDirty, encoding}], addedEditors: [{id, documentUri, selections, options, visibleRanges, editorPosition}], newActiveEditor}` |
| `ExtHostDocuments` | `$acceptModelChanged` | `(uri, {changes: [{range: {startLineNumber, startColumn, endLineNumber, endColumn}, rangeOffset, rangeLength, text}], versionId, isUndoing, isRedoing}, isDirty)` |

**Finding:** an empty model set does not replicate contributed configuration defaults. An extension that reads a setting it contributes itself and relies on the contributed default gets `undefined`.

### 6. Activation and the hover result

Activation events needed no client-side file search for plain filenames. With `remote.isRemote: true` the host evaluates `workspaceContains:Cargo.toml` with its own local `fsExists` against the folder paths. Only glob variants (`workspaceContains:*/Cargo.toml`) reach `MainThreadWorkspace.$checkExists`, which was called once and answered with a bounded directory walk.

Observed after activation:

- the rust-analyzer server process exists (`.../rust-lang.rust-analyzer-0.3.2836/server/rust-analyzer`)
- 1 hover provider plus 21 other language-feature providers registered
- 56 commands registered (112 registrations and 56 unregistrations during startup)

Hover through the facade-less path returned a result. The client implements `MainThreadCommands.$executeCommand("_executeHoverProvider", [uri, position], retry)`, matches the registered hover selector itself, and calls `ExtHostLanguageFeatures.$provideHover(handle, resource, {lineNumber, column}, null)` with cancellation. The reply carried the crate name, the `pub fn add(a: i32, b: i32) -> i32` signature and the doc comment, with a 1-based range `{startLineNumber: 2, startColumn: 8, endLineNumber: 2, endColumn: 11}`.

`ExtHostCommands.$executeContributedCommand("vscode.executeHoverProvider", uri, {line, character})` also works and routes back through `MainThreadCommands.$executeCommand("_executeHoverProvider", ...)`, so a facade extension can drive the same path through the public API. It returned an empty array in the spike only because it raced rust-analyzer's initial indexing.

### 7. Client-side services activation required

Real behavior needed, 3 methods:

| method | why |
|---|---|
| `MainThreadCommands.$executeCommand` | the `vscode.execute*Provider` bridge; unknown ids may return `undefined`, and the only unknown id seen was `_setContext` |
| `MainThreadLanguageFeatures.$register*` | record handle and document selector so `$executeCommand` can dispatch; 22 distinct register methods plus `$setLanguageConfiguration` |
| `MainThreadWorkspace.$checkExists` | glob `workspaceContains:` activation events |

No-ops returning `undefined` sufficed for the other 41, including `MainThreadCommands.$registerCommand` / `$unregisterCommand` / `$fireCommandActivationEvent`, `MainThreadProgress.*`, `MainThreadLogger.$registerLogger`, `MainThreadOutputService.$register`, `MainThreadStorage.*`, `MainThreadSecretState.*`, `MainThreadTelemetry.$publicLog2`, `MainThreadDocumentContentProviders.$registerTextContentProvider`, `MainThreadFileSystem.$ensureActivation`, `MainThreadFileSystemEventService.$watch`, `MainThreadTask.$registerTaskProvider`, `MainThreadDebugService.$registerDebugTypes`, `MainThreadStatusBar.$disposeEntry`, `MainThreadExtensionService.$setPerformanceMarks` / `$onWillActivateExtension` / `$onDidActivateExtension`, `MainThreadMessageService.$showMessage` and `MainThreadErrors.$onUnexpectedError`.

### 8. Consequences for the design

- Decision 1 stands. The relay is the VS Code client and needs bootstrap plus the three services above, not a workbench.
- Decision 3 stands. The facade can call the built-in provider commands, but the relay must implement `MainThreadCommands.$executeCommand` for the `vscode.execute*Provider` family because the facade cannot reach `ExtHostLanguageFeatures` directly.
- Decision 7 needs one addition: the relay must build a real `defaults` configuration model from the installed extensions' `contributes.configuration`, not an empty model.
- Decision 8 is confirmed. Documents and edits are pushed with `$acceptDocumentsAndEditorsDelta` and `$acceptModelChanged`, and ranges are 1-based `{startLineNumber, startColumn, endLineNumber, endColumn}`.
- New constraints for the relay: never send a URI whose path begins with `//`, and convert editor positions to 1-based `{lineNumber, column}` before calling into the extension host.
- New operational note: an extension-host connection whose RPC payloads are malformed goes silent instead of failing loudly. The relay should surface `<logsPath>/remoteexthost.log` content in the session's exit reason when an RPC times out without an ack.

