# Extension host metadata report

Captured 2026-12-10 from the live ttyx instance started with:

```bash
./target/debug/rustty --interface 127.0.0.1 --port 7681 \
  --file-root /mnt/nas/projects/ttyx \
  --vscode-server packages/vscode --vscode-server-port 65535 \
  --lsp-config config.json
```

Host: Linux x64, Node.js v24.18.0 (fnm-managed), Cargo 1.97.1, repository on the
`/mnt/nas` mount.

## 1. Runtime identity and provenance

| Field | Value | Source |
|---|---|---|
| Runtime version | 1.103.0 | `runtime-manifest.json` → `runtimeVersion` |
| Distro | `5545a7bcc7ca289eee3a1bd8fff5d381f3811934` | manifest `runtimeDistro`, mirrored in `package.json` `distro` |
| Source revision | `1b818c5216a39977444887ffe994ca382b3996d1` | manifest `sourceRevision` |
| Original source tree | `/mnt/nas/projects/core/packages/core-node/lib/server` | manifest `source` (historical; the tree was copied, the checkout is untouched) |
| Package | `@ttyx/vscode` 1.103.0, `private`, `type: module` | `packages/vscode/package.json` |
| Node requirement | `>=22` | `package.json` `engines.node` |

`product.json` is the minimal Hermes-branded product descriptor, not the stock
VS Code one — 8 keys only:

```json
{
  "nameShort": "next-ide",
  "nameLong": "NextIDE - Hermes",
  "applicationName": "Next IDE",
  "licenseName": "MIT",
  "serverGreeting": [],
  "serverLicense": [],
  "serverLicensePrompt": "",
  "nodejsRepository": "https://nodejs.org"
}
```

Absent by design: `extensionsGallery`, `quality`, `commit`, `date`, `downloadUrl`
/ `updateUrl`. There is therefore no gallery or update path in this build.

## 2. Integrity

`runtime-manifest.json` pins 31 runtime files by SHA-256. All 31 were re-hashed
at capture time:

```
verified ok=31 mismatch=0 missing=0
```

Covered entries: `lib/bootstrap-fork.js`, `lib/server-main.js`, `lib/server-cli.js`,
`lib/nls.{keys,messages}.json`, the `lib/vs/**` platform/terminal/watcher/pty-host
modules, `lib/vs/workbench/api/node/extensionHostProcess.js` (3.43 MB, the
extension host entry point), `web/nls.{keys,messages}.json`, `product.json`,
`LICENSE.txt`, `ThirdPartyNotices.txt`, `cglicenses.json`.

Tree size: `lib/` 35 MB (25 files), `web/` 1.2 MB (NLS only — no web workbench
assets are shipped).

Manifest `dependencyEvidence` records how the dependency set was justified:

- `core/packages/core-node/package.json`
- `core/pnpm-lock.yaml: packages/core-node importer`
- `core/deps/vscode/remote/package.json: jschardet and kerberos`

`computedLoaders` records the loaders that were computed rather than copied:
`importAMDNodeModule` (literal package callers only), `vsda` (optional signing
module, absent here), `electron` (optional branch, absent — host Node is used,
not Electron), `global.config.js` (Hermes web-workbench branch inactive).

## 3. Process topology

```
rustty 129311  (ttyx HTTP/WS server, 127.0.0.1:7681)
  └─ node 129323  (VS Code server / extension host agent)
```

Child command line as spawned by ttyx:

```
node /mnt/nas/projects/ttyx/packages/vscode/server/server.mjs \
  --bind-addr 127.0.0.1:65535 \
  --user-data-dir /home/kasm-user/.local/share/rustty/data \
  --extensions-dir /home/kasm-user/.local/share/rustty/extensions \
  --disable-telemetry --disable-update-check
```

| Property | Value |
|---|---|
| Working directory | `packages/vscode` |
| Process group | own group (129323), parent = rustty |
| Resident memory | ~86.5 MB |
| `VSCODE_*` environment | none injected by ttyx; the child inherits the host environment and the server sets its own variables when it spawns the extension host |

The server sets the extension-host IPC contract itself; the variables it uses
are `VSCODE_EXTHOST_IPC_HOOK`, `VSCODE_EXTHOST_IPC_SOCKET`,
`VSCODE_EXTHOST_IPC_READY`, `VSCODE_EXTHOST_WILL_SEND_SOCKET` and
`VSCODE_EXTHOST_IPC_REDUCE_GRACE_TIME`. The extension host process itself is
spawned on demand, so no second process exists while only `/healthz` is polled.

Lifecycle: ttyx owns the child. Readiness is `GET /healthz` returning 2xx within
a 30 s deadline; crash recovery allows 5 attempts with 250 ms → 4 s backoff, and
an explicit `POST /api/vscode/restart` resets the budget. `SIGTERM`/`SIGINT` on
ttyx terminates and reaps the child and its process group.

## 4. Network surface

| Endpoint | Result |
|---|---|
| `GET http://127.0.0.1:65535/healthz` | `200 ok` (503 until runtime initialization completes) |
| `GET http://127.0.0.1:65535/` | `404` — the runtime serves no root document |

The listener is bound to a literal loopback address only (`127.0.0.1` or
`[::1]`); the port range is 0–65535, with 0 selecting an available port. The
listener is **unauthenticated** and is a trusted-local, development-only surface.
Telemetry and update checks are disabled in every mode.

ttyx's own management routes stay behind the ttyx credential and base path:
`GET /api/vscode/status`, `GET /api/vscode/extensions`,
`POST /api/vscode/extensions/sync`, `POST /api/vscode/restart`.

## 5. Storage layout

| Path | Contents |
|---|---|
| `~/.local/share/rustty/extensions` | Extension install root |
| `~/.local/share/rustty/data` | User-data root |
| `~/.local/share/rustty/vsix` | Operator-supplied `.vsix` archives (currently empty; `installResults: []`) |

Extension registry (`extensions/extensions.json`):

```json
[{"identifier":{"id":"rust-lang.rust-analyzer"},"version":"0.3.2836",
  "location":{"$mid":1,"fsPath":"/home/kasm-user/.local/share/rustty/extensions/rust-lang.rust-analyzer-0.3.2836",
              "external":"file:///home/kasm-user/.local/share/rustty/extensions/rust-lang.rust-analyzer-0.3.2836",
              "path":"/home/kasm-user/.local/share/rustty/extensions/rust-lang.rust-analyzer-0.3.2836","scheme":"file"},
  "relativeLocation":"rust-lang.rust-analyzer-0.3.2836",
  "metadata":{"installedTimestamp":1796885681989,"pinned":true,"source":"vsix"}}]
```

User-data subtrees: `Machine/`, `User/globalStorage/`, `User/History/`,
`CachedProfilesData/__default__profile__/`, `logs/<session>/`, and
`.ttyx-empty-builtin-extensions/` — the launcher points the built-in extension
directory at that empty folder so no upstream built-in extensions are activated.

Runtime logs are written per session as `logs/<YYYYMMDDTHHMMSS>/remoteagent.log`
and `logs/<YYYYMMDDTHHMMSS>/remoteCLI.log`. Both are present but empty for the
current session, consistent with no client having connected yet.

## 6. Installed extension metadata

| Field | Value |
|---|---|
| Identifier | `rust-lang.rust-analyzer` |
| Version | 0.3.2836 |
| Display name | rust-analyzer |
| Publisher | rust-lang |
| Engine constraint | `vscode: ^1.93.0` (satisfied by runtime 1.103.0) |
| Entry point | `./out/main` |
| Activation events | `workspaceContains:Cargo.toml`, `workspaceContains:*/Cargo.toml`, `workspaceContains:rust-project.json`, `workspaceContains:*/rust-project.json`, `workspaceContains:.rust-project.json`, `workspaceContains:*/.rust-project.json` |
| Categories | Formatters, Programming Languages |
| License | MIT OR Apache-2.0 |
| Workspace trust | `untrustedWorkspaces.supported: false` — rust-analyzer runs the Rust toolchain binaries |
| Install source | `vsix` (operator-provided), `pinned: true` |
| Installed at | 1796885681989 → 2026-12-10T06:54:41Z |

The extension is installed and registered. It has **not** been activated in this
report: no client connected to the extension host, so no activation events ran
and no extension code was executed.

## 7. Runtime dependencies

24 runtime dependencies, no dev dependencies. ABI-sensitive native modules:
`@parcel/watcher` 2.5.1, `@vscode/ripgrep` 1.18.0, `@vscode/spdlog` 0.15.8,
`native-watchdog`, `node-pty`. These must be rebuilt when the host Node ABI
changes; they are not bundled into any image.

## 8. Rust language server metadata

This is ttyx's own LSP path, separate from the extension host.

| Field | Value |
|---|---|
| Registry | 18 presets loaded from `config.json` via `--lsp-config` |
| Preset | `rust-analyzer` — cmd `rust-analyzer`, language `rs` → `rust`, root marker `Cargo.toml` |
| Detected binary | `/home/kasm-user/.cargo/bin/rust-analyzer` (rust-analyzer 1.97.1, 8bab26f 2026-07-14) |
| Install hint | `rustup component add rust-analyzer` |
| Initialization options | `cachePriming.enable: false`, `cargo.buildScripts.enable: false`, `checkOnSave: false`, `diagnostics.disabled: [unresolved-proc-macro, unresolved-macro-call]`, `lru.capacity: 32`, `procMacro.enable: false` |

Bridge behaviour verified end-to-end over `GET /ws/lsp?preset=rust-analyzer&path=<relative>`:
`ready` frame with the resolved workspace root and file root, `initialize`
answered with 27 capability groups, `didOpen` forwarded with
`textDocument/publishDiagnostics` pushed back, `documentSymbol`, `definition` and
`hover` returning real results, and the language-server child reaped when the
socket closes.

### Caveat: NAS mount

For files under `/mnt/nas/projects/ttyx`, rust-analyzer returns `null` for
`documentSymbol`, `hover`, `definition` and `workspace/symbol`. This is not a
ttyx defect:

- it reproduces with rust-analyzer driven directly over stdio, with no ttyx in
  the loop;
- the identical crate copied to local disk (`/tmp`) resolves `run_server` in
  `src/lib.rs` and returns document symbols correctly;
- `rust-analyzer analysis-stats .` on the mount does load the crate graph
  (3 crates, 67,202 workspace LOC), so the failure is in the file layer, not
  project loading.

In-repo Rust analysis is therefore unavailable while the repository lives on
this mount; the language server itself starts, initializes and is reachable.

## 9. Verification commands

```bash
# Extension host health and management state
curl -s http://127.0.0.1:65535/healthz
curl -s http://127.0.0.1:7681/api/vscode/status
curl -s http://127.0.0.1:7681/api/vscode/extensions

# Runtime integrity
cd packages/vscode && python3 - <<'PY'
import json, hashlib, os
m = json.load(open('runtime-manifest.json'))
bad = [rel for rel, want in m['files'].items()
       if not os.path.isfile(rel) or hashlib.sha256(open(rel,'rb').read()).hexdigest() != want]
print('mismatches:', bad)
PY

# Language-server catalog
curl -s http://127.0.0.1:7681/api/lsp/servers
```

## 10. Summary

The extension host is a stock VS Code 1.103.0 server tree, copied into
`packages/vscode`, byte-verified against its manifest, branded with the minimal
Hermes `product.json`, and driven by a ttyx-owned Node launcher that binds a
loopback port, disables telemetry and update checks, and installs only
operator-supplied VSIX files. It is healthy on 127.0.0.1:65535, carries one
installed extension (`rust-lang.rust-analyzer` 0.3.2836, not yet activated), and
the Rust language server path is reachable and functional except for file-level
analysis over the NAS mount.
