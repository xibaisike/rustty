# Tasks

## 1. Import the built runtime into the local workspace

- [x] 1.1 Copy the complete contents of `/mnt/nas/projects/core/packages/core-node/lib/server/` into `packages/vscode/lib/`, preserving JavaScript, maps, NLS files, and nested subprocess entries; add parent product metadata and matching `web/` NLS resources without the workbench HTML; verify per-file hashes/relative paths match the source and that source files remain unchanged
- [x] 1.2 Add `packages/vscode/package.json` as an ESM workspace package preserving the observed runtime version/distro metadata; inventory bare static imports, dynamic imports/requires, and computed loaders across the copied entrypoints, declare their runtime-only dependencies using source manifest/lockfile evidence, and install for the host Node ABI; verify workspace resolution and loader import without `@hermes/*` dependencies, external-checkout module lookup, or copied `node_modules`, and confirm any required native build approvals stay limited to the actual dependencies
- [x] 1.3 Record source revision, observed runtime version, and file hashes in `packages/vscode/runtime-manifest.json` and retain applicable license notices; add package-local integrity/layout tests for parent metadata, NLS paths, nested extension-host/watcher/PTY entries, and absence of source-checkout symlinks; verify those tests pass and no web-workbench assets or Hermes CLI/build sources have been imported

## 2. Minimal Node launcher

- [x] 2.1 Add `packages/vscode/server.mjs` with the documented argument contract, load the copied `loadCodeWithNls()` API, and create a native HTTP/WebSocket server using `createServer` with an explicit no-op `initShell` hook, loopback binding, license/token settings, and configured data directories; use an explicit empty built-in-extension directory and omit Hermes services; verify package-local tests assert forwarded requests/upgrades, required arguments, loopback binding, and startup without Hermes configuration
- [x] 2.2 Implement launcher CLI modes through the copied `spawnCli(args)` API for local `.vsix` installation and `--list-extensions --show-versions`, preserving exit status and shared directory arguments; verify launcher tests for install/list dispatch, successful and failed exits, and no use of the old Hermes entry/wrapper
- [x] 2.3 Expose `/healthz` only as successful after runtime initialization, handle initialization failure as a nonzero exit, and dispose the runtime/listener on termination; verify tests for failed/delayed initialization and graceful stop, then run a real local-runtime startup and empty-inventory smoke from an unrelated working directory with no module/resource resolution into `core`; add the launch/CLI commands and Node prerequisite to the existing repository README

## 3. Rust configuration and manager wiring

- [x] 3.1 Add the approved flag family to `src/config.rs`: `--vscode-server`, `--vscode-node`, `--vscode-extensions-dir`, `--vscode-user-data-dir`, `--vscode-vsix-dir`, and `--vscode-server-port`; resolve a local package directory to `server.mjs`, reject loader-only entries, and retain the documented platform data-directory defaults; verify config tests for explicit/default values, local-package/file resolution, missing inputs, and CLI help
- [x] 3.2 Create `src/vscode/` with the manager/status types and `not_configured`/`starting`/`running`/`failed` states, register it in `AppState`, and update every `Config`/`AppState` literal and test fixture including disabled desktop defaults; verify the disabled-manager test spawns nothing and `cargo check --all-targets` passes
- [x] 3.3 Build the Node launch/CLI argument plans using only the local launcher and host executable, with bounded piped diagnostics and no sibling-checkout fallback; verify unit tests for argv/cwd/path handling and clear failure reasons for missing runtime/Node inputs

## 4. Child lifecycle, readiness, and cleanup

- [x] 4.1 Spawn the local launcher with piped logs, `kill_on_drop`, and the existing Unix session/process-group discipline; retain configured or reserved loopback-port selection and bound `TcpStream` health probing with the 30-second deadline; verify fixture tests for starting/running states, timeout/failure, exact argv, and non-blocking ttyx startup
- [x] 4.2 Implement child supervision with a maximum of five automatic replacement attempts and 250 ms to 4 s backoff, group cleanup after unexpected exit, and a reset budget for an explicit restart; avoid repeating `.vsix` installation on crash recovery; verify tests for successful recovery, exhausted attempts, requested reset, and cleanup of fixture descendants
- [x] 4.3 Tie manager stop/reap to the actual `start_server`/serve-task lifecycle, including listener/setup failure, normal completion, cancellation, and relevant server-handle drop paths; verify lifecycle integration tests show the child and its process group do not survive those exits and do not rely solely on dropping a manager `Arc`

## 5. Configured `.vsix` installation and inventory

- [x] 5.1 Discover direct regular `.vsix` files case-insensitively in deterministic name order, rejecting symlink entries; run the local launcher's install CLI serially before startup with per-file timeouts, group cleanup, and retained result records; verify fixture tests cover mixed suffixes, ignored entries, unset/missing/empty directories, unreadable directories, broken/hanging archives, and continued installation/server startup after a file fails
- [x] 5.2 Implement inventory from the local CLI's id/version output while ignoring unrelated logs, and serialize re-sync as stop/install/start through the lifecycle owner; verify tests cover empty inventory, optional versions, prior installed packages, newly added archives, no concurrent installation into active server data, and restart after sync; inventory must not imply activation

## 6. Authenticated management API

- [x] 6.1 Mount `{base}/api/vscode/status`, `/extensions`, `/extensions/sync`, and `/restart` behind ttyx auth with existing POST origin checks, the design's response fields (including startup install results), and `503 vscode_not_configured` for configured-only operations; verify router tests for every state, base paths, authentication, and cross-origin mutation rejection
- [x] 6.2 Map startup/CLI errors into bounded structured diagnostics without exposing arbitrary logs or fallback paths, and ensure status/inventory distinguish readiness/installed packages from activation; verify API tests for missing resources, install failures, and a ready server with no compatible VS Code client
- [x] 6.3 Drive the API against the fixture launcher: assert loopback URL/pid, startup install outcomes, replacement pid after restart, and per-file sync results; verify the integration suite passes without changing existing terminal, file, or LSP routes

## 7. Cross-package integration verification

- [x] 7.1 Run package-local Node tests, `cargo fmt --check`, `cargo check --all-targets`, and `cargo test`; run a real migrated-runtime smoke with `--vscode-server packages/vscode` and temporary data/extension directories plus a local compatible test VSIX with no gallery dependencies; confirm ready status, installed inventory, sync/restart, no module/resource resolution into `core`, no writes to imported runtime files, and process cleanup when ttyx stops; record observed commands/results in the existing change artifacts without claiming extension activation or Monaco integration
- [x] 7.2 Run `openspec validate add-vscode-extension-server --strict` and confirm the revised proposal, capability delta, design, and task list agree on the local built-runtime migration and backend-only scope

## Workflow follow-up

- Archive after the project's review requirements are satisfied, then verify the merged `vscode-extension-server` capability.
- A compatible VS Code client/Monaco bridge and Docker/desktop runtime packaging require separate changes; neither is included in these tasks.
