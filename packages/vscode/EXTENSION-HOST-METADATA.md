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

Sections 1, 2, 7 and 10 describe the runtime as it ships now (VS Code 1.151.0).
Sections 3–6, 8 and 9 are the 2026-12-10 capture and were not re-captured after
the runtime sync; the process topology, the installed extension and the language
server results in them are unchanged in kind, but the ports and paths are those
of that capture.

## 1. Runtime identity and provenance

| Field | Value | Source |
|---|---|---|
| Runtime version | 1.151.0 | `runtime-manifest.json` → `runtimeVersion` |
| Distro | `60bef720f8892e2e93cb054d9b96f8b7a0eedfd0` | manifest `runtimeDistro`, mirrored in `package.json` `distro` |
| Source revision | `60bef720f8892e2e93cb054d9b96f8b7a0eedfd0` | manifest `sourceRevision` |
| Build tree | `node_modules/@rustty/vscode-server-worker` | manifest `source` |
| Package | `@ttyx/vscode` 1.151.0, `private`, `type: module` | `packages/vscode/package.json` |
| Node requirement | `>=24` | `package.json` `engines.node` |

`product.json` is the product descriptor of the built artifact, not the stock
VS Code one — 48 keys, including:

```json
{
  "nameShort": "VS Code Server",
  "nameLong": "VS Code Server (built from source)",
  "applicationName": "vscode-server",
  "licenseName": "MIT",
  "serverDataFolderName": ".vscode-server",
  "version": "1.151.0",
  "commit": "60bef720f8892e2e93cb054d9b96f8b7a0eedfd0"
}
```

The development-profile artifact carries no `builtInExtensions` and no
`nlsMetadataHash`, and the bundles keep their inline English messages.

## 2. Integrity

`runtime-manifest.json` pins the four files this package ships by SHA-256:
`product.json`, `LICENSE.txt`, `ThirdPartyNotices.txt` and `cglicenses.json`.
`server/tests/runtime.test.mjs` re-hashes every entry and fails on a mismatch.

The runtime itself is the `@rustty/vscode-server-worker` dependency, pinned by
version in `package.json`. The launcher loads
`node_modules/@rustty/vscode-server-worker/out/server-main.js`; the runtime
spawns `out/bootstrap-fork.js`, `out/server-cli.js`,
`out/vs/workbench/api/node/extensionHostProcess.js`,
`out/vs/platform/files/node/watcher/watcherMain.js` and
`out/vs/platform/terminal/node/ptyHostMain.js` from the same `out/` tree.

Manifest `dependencyEvidence` records how the dependency set was justified:

- `node_modules/@rustty/vscode-server-worker/package.json`
- `node_modules/@rustty/vscode-server-worker/out`

`computedLoaders` records the loaders that were computed rather than copied:
`importAMDNodeModule` (literal package callers only), `vsda` (optional signing
module, absent here), `electron` (optional branch, absent — host Node is used,
not Electron), `windows` and `jschardet` (absent from the published worker and
reached only on Windows or by the automatic encoding guess), `nls` (no
`nls.messages.json` in this profile) and `extensionModules`.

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
`.ttyx-empty-builtin-extensions/` — the launcher pointed the built-in extension
directory at that empty folder so no upstream built-in extensions were
activated. Since the 1.151 sync the launcher no longer creates that folder: the
runtime forces the built-in directory to `<package>/extensions` and ignores a
command-line value.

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

79 runtime dependencies of `@rustty/vscode-server-worker` 1.151.0, no optional
ones. ABI-sensitive native modules: `@parcel/watcher` 2.5.6,
`@vscode/ripgrep-universal` 1.18.0, `@vscode/spdlog` 0.15.8, `kerberos` 2.1.1,
`node-pty` 1.2.0-beta.19. These must be rebuilt when the host Node ABI changes;
they are not bundled into any image. `jschardet`, `@vscode/windows-process-tree`
and `@vscode/windows-registry` are not part of the published closure.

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

The extension host is the VS Code 1.151.0 server tree published as
`@rustty/vscode-server-worker`, pinned by version in `packages/vscode` and driven
by a ttyx-owned Node launcher that binds a loopback port, disables telemetry and
update checks, and installs only operator-supplied VSIX files. The relay speaks
the 1.151 extension-host RPC protocol: its identifier table is derived from the
shipped `extensionHostProcess.js`, and `server/tests/nids.test.mjs` fails when the
two drift apart.

## 11. Browser extension-host resource route

Added by change `add-browser-extension-host` for ttyx's own browser extension
host, and moved under the API namespace by `add-app-extension-host`. Both
routes are mounted whether or not the server was started with
`--browser-extension-host`, and neither sits in front of the static catch-all
any more.

| Route | Serves |
|---|---|
| `GET {base}/api/vscode/ext/*path` | One file of one installed extension |
| `GET {base}/api/vscode/ext-host/extensionHostWorkerMain.js` | The shipped worker bundle |

`{base}` is ttyx's base path (`""` or `/mounted`). Both routes sit behind the
same HTTP Basic credential as ttyx's management routes, and every served
response carries `Cache-Control: private`.

### Path shape

`{base}/api/vscode/ext/<root>/<extension directory>/<path inside the extension>` —
the first segment names the root the file is served from:

| Marker | Root |
|---|---|
| `$GLOBAL` | The configured extensions directory (`extensionsDir` on `/api/vscode/status`) |
| `$BUILTIN` | The runtime package's built-in extensions directory (`builtinExtensionsDir`) |

A path that names no marker keeps addressing the configured extensions
directory, which is where the route was keyed before the built-in root was
admitted.

The marker is what tells the two roots apart: the runtime's own built-in
extensions live in the runtime package, so a directory name alone cannot say
where their files are. The host's `$asBrowserUri` mints the marker from the
absolute path the runtime addresses an extension by, using the roots the
status reported (`packages/extension-host/src/services/browser-uri.ts`):

```
vscode-remote://ttyx/ttyx.probe-1.0.0/dist/browser.js
  → https://ttyx.example:7681/api/vscode/ext/$GLOBAL/ttyx.probe-1.0.0/dist/browser.js
```

No credential is appended to the URL. A browser does not attach the page's
session to a worker's own requests, so the worker adapter installs a
credential-carrying `fetch`
(`packages/extension-host/src/session/credential-fetch.ts`) that adds the
page's `Authorization` header to requests for ttyx's origin and leaves every
other origin untouched; the worker bundle is loaded through that fetch for the
same reason.

### Confinement

`{base}/api/vscode/ext/*path`:

- the root the path names is canonicalized; when it does not exist the route
  answers `404`;
- the next segment must canonicalize to a directory inside that root holding a
  readable `package.json` file — a directory that is not an installed
  extension, a traversal, and a symbolic link leaving the root all answer
  `403`;
- the resolved file must canonicalize inside both the root and that extension
  directory; anything else answers `403`, and a file that does not exist
  answers `404`.

`{base}/api/vscode/ext-host/extensionHostWorkerMain.js` serves
`out/vs/workbench/api/worker/extensionHostWorkerMain.js` from the runtime
package the configured VS Code launcher lives in, and answers `404` when no
launcher is configured or the file is missing.

Verification: `cargo test vscode::resources` covers traversal, an encoded
traversal, a symbolic link escaping the directory, a non-installed directory,
a marked path served from the root it names, a marked path leaving that root,
an unauthenticated request, serving with the opt-in off, and the inventory and
sync routes still answering next to the wildcard;
`packages/extension-host/scripts/verify-extension-resource.mjs` runs the
shipped bundle against a server started with the flag and asserts that an
installed extension's code was fetched through the route and ran.

## 12. Extension scan route

Added by change `add-app-extension-host`. The scan reports what the runtime's
own extension scanner sees, without reading manifests and without starting an
extension-host session: it opens one management connection, completes the
control handshake, asks `remoteextensionsenvironment.getEnvironmentData`, waits
for `remoteExtensionsScanner.whenExtensionsReady` and then calls
`remoteExtensionsScanner.scanExtensions(["en", undefined, undefined, undefined,
undefined])`. The same function backs the node extension-host pipe session, so
a hosted session and a scan never disagree about what is installed.

| Route | Surface |
|---|---|
| `GET http://127.0.0.1:<server port>/scan-extensions` | The launcher's own HTTP server (unauthenticated, loopback only) |
| `GET {base}/api/vscode/scan-extensions` | ttyx, behind the HTTP Basic credential |

The ttyx route is the one a client uses; `{base}` is ttyx's base path (`""` or
`/mounted`). It proxies the launcher route over loopback and answers with the
launcher's payload unchanged.

### Payload

```json
{
  "authority": "127.0.0.1:65535",
  "environment": {
    "appRoot": "/…/node_modules/@rustty/vscode-server-worker",
    "logsPath": { "$mid": 1, "scheme": "vscode-remote", "authority": "127.0.0.1:65535", "path": "/…" },
    "globalStorageHome": { "$mid": 1, "scheme": "vscode-remote", "authority": "127.0.0.1:65535", "path": "/…" },
    "workspaceStorageHome": { "$mid": 1, "scheme": "vscode-remote", "authority": "127.0.0.1:65535", "path": "/…" }
  },
  "extensions": [
    {
      "identifier": { "id": "rust-lang.rust-analyzer", "uuid": "…" },
      "version": "0.3.2836",
      "main": "./out/main",
      "browser": "./dist/browser.js",
      "extensionKind": ["workspace"],
      "activationEvents": ["workspaceContains:Cargo.toml"],
      "extensionLocation": {
        "$mid": 1,
        "scheme": "vscode-remote",
        "authority": "127.0.0.1:65535",
        "path": "/rust-lang.rust-analyzer-0.3.2836"
      }
    }
  ]
}
```

`authority` is the runtime's remote authority (`<host>:<port>` of its management
connection). `environment` carries the four fields the environment RPC answers
with; a field the runtime omits is omitted here too. Each element of
`extensions` is the runtime's own extension description, so it holds the
identifier, the version, the `main` and `browser` entry points, the declared
`extensionKind`, the activation events and the `vscode-remote` location the
host mints browser URIs from.

`extensionLocation.path` is the runtime's own absolute path for the extension,
so it points at one of two roots: the configured extensions directory (for an
operator-installed extension) or the runtime package's built-in extensions
directory (for a built-in one). The scan keeps those absolute paths because
the node extension host resolves an extension's entry point against them; the
resource route turns them into a rooted URL — `$GLOBAL` or `$BUILTIN` — as
described in section 11.

### Refusals

- The launcher answers `405` with `Allow: GET` to any other method, and `503`
  until the runtime has finished initializing.
- A scan that fails answers `502` with `{ "error": "scan_failed", "message": … }`.
- The ttyx route answers `503` with `{ "error": "vscode_not_configured" }` when
  no VS Code server is configured and `503` with
  `{ "error": "vscode_operation_failed", "message": … }` when the server is not
  running or the scan failed — in every one of those cases no connection is made
  to the runtime.
- An unauthenticated or wrongly authenticated request answers `401` and never
  reaches the runtime.

Both routes answer `Cache-Control: no-store`; the ttyx route gives up after
60 s, a little longer than the launcher's own connect, handshake and scanner
startup bounds add up to.

Verification: `cargo test vscode::scan` covers a running server returning the
descriptions, a not-configured and a stopped server reporting a reason without
scanning, an unauthenticated request and a failed scan; the launcher's own
`server/tests/scan-route.test.mjs` asserts the payload shape and that no
extension-host connection is opened.

