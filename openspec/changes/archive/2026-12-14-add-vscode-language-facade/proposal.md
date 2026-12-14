# Proposal

## Why

ttyx can now start a local VS Code extension-hosting runtime, but extensions installed into it never reach ttyx's Monaco editor: the installed rust-analyzer extension is registered but never activated. The runtime exposes no LSP endpoint — language servers run privately inside its extension host — and nothing acts as the VS Code client that starts that host and supplies it a workspace. This change connects the two so extensions installed through ttyx's VS Code server provide language features in the existing editor.

## What Changes

- **Headless VS Code client (relay)**: a ttyx-owned Node client inside `packages/vscode` connects to the local runtime the way the VS Code workbench would. For each language session it starts one extension host for the resolved workspace root, declares the workspace trusted, supplies extension settings from the user-data settings file, pushes the editor's open documents and edits, and relays LSP messages between the extension host and ttyx.
- **ttyx-owned facade extension**: a small VS Code extension built from ttyx source and installed through the local extension CLI. It runs inside the extension host, acts as the LSP server, and answers requests by calling VS Code's built-in language-provider commands, so results come from every installed extension that contributes to the document's language.
- **VS Code backend for `/ws/lsp`**: the language-server catalog gains a reserved entry with id `vscode` when the server is running and the facade is installed. The existing `/ws/lsp` socket routes that id to the VS Code backend instead of spawning a registry preset. The browser's wire protocol (`ready`, JSON-RPC, `exit`, `error` frames) is unchanged.
- **Catalog selection**: the VS Code entry is listed first, so it serves the file types it claims. The app's catalog lookup skips entries that are not detected or are disabled, so turning the entry off in Settings falls back to the registry presets.
- **Process environment**: the extension host inherits a `PATH` containing the toolchain directories, matching what ttyx already does for its own language-server children.
- **First-version feature scope**: completion, hover, signature help, definition, references, document symbols, and formatting — the features ttyx's Monaco client supports today — plus diagnostics.
- **Package layout**: `packages/vscode` groups ttyx-owned code by role — `server/` (the launcher and the relay), `extensions/` (one directory per ttyx-owned extension, today `ttyx-language-facade`), and `scripts/` (packaging and build scripts) — with tests co-located beside their subjects. The imported runtime (`lib/`, `web/`, `product.json`, `runtime-manifest.json`) stays at the package root, so the runtime's own `../product.json` and `../web` lookups and the manifest's recorded paths are untouched.
- **Desktop artifact**: the Tauri desktop shell ships `packages/vscode` as a bundled resource and defaults its VS Code launcher to the bundled path. Node stays host-provided, and a missing Node or resource leaves the desktop shell running without the backend.

Non-goals: semantic tokens, rename, code actions, code lenses, inlay hints, and other features ttyx's Monaco client does not yet consume; extension UI (tree views, webviews, commands); a settings UI; shipping the VS Code web workbench; proxying VS Code protocol traffic to the browser; bundling a Node runtime into the desktop app; installing native dependencies at first launch.

Behavior change when `--vscode-server` is configured and running: file types the VS Code entry claims are served by installed extensions instead of registry presets that previously claimed them. The user can restore the previous behavior by disabling the VS Code entry in Settings. Without `--vscode-server`, nothing changes.

## Capabilities

### New Capabilities

- `vscode-language-features`: extension-backed language sessions for ttyx's editor — the reserved catalog entry, workspace and trust handling, the feature and diagnostics behavior served by installed extensions, session failure reporting and cleanup, and installation of ttyx's facade extension.

### Modified Capabilities

(none)

This change extends behavior currently described only in two changes that are not yet archived: the catalog and `/ws/lsp` requirements of `add-lsp-editor-integration` (`lsp-runtime`) and the startup installation behavior of `add-vscode-extension-server`. Neither is a merged main spec, so no main spec is modified here; reconcile them when those changes are archived.

## Impact

- **`packages/vscode/`**: the launcher and the relay move to `server/`, the facade source to `extensions/ttyx-language-facade/`, the `.vsix` packaging script stays in `scripts/`, and tests move beside their subjects; the imported runtime, its companion metadata, and `runtime-manifest.json` stay at the package root.
- **`src/vscode/`**: relay bind address passed to the launcher, facade installation before other `.vsix` files, toolchain `PATH` for the child, the relay address exposed to Rust, and a child working directory that stays the package root now that the launcher lives in `server/`.
- **`src/lsp/` and `src/lib.rs`**: the VS Code backend in the `/ws/lsp` handler and the reserved catalog entry; the relay's documented module path follows the move.
- **`src/config.rs`**: one optional flag for the relay's loopback port, and a package directory that now resolves to `<dir>/server/server.mjs`; all `Config` and `AppState` fixtures updated.
- **`packages/app/`**: catalog lookup and the document hook consider entries in order instead of only the first claim.
- **`tauri/tauri.conf.json` and `tauri/src/main.rs`**: `packages/vscode` becomes a bundled resource, and the desktop shell defaults its VS Code launcher to the bundled path through the existing `bundled_path` helper.
- **`biome.json`**: the test and script override globs follow the co-located tests.
- **Docs**: `README.md` and `packages/vscode/EXTENSION-HOST-METADATA.md` command paths change, and the README's statement that the runtime is not bundled into the desktop app no longer holds.
- **Dependencies**: none new in Rust. The relay uses the host Node's built-in WebSocket client and the facade uses the runtime's own `vscode` API. The desktop artifact adds `packages/vscode` — about 96 MB with its installed native dependencies, which must match the target platform and the host Node ABI — to the bundle.
- **Limitations carried forward**: the first version offers no semantic tokens because the runtime has no command that retrieves them; verification of Rust analysis requires a crate on local disk, because rust-analyzer returns no results for files on the NAS mount recorded in the extension-host metadata report.
