# Proposal

## Why

ttyx cannot host VS Code extensions through its existing Monaco/LSP integration. It needs a local VS Code server runtime, but using the entire external Hermes server would bring unrelated services and require a sibling checkout at runtime; importing its already-built server bundle gives ttyx ownership of the extension-hosting backend without adopting Hermes's application stack.

## What Changes

- **Import the built runtime into ttyx**: copy the contents of `/mnt/nas/projects/core/packages/core-node/lib/server/` into `packages/vscode/lib/`, preserving the compiled JavaScript, source maps, NLS files, and nested subprocess entries. This is a built-artifact migration, not an upstream VS Code source rebuild or a migration of Hermes's Express CLI.
- **Make the imported package runnable independently**: add companion product/package metadata, NLS resources, runtime dependencies, source provenance, and applicable license notices. After import and dependency installation, running ttyx must not require the `core` checkout or its `node_modules`.
- **Minimal Node launcher**: a ttyx-owned launcher loads the copied server API, binds a loopback HTTP/WebSocket server, exposes readiness, and invokes the existing extension CLI for `.vsix` installation and inventory. It supplies a no-op for the bundle's required Hermes initialization hook, without Hermes plugins, configuration services, or web-workbench assets.
- **Rust-owned lifecycle and management API**: Rust starts and supervises the local launcher, reports startup/readiness/failure state, handles bounded crash recovery and shutdown, and exposes authenticated status, inventory, re-sync, and restart endpoints.
- **Configured `.vsix` directory**: install regular `.vsix` files deterministically before server start, report individual failures, and keep the rest of ttyx available.
- **Opt-in, development deployment only**: activation remains explicit through `--vscode-server`, now accepting the local package or launcher. Node remains host-provided; Docker and desktop bundling are deferred.

Non-goals: importing the full Hermes application or build system, rebuilding VS Code from source, migrating built-in extension packages, embedding a VS Code client, adding a reverse proxy, bridging extensions into Monaco, marketplace installation endpoints, and HTTP `.vsix` uploads. Installation and server readiness do not imply extension activation: activation requires a compatible VS Code client connection, which remains a later change.

No breaking changes: with `--vscode-server` unset, ttyx behaves as today.

## Capabilities

### New Capabilities

- `vscode-extension-server`: a ttyx-owned VS Code runtime, backend lifecycle, configured `.vsix` installation, and management API, independent of the external Hermes checkout at runtime.

### Modified Capabilities

(none)

## Impact

- **`packages/vscode/`**: new Node workspace package with `lib/` containing the imported runtime, a minimal launcher, parent metadata/NLS resources, runtime dependency manifest, provenance, notices, and package-local tests. Existing `packages/*` workspace discovery already includes this package.
- **`src/vscode/`**: new Rust manager, spawn/readiness supervision, extension CLI integration, and HTTP handlers, following existing agent/LSP child-process patterns.
- **`src/lib.rs` / `src/config.rs`**: manager state, authenticated routes, shutdown wiring, and opt-in flags; update all `Config` and `AppState` fixtures, including the desktop's disabled defaults.
- **Dependencies and tooling**: add Node runtime dependencies and lockfile entries needed by the imported bundle, including native modules where required; do not copy Hermes workspace dependencies or its `node_modules`. No new Rust dependency is planned for the small readiness probe.
- **External source boundary**: `core` is used only to import the initial built snapshot. Preserve its product metadata and record the observed runtime version, source revision, and file hashes rather than inferring the version from a branch name.
- **No frontend, Docker runtime, or desktop packaging changes** in this change. The local unauthenticated loopback listener retains the existing development-only host trust boundary.
