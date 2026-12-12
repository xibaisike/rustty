# Design

## Context

See `proposal.md` for motivation and the capability spec for observable behavior. Discovery established the following constraints:

- ttyx's axum backend constructs `AppState` and owns routes and child processes. `src/agent/spawn.rs` provides process-group supervision; `src/lsp/bridge.rs` provides piped-child and reap patterns.
- The requested source is the already-built `/mnt/nas/projects/core/packages/core-node/lib/server/` tree, approximately 35 MiB including source maps. It contains the server loader, CLI and bootstrap entries, NLS files, and nested extension-host, watcher, and PTY-host bundles.
- Its `server-main.js` exports `loadCodeWithNls()`. The returned module exposes `createServer(address, args)` and `spawnCli(args)`; executing the copied loader directly does not bind a server.
- The bundle reads `../product.json` and `../package.json`, establishes its own directory as `_VSCODE_FILE_ROOT`, and resolves NLS and optional web-workbench files from `../web`. Moving its root to `packages/vscode/lib` therefore moves companion metadata to `packages/vscode/` and NLS resources to `packages/vscode/web/`.
- The existing compiled server unconditionally calls `args.initShell(instantiationService)`. The original Hermes launcher supplies a shell/plugin/configuration implementation, but the user needs only VS Code extension hosting.
- Native and dynamically imported runtime dependencies remain external to the bundle. The `core-node` and VS Code remote dependency manifests are useful inputs, not manifests to copy wholesale.
- The observed source runtime metadata reports VS Code `1.103.0`; do not infer a different version from the upstream submodule's branch name. The source repository revision alone does not prove the provenance of ignored build outputs, so record the actual file hashes too.

## Goals / Non-Goals

**Goals:**

- Own the copied runtime and a small launcher inside ttyx, with no runtime dependency on the sibling checkout.
- Keep the imported bundles unchanged and preserve their relative subprocess paths.
- Retain Rust supervision, failure isolation, configured `.vsix` installation, and authenticated management APIs.
- Make server readiness, installed-extension inventory, and actual client-driven activation distinct.

**Non-Goals:**

- Migrating Hermes's Express CLI, private services, frontend, built-in extension packages, or build system.
- Rebuilding or adding a new upstream VS Code source checkout in this change.
- Shipping a compatible browser client, connecting extensions to Monaco, or proxying runtime traffic through ttyx.
- Adding marketplace/upload APIs or packaging Node into Docker/desktop distributions.

## Decisions

### 1. Import a built snapshot, not the Hermes package

Copy the contents of `/mnt/nas/projects/core/packages/core-node/lib/server/` to `packages/vscode/lib/`. Preserve every compiled file, source map, NLS file, and nested directory; this is a copy, not a destructive move from `core`. Do not include symlinks or dependency references that resolve back into `core`.

The initial snapshot is vendored into ttyx. Record the source location/revision, observed runtime version, and per-file hashes in a machine-readable provenance file, and retain applicable upstream and bundled-dependency notices. Future runtime upgrades replace the snapshot deliberately; no automatic fetch/rebuild mechanism is introduced.

Alternatives rejected: continuing to reference the external checkout (fails the independence goal), importing all of `core-node` (pulls in Hermes services/build coupling), and switching to a newly built upstream runtime (does not honor the requested built-tree migration).

### 2. Companion layout follows the bundle's existing paths

Proposed local layout:

```
packages/vscode/
  package.json          ESM workspace manifest and runtime version metadata
  product.json          source runtime product metadata
  runtime-manifest.json source provenance and file hashes
  server.mjs            ttyx-owned launcher
  lib/                  copied server tree, unchanged
  web/                  NLS metadata only; no workbench HTML
  tests/                launcher, layout, and CLI tests
  [license notices]
```

Use the source `lib/product.json` at the new parent location. The new workspace manifest must retain the VS Code version/distro fields the runtime consumes, while replacing the source package's desktop entry, scripts, and dependency declarations with the local launcher and runtime-only package setup. Copy the matching NLS messages from the source `lib/web` and any needed keys from the imported snapshot.

Do not copy `web/workbench/workbench.html`: the compiled server checks for that file to enable its web client. Leaving it absent keeps the Hermes-specific web renderer/configuration path inactive. This does not eliminate dependencies imported at module initialization, such as EJS; those still belong in the runtime manifest.

### 3. Runtime dependency closure belongs to this workspace

Declare the bare-module dependencies required by the copied server and subprocess bundles in `packages/vscode/package.json` and the workspace lockfile. Use observed versions from the source manifests/lockfile and validate imports at the destination; do not copy the source `node_modules`, install its dev toolchain, or add `@hermes/*` workspace packages.

Known runtime families include `minimist`, `cookie`, archive libraries (`yauzl`, `yazl`), proxy agents, EJS, native logging/watch/PTY modules, and platform-specific modules. Inventory static imports, literal dynamic imports/requires, and computed runtime loaders across all copied entrypoints. Native packages must be installed/rebuilt for the host Node ABI rather than copied from another installation. Treat upstream platform-conditional imports as conditional, not as a reason to require Windows modules on Linux.

The existing `packages/*` workspace glob already includes the new package. Any necessary native build approvals must be limited to this package's actual dependency needs; do not enable unrelated lifecycle scripts. Node is host-provided and its supported version must satisfy the copied runtime and declared dependencies.

### 4. Minimal launcher uses the copied APIs directly

`server.mjs` accepts the small internal launch/CLI contract below, dynamically imports `./lib/server-main.js`, and calls `loadCodeWithNls()`. Long-running mode binds Node's native HTTP server and forwards requests/upgrades/errors to the VS Code server API.

Supply `initShell: () => {}` to `createServer` because the copied snapshot's hook is mandatory. This intentionally avoids `HermesConfig`, `Shell`, plugins, and `/configuration`; it is not a compatibility layer for those services. Keep the compiled bundles unchanged.

Pass license acceptance and token-disable settings through the API explicitly. Use the configured extensions and user-data directories. Create an empty built-in-extension directory under user data and pass it explicitly, so startup never resolves `@hermes/vscode-extension` or assumes migrated built-in assets.

In extension CLI mode, invoke `spawnCli(args)` with the same directory settings. Preserve its exit status and bound stdout/stderr handling; do not wrap it in the Hermes entry/wrapper process.

Internal invocation contract (implemented by the new launcher, not asserted to be flags on the loader):

```
node packages/vscode/server.mjs --bind-addr 127.0.0.1:<port> \
  --user-data-dir <data> --extensions-dir <extensions> \
  --disable-telemetry --disable-update-check

node packages/vscode/server.mjs --install-extension <file.vsix> --force \
  --user-data-dir <data> --extensions-dir <extensions>

node packages/vscode/server.mjs --list-extensions --show-versions \
  --user-data-dir <data> --extensions-dir <extensions>
```

When the directory flags are omitted, the launcher defaults them to `$HOME/.local/share/rustty/{data,extensions}`; Rust always passes explicit resolved paths.

Do not globally disable workspace trust merely to achieve startup. The launcher provides no web workbench; a compatible client would control workspace behavior in a later integration.

### 5. Readiness is runtime readiness, not a listener check

The local launcher owns `/healthz` and returns success only after `createServer` has completed; runtime initialization failure is logged and exits nonzero. A listening HTTP socket without a successfully initialized runtime must never satisfy readiness.

Rust polls the loopback endpoint over `TcpStream`, with individual connection/read bounds and a 30-second startup deadline. No new Rust HTTP-client dependency is needed. A successful check establishes that the backend is ready to accept compatible client connections, not that an extension-host process exists or an installed extension has activated.

For default port `0`, retain the existing proposal's reserve-and-release loopback port selection, with an explicit port override. The small reservation race remains a documented limitation, caught by startup failure/readiness checks.

### 6. Rust owns startup, recovery, and shutdown

An always-present manager in `AppState` reports `not_configured` when disabled. When enabled, its background startup sequence validates the local launcher/runtime, creates data directories, installs `.vsix` candidates, starts Node, and gates `starting` to `running` on readiness. Failure leaves ttyx's terminals/files available.

Spawn using `tokio::process::Command`, piped stdout/stderr, `kill_on_drop`, and the existing Unix session/process-group pattern. The supervisor owns the child handle, kills remaining descendants after an unexpected exit, and kills/reaps the direct child during stop or shutdown. Use at most five automatic replacement attempts with 250 ms to 4 s backoff; a requested restart resets that budget. Do not re-run startup installation merely because the server crashes.

Explicitly wire manager cleanup into the actual server task lifecycle, not only manager construction or a last-`Arc` drop: `start_server` failure, serve completion, cancellation, and normal shutdown must not leave Node running. Test the server handle/drop behavior as well as the manager in isolation.

### 7. Configuration targets the local package

Keep the approved opt-in flag family:

- `--vscode-server`: local package directory (resolve `server.mjs`) or explicit launcher file;
- `--vscode-node`: host Node executable, default `node` on `PATH`;
- `--vscode-extensions-dir` / `--vscode-user-data-dir`: default `$HOME/.local/share/rustty/{extensions,data}`;
- `--vscode-vsix-dir`: operator-controlled source directory, default `$HOME/.local/share/rustty/vsix`;
- `--vscode-server-port`: default `0`.

Reject a loader-only `lib/server-main.js` supplied as a launcher rather than claiming it is running. No implicit discovery of the old sibling checkout is allowed. Update all `Config` and `AppState` literals/test fixtures; desktop defaults remain disabled.

### 8. Installation and management retain the existing boundary

Discover direct regular `.vsix` files case-insensitively and sort by name; no symlink traversal. Install serially before startup through the local launcher, with a per-file timeout and process-group cleanup. Continue after a failed archive and retain each result. A missing or empty source directory is a no-op; an existing unreadable directory reports an error.

Re-sync uses a single lifecycle owner to serialize stop, installation, and start. Inventory uses the local CLI and accepts only extension-id/version lines, ignoring unrelated logs. It reports installed packages, not activation.

All endpoints remain under `{base}/api/vscode` behind ttyx auth; POST operations use the existing same-origin policy:

- `GET /status`: 200 with `{ configured, state, pid, baseUrl, restarts, lastError, extensionsDir, vsixDir, installResults }`; state is `not_configured`, `starting`, `running`, or `failed`.
- `GET /extensions`: `{ extensions: [{ id, version }] }`, with optional version.
- `POST /extensions/sync`: `{ results: [{ file, ok, error }] }`, then status reflects restart/readiness.
- `POST /restart`: stop and start through the readiness gate; return a status snapshot.

Configured-only operations return 503 `vscode_not_configured` when disabled. Bound external process output used in diagnostics; do not expose arbitrary child logs in responses. Status includes installation outcomes so startup failures can be inspected without repeating installation.

## Risks / Trade-offs

- **Imported artifacts may not match the source revision** -> Record actual hashes and runtime metadata; preserve a coherent snapshot rather than rebuilding a different version silently.
- **Native module/Node ABI mismatch** -> Install destination dependencies for the actual host; verify a real import and CLI/server smoke test, not only fixture tests.
- **Moving the root changes sibling metadata/resource paths** -> Preserve the expected new layout and test metadata, NLS, and subprocess resolution away from `core`.
- **The runtime is still a patched Hermes-produced bundle** -> Keep it intact and satisfy only the required no-op hook; do not advertise Hermes services or standard-upstream binary equivalence.
- **Untrusted extensions run with the server user's privileges** -> Keep installation operator-controlled and opt-in; no upload API. Node loopback is unauthenticated, so local-host users remain inside the development trust boundary.
- **A client is still required for actual activation** -> Explicitly distinguish ready/installed from active; Monaco and client integration are deferred.
- **Port reservation race or process leaks** -> Bound readiness and cleanup; test process-group termination and all server-task exit paths.

## Migration Plan

1. Copy the requested built snapshot and companion resources into the local package, recording provenance and notices without changing the source checkout.
2. Install runtime dependencies in ttyx and validate loader/CLI/server behavior without resolving files or modules from `core`.
3. Add the local launcher and Rust lifecycle/API wiring, then smoke-test with `--vscode-server packages/vscode` and a local test VSIX.
4. Leave deployment opt-in and Docker/desktop packaging unchanged. Rollback is unsetting `--vscode-server`; installed extension/user data remains on disk.

No stored-data migration is required. A future client integration and production packaging are follow-up work, not unresolved decisions in this backend implementation.

## Implementation Verification (2026-12-10)

- Host verification used Node 24.18.0 and Cargo 1.97.1 on Linux. `pnpm --config.verify-deps-before-run=false --filter @ttyx/vscode test` passed all 35 launcher, integrity, native-binding, and real-runtime tests, including the launcher's `$HOME/.local/share/rustty/{data,extensions}` defaults. Targeted Biome checks passed without rewriting imported files.
- The existing workspace modules referenced an unavailable dependency store. The shared lockfile was updated with `pnpm install --lockfile-only --no-frozen-lockfile --filter @ttyx/vscode`; runtime dependencies were installed locally with `pnpm --dir packages/vscode install --ignore-workspace --no-lockfile --ignore-scripts`, then only required native bindings were rebuilt for the host. The transient `verify-deps-before-run=false` option prevented unrelated workspace module replacement; no permanent verification setting was weakened.
- `cargo fmt --check`, `cargo test vscode -- --nocapture` (24 passed), `cargo check --all-targets`, and `cargo build --bin rustty` passed after the signal/cancellation cleanup changes. Config tests assert the omitted directory flags resolve to `$HOME/.local/share/rustty/{extensions,data,vsix}`. Separate desktop packaging/build verification was not part of this development-only backend smoke.
- `cargo test` ran 506 library tests: 504 passed and 2 failed. Both failures are existing Git-service environment incompatibilities with Git 2.34.1: `branch_pull_and_push_use_the_checked_out_upstream` requires automatic upstream setup, and `stash_operations_push_staged_and_rename_entry` requires `git stash --staged` (Git >=2.35). Subsequent targets/doc tests were not reached in that command; no unrelated Git implementation or global configuration was changed.
- The actual `target/debug/rustty` binary was run twice with `--vscode-server packages/vscode`, an explicit host `--vscode-node`, temporary `--vscode-user-data-dir`, `--vscode-extensions-dir`, and `--vscode-vsix-dir`, loopback ttyx binding, `/smoke` base path, Basic auth, and origin checks. A Node pre-import guard rejected module and filesystem access into `/mnt/nas/projects/core/`.
- Each managed-runtime run installed a local compatible `first.vsix` without gallery dependencies, reported `running` with successful startup results, and returned `ttyx-test.managed-first@0.0.1` in inventory. Adding `second.VSIX` and requesting sync returned two successful per-file results and a replacement pid; explicit restart produced another replacement pid and a reset recovery budget. Unauthenticated status returned 401, cross-origin restart returned 403, and the existing sessions endpoint remained available.
- SIGTERM and SIGINT each made ttyx exit with code 0. All three direct Node pids from each run disappeared from `/proc`, and their process groups no longer existed. Imported runtime/companion hashes remained unchanged before and after the managed operations.
- These observations establish readiness, installation, inventory, API behavior, and process cleanup only. No compatible client was connected; extension activation, Monaco integration, and Docker/desktop Node distribution were not claimed or added.
