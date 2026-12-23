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
| `GET http://127.0.0.1:65535/scan-extensions` | The runtime's own extension scan (section 12) |
| `GET http://127.0.0.1:65535/gallery/…` | The configured registry's gallery (section 13) |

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
authority and the extensions alone: the runtime's environment data describes the
server's own paths, which a client has no use for.

### Payload

```json
{
  "authority": "127.0.0.1:65535",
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
        "path": "$GLOBAL/rust-lang.rust-analyzer-0.3.2836"
      }
    }
  ]
}
```

`authority` is the runtime's remote authority (`<host>:<port>` of its management
connection). Each element of `extensions` is the runtime's own extension
description, so it holds the identifier, the version, the `main` and `browser`
entry points, the declared `extensionKind`, the activation events and the
`vscode-remote` location the host mints browser URIs from.

`extensionLocation.path` names the root the extension lives in rather than the
absolute path the runtime reported: `$GLOBAL` for the configured extensions
directory, `$BUILTIN` for the runtime package's built-in extensions directory —
the markers the resource route resolves, as described in section 11. A location
no root holds keeps the path the runtime reported. The node extension host
resolves an extension's entry point against the absolute path, so it turns the
marker back into one through the roots the status reported
(`packages/extension-host/src/services/roots.ts`).

The launcher route keeps the runtime's own payload, environment data included;
only the ttyx route reduces it.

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

## 13. Extension gallery routes

Added by change `add-extension-marketplace`. The gallery routes read the
extension registry the launcher was started with — `--gallery-url <http(s) URL>`,
which ttyx passes from its own configuration. The three read routes below answer
from the registry alone: no management connection is opened and no extension-host
session starts. The two mutations are described in section 14. Without the flag
every gallery route reports that no registry is configured.

| Route | Answers |
|---|---|
| `GET /gallery/search?query=&offset=&size=&sortBy=` | One page of the registry's search results |
| `GET /gallery/extensions/{namespace}/{name}[/{version}]` | One extension's detail; the version defaults to the registry's latest |
| `GET /gallery/icon?path=<registry-relative path>` | An icon's bytes, from a path under the registry |

`offset` is 0–10000 and `size` is 1–50, both defaulting to 0 and 25; `sortBy` is
one of `relevance`, `downloadCount`, `rating` and `timestamp`, and is omitted
when absent. `query` is truncated at 200 characters.

ttyx proxies the same three reads behind its own credential and base path:
`GET {base}/api/vscode/gallery/search`,
`GET {base}/api/vscode/gallery/extensions/<namespace>/<name>[/<version>]` and
`GET {base}/api/vscode/gallery/icon?path=…`. The proxy passes the launcher's
status and `{ error, message }` body through, apart from a status the
launcher's routes never answer, which becomes `502`.

### Payload

```json
{
  "registry": "https://open-vsx.org",
  "offset": 0,
  "totalSize": 595,
  "extensions": [
    {
      "id": "redhat.java",
      "namespace": "redhat",
      "name": "java",
      "version": "1.60.2026121908",
      "displayName": "Language Support for Java(TM) by Red Hat",
      "description": "Java Linting, Intellisense, formatting, …",
      "publisher": "redhat",
      "publisherDisplayName": "Red Hat",
      "verified": true,
      "downloadCount": 49775071,
      "averageRating": 5,
      "timestamp": "2026-12-19T08:15:38.281422Z",
      "iconPath": "/api/redhat/java/1.60.2026121908/file/icon.png",
      "deprecated": false,
      "license": "EPL-2.0",
      "categories": ["Programming Languages"],
      "tags": ["java"],
      "runnable": false,
      "compatible": true,
      "engineRange": "^1.106.0",
      "dependencies": ["redhat.vscode-xml"]
    }
  ]
}
```

The detail route answers `{ "registry": …, "extension": { … } }` with the same
entry shape. An entry never carries the archive's location: a client installs by
identifier, and the launcher resolves the download itself.

The three facts at the end of an entry are read from the extension's own
manifest, which the registry serves beside the archive:

- `runnable` is `true` when the manifest declares a `browser` entry point — the
  rule ttyx's own host applies — `false` when it declares none, and `null` when
  the manifest could not be read.
- `compatible` is `true` when the manifest declares no `engines.vscode` or
  declares a range that covers the runtime version (the version in the runtime's
  `product.json`), `false` when the range does not, and `null` when either side
  cannot be read.
- `dependencies` is the manifest's `extensionDependencies`.

A search row whose detail the registry does not answer is still listed, with
unknown facts. Manifests are cached per identifier and version, so a row asked
for twice costs one read.

### Confinement

The launcher requests only locations under the configured registry base, and
only the registry's own redirects are followed — at most five hops, to `http`
or `https` alone. A version's hash is not a field of the detail but a `.sha256`
file the detail names; the launcher reads that file, capped at 4 KiB, and
caches the digest per identifier and version. A location the registry names off that base is dropped rather
than fetched, so a row loses an icon or an archive instead of the launcher
reaching somewhere it was not pointed at. The icon route takes a registry
relative path: an absolute URL, a protocol-relative path and a path outside a
configured base path are all refused. Answers are capped — 4 MiB for JSON and
2 MiB for an icon — and an icon must answer with an image content type.

### Refusals

- `503` with `{ "error": "gallery_not_configured" }` when no `--gallery-url`
  was given, and the launcher's own `503 not ready` until the runtime has
  finished initializing.
- `405` with `Allow: GET` for any other method.
- `400` with `gallery_bad_request` for an unusable `size`, `offset`, `sortBy`,
  icon `path` or detail path; `gallery_location_refused` for a path that leaves
  the registry; `gallery_bad_identifier` and `gallery_bad_version` for an
  identifier or version that is not one.
- `404` with `gallery_not_found` for an unknown gallery path and for an
  extension the registry does not have.
- `502` with `gallery_unreachable`, `gallery_failed`, `gallery_invalid`,
  `gallery_too_large` or `gallery_not_an_image` when the registry cannot be
  reached, answers an error, answers something unreadable, answers too much, or
  answers an icon that is not an image.

Every failure is `{ "error": …, "message": … }`. JSON answers carry
`Cache-Control: no-store`; an icon carries `Cache-Control: private, max-age=3600`.

Verification: `server/tests/gallery-routes.test.mjs` asserts the payloads, the
facts for a browser entry, a main-only extension, an unsatisfied engine range
and an unreadable manifest, the icon refusals, and that answering a gallery
request opens no extension-host connection; `server/tests/gallery-registry.test.mjs`
covers the client itself, including a followed redirect and the confinement;
`server/tests/gallery-engine.test.mjs` covers the engine ranges.
## 14. Extension install and removal routes

Added by change `add-extension-marketplace`. The two mutations run through the
runtime that is already serving: one management connection, the control
handshake, and calls on the `extensions` channel. No extension-host session
starts, the VS Code server is not restarted, and nothing is written to the
operator's `.vsix` directory.

| Route | Body | Answers |
|---|---|---|
| `POST /gallery/install` | `{ "id": "publisher.name", "version"?: "1.2.3" }` | The extension and its uninstalled dependencies, installed |
| `POST /gallery/uninstall` | `{ "id": "publisher.name" }` | The installed extension, removed |

ttyx proxies them as `POST {base}/api/vscode/extensions/install` and
`POST {base}/api/vscode/extensions/uninstall`, behind its credential and the
same-origin check that already covers every non-GET `/api/vscode/` path. Both
travel the supervisor's request channel, so a mutation cannot race a re-sync or
a restart; a backend that is not running answers `503` with
`{ "error": "vscode_operation_failed" }` and asks the runtime nothing.

### What an install does

1. **Plans.** The launcher walks the extension's declared `extensionDependencies`
   over the same registry manifests the gallery rows read — breadth-first, each
   identifier once — and orders the result so that every dependency precedes
   what depends on it. A dependency the runtime already has is neither read nor
   planned; a cycle drops its back edge instead of looping.
2. **Downloads.** Each planned archive is streamed into
   `<user-data-dir>/gallery-cache/`, capped at 256 MiB and at four minutes —
   an archive is minutes where a manifest is seconds — and checked against the
   digest in the `.sha256` file the registry names for that version. A version
   the registry publishes no readable hash for is refused, and so is a
   location the registry named off its own base — the download then never
   starts.
3. **Installs.** Each archive is handed to the runtime's `extensions.install`
   as `vscode-remote://<authority>/<absolute path>`. The channel's URI
   transformer rewrites a `file:` URI to `vscode-local:`, which the server
   cannot read and which never answers, so the remote scheme is the one a
   caller must use. The runtime replaces an installed version, which is what
   makes an update the same call as an install.
4. **Cleans up.** The archive is deleted once the call resolves, successfully or
   not, so the cache directory holds nothing between requests.

A step that fails stops the install: the remaining steps are not attempted, so
an extension is never reported installed on top of a dependency that is
missing.

### Payload

```json
{
  "registry": "https://open-vsx.org",
  "results": [
    { "id": "redhat.vscode-xml", "version": "0.15.0", "ok": true },
    { "id": "redhat.java", "version": "1.60.2026121908", "ok": false, "error": "…" }
  ]
}
```

One entry per attempted extension, in install order, each with the version the
registry resolved — the runtime's own reply does not always carry one. A failed
entry carries a bounded `error`; nothing else of the runtime's is echoed, and
no child process output reaches a response.

A removal answers the same envelope with a single entry. The runtime's
`uninstall` takes the installed extension itself rather than a bare
identifier — it reads `identifier`, `manifest` and `isApplicationScoped` — so
the route resolves its target through `getInstalled` first. Stored data is
kept, so installing the extension again restores its state. A removal another
installed extension depends on is refused by the runtime, and the refusal is
that entry's `error` rather than a silent success.

### Refusals

- `405` with `Allow: POST` for any other method.
- `400` with `gallery_bad_request` for a body that is not a JSON object or
  names no identifier; `413` with `gallery_body_too_large` for a body over
  64 KiB; `400` with `gallery_bad_identifier` for an identifier that is not a
  namespace and a name.
- `404` with `gallery_not_installed` when a removal names an extension the
  runtime does not have.
- `502` with `gallery_runtime_unavailable` when the runtime refuses the
  management connection.
- A plan that cannot be built answers the registry's own code — `gallery_not_found`,
  `gallery_manifest_unavailable`, `gallery_unreachable` — with the extension it
  failed on named in the message.
- Every other failure of a single extension — an unreachable archive, a hash
  mismatch, an oversized archive, a refusal from the runtime — is that
  extension's entry in `results`, not an error status.

Verification: `server/tests/gallery-install-routes.test.mjs` drives both routes
against a registry and a runtime fixture — a successful install with its
dependency in order, a dependency that fails and stops the install, a refused
removal whose response carries no runtime output, a successful removal, the
method and body refusals, an extension that is not installed, and a runtime
that refuses the management connection; `server/tests/gallery-plan.test.mjs`
covers the walk (chain, diamond, cycle, installed dependency) and
`server/tests/gallery-download.test.mjs` the cache directory, the hash, the cap
and the confinement.
