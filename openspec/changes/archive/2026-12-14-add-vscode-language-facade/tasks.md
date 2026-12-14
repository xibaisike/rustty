# Tasks

## 1. Bootstrap spike

- [x] 1.1 Write a throwaway Node script that connects to the running local runtime, opens a management connection and an extension-host connection, and sends startup data naming one trusted workspace folder; run it against the real server with a crate copied to local disk and record in `design.md` the exact channel calls, message framing, and startup-data fields that were accepted, marking any that failed
- [x] 1.2 Extend the spike to push one open Rust document and its edits into the extension host and to satisfy the activation events of installed extensions; verify by observation that the rust-analyzer extension activates (its server process exists and a hover command returns a result through the facade-less `executeHoverProvider` path), record which client-side services activation required, and stop with a written report in `design.md` instead of continuing if activation requires a large part of the workbench services

## 2. Facade extension

- [x] 2.1 Add the facade extension source under `packages/vscode/facade/` with a manifest (id `ttyx.language-facade`, activation event `*`) and a plain-JavaScript entry that connects to the relay address from `TTYX_LSP_FACADE`, sends its workspace folder URI, and closes when the relay rejects the pairing; verify package-local tests cover pairing by root, an unmatched root, and a missing address
- [x] 2.2 Implement the LSP server in the facade: `initialize` advertising only the supported capabilities, `initialized`, `didOpen`/`didChange`/`didClose`/`didSave` notifications, `shutdown`/`exit`, and request dispatch to the provider commands listed in `design.md`; verify unit tests cover the capability list, unknown-method errors, and an unknown document
- [x] 2.3 Add result conversion from VS Code types to LSP types for completion, hover, signature help, definition, references, document symbols, and formatting; verify unit tests compare converted fixtures against expected LSP payloads, including empty results and Markdown hover contents
- [x] 2.4 Publish diagnostics from the extension host's diagnostics events as `textDocument/publishDiagnostics`, including clearing; verify unit tests cover a new diagnostic, a severity and related-information conversion, and an emptied set

## 3. Relay

- [x] 3.1 Add the relay module to `packages/vscode` and start it from `server.mjs` when `--lsp-bind-addr` is given, with loopback-only binding and `TTYX_LSP_FACADE` set in the launcher environment; verify launcher tests cover the accepted address forms, rejection of non-loopback addresses and of the option in CLI mode, and that no relay starts without the option
- [x] 3.2 Implement the bootstrap recorded by task 1.1 as relay session startup: management connection, extension-host connection, trusted workspace root, and settings read from the user-data settings file; verify tests against a fixture runtime cover a started session, a settings file that is absent or unparsable, and a server that refuses the connection
- [x] 3.3 Implement document mirroring from the session's LSP notifications into the extension host, using the calls recorded by task 1.2; verify tests cover open, change, close, and that nothing is written to disk
- [x] 3.4 Implement LSP relaying between the Rust-facing TCP session and the facade socket, including facade pairing by workspace root; verify tests cover paired delivery in both directions, a facade with an unmatched root, and a facade that disconnects
- [x] 3.5 Implement session teardown: closing the Rust-facing connection, the facade connection, or the runtime connection ends the session and its extension host, with no reconnection and no automatic restart; verify tests cover each of the three triggers and show no extension-host connection survives

## 4. Facade packaging and Rust lifecycle wiring

- [x] 4.1 Add a launcher mode that writes the facade as a versioned `.vsix` into the user-data directory; verify a package test checks the archive is a valid extension package whose manifest matches `facade/package.json` and whose version equals the package version
- [x] 4.2 Make the Rust manager install the facade through the local extension CLI before user `.vsix` files when the inventory does not report the built version, record its result in `install_results`, and report a facade failure in status without blocking startup; verify tests cover first install, skip when the same version is installed, reinstall on a version change, and a failing install
- [x] 4.3 Set the toolchain-augmented `PATH` on the VS Code server child in `src/vscode/process.rs`; verify a fixture test shows the child's `PATH` contains the toolchain directories when the parent's does not
- [x] 4.4 Add `--vscode-lsp-port` to `src/config.rs` with default `0`, reserve the loopback relay port in the manager, pass the bind address to the launcher, and expose the relay address to the LSP handler; verify config tests cover the default and explicit values and CLI help, and that every `Config` and `AppState` fixture compiles

## 5. Backend routing and catalog

- [x] 5.1 Route `/ws/lsp` requests for the reserved `vscode` id in `src/lsp/ws.rs` to the relay using the existing framing codec and wire protocol, resolving the workspace root with the project-marker list from `design.md`; verify tests cover the `ready` frame, invalid paths, the relay being unreachable, and that no registry child is spawned
- [x] 5.2 Build the reserved catalog entry in `src/lsp/routes.rs` from installed extension manifests, listed first and only when the server is running and the facade is installed; verify route tests cover the language map from sample manifests, the first-in-list order, omission when the server is not running or the facade is missing, and omission when the map is empty

## 6. App catalog fallback

- [x] 6.1 Change the app's catalog lookup to return the first claiming entry that is detected and enabled, in catalog order, and have the document hook use it; verify unit tests cover the VS Code entry winning a tie, falling back to a registry preset when the VS Code entry is disabled or not detected, and unchanged behavior when only registry presets exist

## 7. Integration verification

- [x] 7.1 Run the package tests for `@ttyx/vscode`, `cargo fmt --check`, `cargo check --all-targets`, `cargo test`, and the app's unit tests and type check
- [x] 7.2 Run the real runtime with a crate on local disk and verify through ttyx's editor that hover, definition, and diagnostics from the installed rust-analyzer extension reach Monaco, that an unsaved edit changes a hover result, that the session ends with an exit report when the VS Code server stops, and that no extension host or relay listener survives ttyx shutdown
- [x] 7.3 Document the relay port flag, the settings file, the project-marker list, the Settings fallback, and the absence of semantic tokens in the repository README; verify the documented commands run as written
- [x] 7.4 Run `openspec validate add-vscode-language-facade --strict` and confirm the proposal, capability delta, design, and task list agree on the feature scope

## 8. Package layout reorganization

- [x] 8.1 Move the launcher and the relay to `packages/vscode/server/` and update the launcher's module-relative imports (`../lib/server-main.js`, `../scripts/facade-package.js`, `./relay/index.js`); verify the launcher tests pass and the layout assertions for `lib/`, `web/`, `product.json`, and `runtime-manifest.json` are unchanged
- [x] 8.2 Move the facade source to `packages/vscode/extensions/ttyx-language-facade/` and point `scripts/facade-package.js` at it; verify a package test shows the built `.vsix` manifest matches `extensions/ttyx-language-facade/package.json` and that its version equals the package version
- [x] 8.3 Co-locate the tests beside their subjects (`server/tests/`, `extensions/ttyx-language-facade/tests/`, `scripts/tests/`), update their imports, and widen the package test script and the Biome override globs; verify the package test run and `biome check` pass and no test file remains in the old `tests/` directory
- [x] 8.4 Resolve a package directory to `<dir>/server/server.mjs` in `src/config.rs`, keep the child's working directory at the package root in `src/vscode/process.rs`, and update the relay path documented in `src/lsp/relay.rs`; verify config and supervisor tests cover a package directory, an explicit launcher file, and a loader-only entry
- [x] 8.5 Update the command paths in `README.md` and `packages/vscode/EXTENSION-HOST-METADATA.md`; verify the documented commands run as written

## 9. Desktop artifact

- [ ] 9.1 Add `packages/vscode` to the `tauri/tauri.conf.json` bundle resources and default the desktop shell's `vscode_server` to it through `bundled_path`, leaving `vscode_node` host-provided; verify a packaged build resolves the launcher from the resource directory and a development build falls back to the repository path
- [x] 9.2 Show that the bundled package needs no writes, because the facade `.vsix` and the empty built-in extension directory are created under user data only; verify a test or a packaged run creates no file inside the resource directory
- [ ] 9.3 Document the artifact's constraints in `README.md` — host Node 22 or newer, native dependencies rebuilt for the target platform and Node ABI, artifact size, no bundled Node — and the non-blocking status the desktop shell reports when Node or the resource is missing; verify the documented commands run as written

## Workflow follow-up

- Reconcile this change's catalog and `/ws/lsp` behavior with the `lsp-runtime` and `vscode-extension-server` changes when those are archived.
- Reconcile the reorganized package layout and the desktop artifact with the layout `add-vscode-extension-server` documents when that change is archived.
