# Tasks

## 1. Shared protocol package and host package scaffold

- [x] 1.1 Create `packages/extension-host` as a pnpm workspace package (browser-targeted TypeScript, no node builtins, vitest, biome-clean) and verify `pnpm install`, its `typecheck` and an empty `vitest run` all succeed
- [x] 1.2 Move `nids.ts`, `rpc.ts`, `wire.ts` and `channel.ts` out of `packages/vscode/server/relay/` into a shared browser-safe package, update the relay's imports, and verify `packages/vscode`'s `npm run build` and `npm test` pass with no behavior change
- [x] 1.3 Extend the identifier drift guard so it asserts the `createProxyIdentifier` order of both the node bundle and `extensionHostWorkerMain.js`, and verify it passes as shipped and fails when one entry in the table is reordered
- [x] 1.4 Verify the shared package bundles for the browser with no node builtin imports, by building a host-core bundle that imports it and asserting the output resolves none

## 2. Host core: call protocol, service registry, initialization data

- [x] 2.1 Implement the host side of the proxy-identifier call protocol with the runtime's reply kinds (empty, buffer, JSON, JSON-with-buffers, error) and cancellation, and verify unit tests cover each reply kind and a cancelled call that delivers no late result
- [x] 2.2 Implement the service registry that declares each service's methods and which return values, and verify unit tests cover dispatch to an implemented method and the absent-service path
- [x] 2.3 Implement the unsupported-call policy — error reply naming service and method for value-returning calls, empty reply plus a record for void calls — and verify unit tests assert an extension-visible rejection for a value-returning call and no rejection for a void call
- [x] 2.4 Implement the record of unimplemented calls that separates known-unsupported methods from never-seen methods (drift), and verify a unit test shows a method absent from the service table recorded as drift
- [x] 2.5 Implement the initialization data the host authors — the `initData` payload (workspace, environment, remote, telemetry, logs, scanned extension descriptions), the `$initializeWorkspace` workspace, the `$initializeConfiguration` configuration model and the opening `$acceptDocumentsAndEditorsDelta` document set — and record the performance marks the extension host reports through `$setPerformanceMarks`; verify a unit test asserts each payload's shape as the bundles read it, including extension identifiers, locations, activation events and contributions
- [x] 2.6 Implement host session lifecycle behind an opt-in setting, and verify that with the setting off no extension-host session starts and the existing language session is unaffected
- [x] 2.7 Document the host core's service table and unsupported-call policy in `packages/extension-host/README.md` and verify the documented policy matches the implemented behavior in 2.3

## 3. Worker-kind attachment

- [x] 3.1 Implement the worker transport adapter that sends a single initialization message with its port map, accepts the worker-created port as the transport, and drives readiness → initialization data → acknowledgement, and verify a fake-worker test asserts that ordering and that no frames are sent before initialization
- [x] 3.2 Implement termination as a protocol message over the port, and verify a test that a terminated worker session ends without affecting another live session
- [x] 3.3 Implement kind resolution from `extensionKind` and available entry points with an explicit override, and verify tests cover a `browser` entry, a `main` entry, an extension with no usable entry point reported as not hosted, and the override forcing the other kind
- [x] 3.4 Implement worker failure handling so an unexpected worker exit ends only its session with a reported reason, and verify a test that terminals, files and a second session keep working after the exit
- [x] 3.5 Verify the shipped `extensionHostWorkerMain.js` reaches the initialized state against the host core with no extension installed, by running the worker in a headless browser and asserting the acknowledgement frame
- [x] 3.6 Implement the worker the host mints — a module worker that sets the runtime's NLS and file-root globals and a `window` shim before it imports the bundle — and post the initialization message only once the bundle has handed back its port, and verify unit tests cover the prelude and the initialization-after-port order

## 4. Extension resource serving

- [x] 4.1 Add an authenticated Rust route under the base path that serves extension code and the worker bundle, confined by canonicalized path to the configured extensions directory and to installed extension directories, answering `Cache-Control: private`, and verify `cargo test` covers traversal, a symlink escaping the directory, an unauthenticated request and a non-installed directory
- [x] 4.2 Implement `$asBrowserUri` in the host as a pure rewrite from a host-minted `vscode-remote:` URI to a base-path URL relative to the extension root, rejecting `file:` URIs, and verify unit tests cover both the mapping and the rejection
- [x] 4.3 Verify the worker kind can fetch its own extension code through the route with ttyx's session attached; if the browser does not attach credentials for the worker's requests, add a credential-carrying fetch shim in the worker adapter and verify the fetch succeeds through it
- [x] 4.4 Update `packages/vscode/EXTENSION-HOST-METADATA.md` with the resource route and its confinement rules, and verify the documented path shape matches the URL the host mints in 4.2

## 5. Node-kind attachment

- [x] 5.1 Implement the server-side pipe that opens the runtime's management and extension-host connections, performs the control handshake and the extension scan, and forwards the extension-host call leg as raw bytes, and verify against the shipped runtime that a session reaches the initialized state and one call round-trips
- [x] 5.2 Add an authenticated binary WebSocket route in Rust bridged to the pipe listener, and verify `cargo test` plus a manual run show an unauthenticated upgrade rejected and authenticated binary frames forwarded byte for byte
- [x] 5.3 Implement the browser node adapter over that route, with the browser host authoring the initialization data, and verify a test asserts handshake ordering and that the runtime acknowledges the initialization data before any extension-host call
- [x] 5.4 Verify that the forwarded leg connects only to the configured local runtime address, by asserting the pipe's connect target in a test
- [x] 5.5 Verify that a closed forwarded leg ends only that session with a reported reason and leaves other sessions working
- [x] 5.6 Verify the node kind hosts an extension that declares a `main` entry point, by running a minimal installed extension and asserting its activation call reaches the host

## 6. Editor-backed services

- [x] 6.1 Implement the document and text-editor services against Monaco (open/change/save deltas, applied edits, selections, visible ranges, reveal, decorations) and verify tests assert an extension edit is reflected in the editor's content and in the extension's view of it
- [x] 6.2 Implement the configuration service over ttyx's configuration model, and verify a test that a value written by an extension is returned by a later read
- [x] 6.3 Implement the file-system service through ttyx's file access confined to the workspace, and verify tests cover read, write, list, create and delete against a temporary workspace
- [x] 6.4 Implement the clipboard service, and verify a test that text written and then read back is identical
- [x] 6.5 Implement the window services (messages, quick pick, input) and the status-bar service, and verify tests cover each call's answer and the status-bar entry lifecycle
- [x] 6.6 Implement the output-channel, editor-tab and storage services, and verify tests cover channel creation and append, tab state, and storage round-trips
- [x] 6.7 Document which `MainThread*` services the host implements and which answer unsupported errors, in `packages/extension-host/README.md`, and verify the document matches the service table

## 7. Commands and activation

- [x] 7.1 Implement the command service (register, unregister, list, execute) so a command an extension registered runs in the extension host and its result reaches the caller, and verify a test covers the contributed-command round trip
- [x] 7.2 Implement explicit failure for commands the host does not implement, and verify a test that the call rejects with an error naming the command
- [x] 7.3 Implement `onCommand` activation before execution and the configuration and performance-mark answers startup activation depends on, and verify a test that an extension declaring `onCommand` for a command is activated before that command executes
- [x] 7.4 Verify an installed extension declaring `onStartupFinished` activates without the host sending an activation call, by observing its activation in a running session

## 8. Unsupported-policy spike and acceptance

- [x] 8.1 Run VSCodeVim in the worker kind and in the node kind with the unsupported-call policy enabled, and verify it activates and drives the editor in both, recording every unimplemented call the run produced
- [x] 8.2 Review the 8.1 record for any call whose rejection destabilizes the extension host, list any that must be answered as explicit implemented no-ops with a comment, and verify the session no longer ends unexpectedly after the change
- [x] 8.3 Verify an extension-host failure in either kind leaves ttyx's terminals, files and other sessions working, by ending a session mid-run and observing the rest of the application
- [x] 8.4 Verify the existing extension-backed language session still behaves exactly as before this change, with the host both enabled and disabled

## Workflow follow-up

- Archive the change after the project's review requirements are satisfied.
- Verify the archived result.
