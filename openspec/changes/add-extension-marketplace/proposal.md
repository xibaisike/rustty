# Proposal

## Why

ttyx can host extensions but an operator has no way to get one: installing still means copying a `.vsix` into a server directory by hand, and removing has no path at all. The gallery was an explicit non-goal of both earlier changes, so nothing browses, installs or removes an extension from inside the app. Now that the app hosts the browser kind and lists what is installed, users need to find extensions and install or remove them without leaving the app.

## What Changes

- **A gallery backed by Open VSX**: the app searches and pages through the Open VSX registry through an authenticated server surface. The registry's base URL is configurable, defaulting to `https://open-vsx.org`.
- **One-click install**: an install by identifier runs through the running runtime's extension-management channel — the management connection the scan already opens — so the runtime downloads and installs the extension itself. No server restart, no `.vsix` directory, and no new HTTP client in the Rust server. An extension's declared dependencies are resolved from registry manifests and installed first.
- **One-click remove**: removal by identifier runs through the same channel. The runtime refuses to remove an extension another installed extension depends on, and that refusal is reported on the row rather than swallowed.
- **Updates**: a row offers the same install action when the registry's latest version is newer than the installed one.
- **Settings → Extensions**: the section presents the installed list and the marketplace as two views; the installed list keeps its current behavior.
- **Re-bootstrap after a mutation**: the app re-bootstraps its extension hosts from a fresh scan once an install or removal completes.
- **Fetch confinement**: the server downloads only from the configured registry host.
- **A curated catalog**: Settings → Extensions → Marketplace gains a 兼容插件 tab whose list is `packages/vscode/extension.json` — the extensions ttyx is known to run, each installable and removable by identifier. A catalog row reports the declared engine range as text only; install resolves to the registry's latest version.

## Capabilities

### New Capabilities

- `extension-marketplace`: listing the extensions ttyx is known to run from a curated catalog and browsing a registry's gallery, and installing, updating and removing extensions by identifier in a single action.

### Modified Capabilities

- `vscode-extension-server`: authenticated endpoints for gallery search and detail, and for installing and removing an extension by identifier, each gated on a running server.
- `app-settings`: the Extensions section gains the marketplace view beside the installed list. This change does not restate the requirement that enumerates the dialog's sections, which `add-general-settings-section` modifies concurrently.

## Non-goals

- The VS Code Marketplace, and the runtime's own gallery client — it is unconfigured, its `product.json` is hash-pinned, and Open VSX does not answer the query protocol it speaks.
- Verifying extension signatures. The runtime's verifier is unavailable in this build, so gallery installs are unverified code, exactly as the operator's local `.vsix` installs are today.
- Extension packs, pre-release channels, target-platform-specific builds, and enabling or disabling an installed extension.
- Changing the operator `.vsix` directory or the CLI install path that serves it.
- Hosting node-kind extensions in the app.

## Impact

- **`packages/vscode`**: the curated catalog `extension.json` and an `./extension.json` export so the app imports it as JSON.
- **`packages/vscode/server`**: launcher routes for the gallery proxy and for install and removal over the management connection, with their tests.
- **Rust server**: authenticated proxies under `/api/vscode`, a registry configuration flag with a documented default, and URL confinement. No new crate.
- **`packages/app`**: the marketplace view in the Extensions section, a typed client for the new routes, and an explicit re-bootstrap after a mutation.
- **Runtime**: unchanged. The extension-management channel already exists, and VS Code 1.151.0 keeps enforcing `engines.vscode` at install time.
- **Deployment**: the server needs outbound HTTPS to the registry, and an installed browser-kind extension runs in the page origin with ttyx's session when the extension-host opt-in is on.
