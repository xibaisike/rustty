# Tasks

## 1. Scan route and Rust API

- [x] 1.1 Extract the pipe's scan — management connection, control handshake, environment data and `remoteExtensionsScanner` calls — into one function both the pipe session and a route can call, and verify `packages/vscode`'s tests pass and a pipe session still reaches the initialized state against the shipped runtime
- [x] 1.2 Add a scan route on the launcher's own HTTP server answering `{ authority, environment, extensions }` from that function, and verify a test asserts the payload shape and that no extension-host connection is opened
- [x] 1.3 Add an authenticated Rust route under `/api/vscode` that proxies the launcher's scan route, and verify `cargo test` covers a running server returning descriptions, a not-configured or stopped server reporting a reason without scanning, and an unauthenticated request being rejected
- [x] 1.4 Document the scan route and its payload in `packages/vscode/EXTENSION-HOST-METADATA.md` and verify the documented path matches the Rust route

## 2. Extension resource routes

- [x] 2.1 Move the extension-resource and worker-bundle routes under the API namespace and mount them without the browser extension-host gate, and verify `cargo test` covers serving with the opt-in off alongside the existing traversal, symlink-escape, non-installed-directory and unauthenticated refusals
- [x] 2.2 Verify the existing `GET /extensions` and `POST /extensions/sync` routes still answer with the wildcard resource route mounted, by asserting both in `cargo test`
- [x] 2.3 Update `$asBrowserUri` to mint the new prefix and verify unit tests cover the mapping and the `file:` rejection

## 3. Bootstrap module

- [x] 3.1 Create `packages/vscode/browser` with a browser-targeted TypeScript configuration and an export subpath the app imports, and verify both the package's and the app's `typecheck` pass with the app depending on it
- [x] 3.2 Implement the scan fetch and the kind partition through `resolveHostKind` with no override, and verify unit tests cover a worker-only set, a node-only set, both kinds, and an extension that resolves to no kind
- [x] 3.3 Implement per-session wiring — worker or node session, its own registry, editor mirror and command registry over the shared injected ports, initialization data authored from the fetched scan and the folder list — and verify unit tests assert each host is initialized with only its partition and that a document change reaches both mirrors
- [x] 3.4 Implement the node session's pipe-scan cross-check that compares authority and environment with the fetched scan, records a mismatch and keeps the fetched values, and verify a unit test covers a mismatching pipe scan
- [x] 3.5 Implement the lifecycle — bootstrap on opt-in plus a successful scan, end every session on opt-in off, server stop or restart, or a failed scan, and re-bootstrap after a re-sync — and verify tests cover each trigger and that an ended session leaves the rest of the app working (the server-stop trigger is superseded by section 10)
- [x] 3.6 Implement workspace-folder authoring from ttyx's configured file root with the root's real path in the URI, and verify a test asserts a document outside the root is not announced to the extension host
- [x] 3.7 Document the bootstrap's inputs, its partition rule and its lifecycle in `packages/vscode/browser/README.md` and verify the documented inputs match what the app injects

## 4. App wiring

- [x] 4.1 Wire the bootstrap in `packages/app` with the existing ports and the server's opt-in flag, and verify the app's tests pass and that no session attaches while the flag is off
- [x] 4.2 Verify both kinds attach against a running ttyx server with one installed extension per kind, by running the app's bootstrap and asserting each host acknowledges its initialization data

## 5. Settings dialog

- [x] 5.1 Add the Extensions section with browser and node tabs rendering the fetched scan's partition, and verify a component test asserts each tab lists only the extensions resolved to its kind
- [x] 5.2 Render an extension that resolves to no kind with its reason, and the unavailable state when the scan cannot be obtained, and verify component tests cover both
- [x] 5.3 Verify which display fields the scan's descriptions carry and render a row's name and icon from them; the scanner spreads the whole manifest into each description, so the `package.json` fallback the task originally conditioned on never applies (design, open question 1) — verify a row renders the display name and the icon URL the resource route serves, and that no second read is made
- [x] 5.4 Verify the section lists exactly the extensions the running hosts were initialized with, by asserting it renders from the same scan the bootstrap used

## 6. Integration checks

- [x] 6.1 Verify the existing extension-backed language session behaves as before with the browser extension host both on and off
- [x] 6.2 Verify an extension-host failure in either kind ends only its own session and leaves terminals, files and other sessions working

## 7. Extension roots in the resource path

- [x] 7.1 Name the two roots a resource path can address — the configured extensions directory (`$GLOBAL`) and the runtime package's built-in extensions directory (`$BUILTIN`) — and parse the marker into the absolute root the route serves from, keeping each root's confinement, and verify `cargo test` covers both roots and the refusals that leave them
- [x] 7.2 Report the built-in extensions directory on `/api/vscode/status` and mint the marker in `$asBrowserUri` and in the dialog's icon URLs, and verify the unit tests cover a path under either root
- [x] 7.3 Update the design and the spec delta for the two roots and the marker that names them

## 8. The rooted scan

- [x] 8.1 Address each scanned extension under the root it lives in — `$GLOBAL` for the configured extensions directory, `$BUILTIN` for the runtime package's built-in extensions directory — and verify `cargo test vscode::scan` covers both roots and a location no root holds
- [x] 8.2 Resolve the scan's root markers back into the absolute paths for the node kind, which loads an extension's code from the disk, and verify the browser tests assert the node kind's absolute path and the worker kind's marker
- [x] 8.3 Drop the runtime's environment data from ttyx's scan response, keeping the authority and the extensions alone, and verify `cargo test` and the browser tests assert the reduced payload
- [x] 8.4 Update the design, the spec delta and the documentation for the rooted scan and the reduced payload

## 9. The app hosts the browser kind only

- [x] 9.1 Have `startAppExtensionHosts` read `/api/vscode/scan-extensions` and keep only the descriptions that ship a `browser` entry point, and verify tests cover a scan holding both kinds starting only the browser worker and a scan with no browser entry point starting nothing
- [x] 9.2 Start the browser-kind worker from that filtered list alone — no node session and no socket — and verify the worker acknowledges its initialization data against a running ttyx server
- [x] 9.3 Keep the dialog's two tabs on the full scan, and verify component tests assert the browser tab matches the worker's list and the node tab lists the extensions the app does not host
- [x] 9.4 Update `packages/vscode/browser/README.md`, the design and the spec deltas for browser-kind-only hosting

## 10. The browser worker survives a stopped server

- [x] 10.1 Stop ending the sessions when the VS Code server stops — keep the browser-kind worker running and let the calls that need the server fail on their own — and verify a test asserts a stopped server ends no session while the opt-in stays on
- [x] 10.2 Keep ending every session and bootstrapping again when the server restarts or the extensions are re-synced, and verify tests cover both
- [x] 10.3 Update `packages/vscode/browser/README.md`, the design and the spec delta for the lifecycle

## Workflow follow-up

- Tasks 3.4 (the node pipe cross-check), 4.2 (both kinds attach) and 8.2 (the node kind's marker resolution) no longer describe what the app does; revisit them when section 9 is implemented.
- Archive the change after the project's review requirements are satisfied.
- Verify the archived result.
- `add-browser-extension-host` stays unarchived; when the `app-settings` section enumeration is next synced, fold the Extensions section into that list.
