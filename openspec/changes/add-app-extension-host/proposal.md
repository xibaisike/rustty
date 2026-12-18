# Proposal

## Why

The extension-host core, both transports, the resource route and the server-side pipe all exist, but nothing in `packages/app` attaches a session: the only place the whole thing is wired together is `examples/exthost-browser`. ttyx itself therefore hosts no extension in either kind, and an operator has no way to see which installed extensions would run in which kind.

## What Changes

- **New `packages/vscode/browser` module**: the bootstrap that mints the worker or opens the node socket, builds a per-session service registry over injected ports, authors the initialization data, partitions extension descriptions by resolved kind, and owns session lifecycle. `packages/app` imports it and injects the ports it already has (editor registry, file access, clipboard, configuration, window, status bar, output, editor tabs, storage).
- **Scan through the runtime protocol**: the launcher exposes the scan it already performs for the pipe — management connection, control handshake, `remoteExtensionsScanner` — as an authenticated route; ttyx's Rust server proxies it and returns `{ authority, extensions }`, addressing every extension under the root it lives in. The app fetches it once per bootstrap and keeps the descriptions that ship a `browser` entry point for hosting; the full scan stays the source of the dialog's list.
- **The browser kind only**: `startAppExtensionHosts` filters the scan to the browser-kind extensions — those that ship a `browser` entry point — and starts the browser-kind worker with that list alone. The app starts no node session, and a node-kind extension is listed but not hosted.
- **Workspace root**: the host is initialized with the server's configured `file_root` as its workspace folder, minted as a real path under the host's remote authority. The bootstrap takes a folder list so several roots can be added later.
- **BREAKING (route gating and paths)**: extension resource routes are no longer mounted only under `--browser-extension-host`, and move under the API namespace. They keep their confinement — canonicalized inside the configured extensions directory, installed extension directories only, `Cache-Control: private`.
- **Settings dialog**: a new Extensions section lists the installed extensions under browser and node tabs, with the reason an extension is not hosted.
- **Extension list source**: the list the dialog shows is the same scan the app filters its browser-kind host from.

## Capabilities

### New Capabilities

None. The behavior belongs to capabilities that already exist.

### Modified Capabilities

- `extension-host`: the app hosts the browser kind from one scan filtered to the extensions that ship a `browser` entry point, and starts no node session; the workspace root comes from ttyx's configured file root; extension resources are served regardless of the browser extension-host opt-in. This capability's base spec still lives in the unarchived change `add-browser-extension-host`, so these deltas are written against that capability path.
- `vscode-extension-server`: a new authenticated endpoint reports the runtime's scanned extension descriptions together with its remote authority, each extension addressed under the root it lives in.
- `app-settings`: the dialog gains an Extensions section listing installed extensions by kind. The requirement that enumerates the dialog's sections is concurrently modified by `add-general-settings-section`; this change adds the section's own requirement and does not restate that enumeration.

## Non-goals

- The extension gallery: browsing, searching and installing from a marketplace.
- Routing keystrokes to an extension's `type` command. The host core has no keybinding service, so which surfaces and keys route to it is a separate editor-integration change; without it, editor-driving extensions run but do not drive typing.
- Multiple workspace roots. The bootstrap accepts a folder list; the file-system service still confines to one root.
- Hosting node-kind extensions in the app: the app starts the browser kind alone.
- Archiving `add-browser-extension-host`, consolidating the relay with the browser host, or moving any `MainThread*` service to the server.

## Impact

- **`packages/vscode`**: a new `browser` module with its own browser-targeted TypeScript configuration and an export subpath the app can import; a scan route on the launcher's own HTTP server; the pipe's scan extracted so both callers share it.
- **Rust server**: a new authenticated route proxying the scan, extension resource routes moved under the API namespace and mounted without the `--browser-extension-host` gate, and their tests updated — including the one asserting nothing is served without the opt-in.
- **`packages/app`**: a dependency on the new module, a bootstrap that injects the existing ports, a `startAppExtensionHosts` that filters the scan to the browser kind and starts the browser-kind worker alone, and a new Extensions section in the settings dialog.
- **`packages/extension-host`**: no behavior change expected; the bootstrap composes what it already exports.
- **Deployment**: with the routes ungated, an authenticated session can read the code of installed extensions — including whatever sits in the default extensions directory when none is configured.
