# Design

## Context

See proposal.md - Why. The state this design builds on:

- **Nothing removes an extension.** The supervisor's request enum has no install or uninstall variant (`src/vscode/mod.rs:142-148`), no route exists (`src/vscode/routes.rs:18-33`), and the launcher rejects any flag outside its whitelist (`packages/vscode/server/server.ts:199-201`) while requiring a local `.vsix` for `--install-extension` (`server.ts:217-218`).
- **Installation is directory-driven and restarts the server.** Startup and `POST /extensions/sync` stop the server, run `--install-extension <path> --force` per archive and start it again (`src/vscode/mod.rs:647-677`, `:777-808`); `discover()` accepts only regular `.vsix` files in `vsix_dir` (`:893-923`).
- **The Rust server cannot fetch anything.** No HTTP client and no TLS crate; the only outbound code is the loopback-only `http://` helper in `src/vscode/scan.rs:159-186`.
- **The launcher already owns an HTTP front and a management connection.** It intercepts `/healthz` and `/scan-extensions` before delegating to the runtime (`server.ts:411-483`), and opens the runtime's management connection for a scan (`packages/vscode/server/pipe/scan.ts:65-119`) over `ChannelClient` (`packages/vscode-protocol/src/channel.ts`).
- **The runtime already exposes extension management over that connection.** The `extensions` channel answers `install`, `uninstall`, `getInstalled`, `getManifest` and `download`, and emits `onDidInstallExtensions` and `onDidUninstallExtension` (worker bundle `out/server-main.js:40757-40820`). `install` takes any URI and downloads the non-`file:` ones through the server's download service (`:28763-28780`), enforces `engines.vscode` against the runtime version (`:28673`), and a removal whose target another installed extension depends on is refused (`:26429`). The scanner subscribes to install and uninstall events (`:28340`), and the running server also watches the extensions directory for additions made by another process (`:28914`).
- **The runtime's own gallery is a dead end.** `product.json` declares no `extensionsGallery` — every gallery call throws "No extension gallery service configured." — it is hash-pinned (`packages/vscode/server/tests/runtime.test.mjs`), no channel exposes a gallery query, and Open VSX answers the marketplace query protocol with 403. Signature verification is unavailable because `@vscode/vsce-sign` is absent from the runtime's dependency closure.
- **Open VSX answers over plain REST.** `GET /api/-/search` returns rows carrying `files.download`, `files.icon`, `files.sha256` and `verified`; `GET /api/{namespace}/{name}/{version}` adds `files.manifest`, `engines` and `allVersions`; manifest and archive requests redirect to a CDN, so a client must follow redirects. A search row carries no manifest, and the curated catalog is read from the app, not the registry.
- **The app hosts the browser kind only** (`packages/app/src/extensionHost/appHosts.ts:105-108`, `:242`), and the Extensions section reads the bootstrap's state without re-scanning on its own (`packages/app/src/components/settings/sections/extensions/ExtensionsSection.tsx:83-88`). A server restart is noticed by a 5 s status poll (`appHosts.ts:300-340`); nothing else triggers a re-bootstrap.

## Goals / Non-Goals

**Goals:**

- One user action from a gallery row to an installed or removed extension, with no VS Code server restart.
- A tab that lists the extensions ttyx is known to run, each installable and removable by identifier.
- No new dependency in the Rust server, and no change to the operator's `.vsix` path.
- Downloads confined to the configured registry, bounded in size, and checked against the hash the registry publishes.

**Non-Goals:**

- The runtime's own gallery client, the VS Code Marketplace, and signature verification.
- Extension packs, pre-release channels, target-platform builds, and per-extension enable or disable.
- Hosting node-kind extensions.
- Restating the dialog's section enumeration, which `add-general-settings-section` modifies concurrently.

## Decisions

### 1. The gallery is read through the launcher, not the browser and not Rust

```
packages/app                ttyx (Rust)              launcher (Node)          registry
  marketplace view --GET /api/vscode/gallery/*--> proxy --> fetch + cache ---------> Open VSX
  row action       --POST .../extensions/install--> supervisor --> route -------> download + install
```

The launcher proxies the registry's search, detail and icon reads, and caches manifests per identifier and version. The install path needs server egress anyway, so a server-side proxy adds no new requirement; it keeps the registry's base URL in one place, lets manifest reads be cached, and keeps working when only the server can reach the registry. The launcher already intercepts routes before delegating to the runtime, so this is the same shape as `/scan-extensions`.

*Alternatives considered:* the browser calling Open VSX directly — it sends `access-control-allow-origin: *`, so this is the least code, but it splits the registry configuration across client and server, loses caching, and breaks when the browser has no egress; a Rust HTTP client — a new TLS dependency for a read-only proxy, in a codebase that deliberately has none.

### 2. Install and removal run over the management connection's `extensions` channel

The launcher opens the management connection it already opens for a scan and calls `install` and `uninstall` on the `extensions` channel. The runtime performs the install inside the running server, updates its own scan and fires its events, so there is no restart, no new launcher CLI flag, and nothing staged in `vsix_dir`.

The spike settled the two shapes this path depends on. `install` takes `[uri, options]`, and the URI must carry the **remote scheme** — `vscode-remote://<authority>/<absolute path>` — because the channel's transformer rewrites a `file:` URI to `vscode-local:`, which the server cannot read, so the call never answers. `uninstall` takes the **installed extension itself**, not a bare identifier: the service reads `identifier`, `manifest` and `isApplicationScoped`, so the route resolves its target through `getInstalled` (user type) first. A removal that another installed extension depends on is refused with the runtime's own sentence — "Cannot uninstall 'X' extension. 'Y' extension depends on this." — which the route reports as that extension's error.

*Alternatives considered:* the CLI path — download, stop the server, `--install-extension <file> --force`, start again — which is proven and reuses `Sync`, but restarts the server on every click and needs an `--uninstall-extension` flag the launcher does not have; pushing a gallery manifest and calling `installFromGallery`, which fails on the protocol mismatch and on signature verification.

**Fallback.** If the spike that opens the task list shows the channel cannot carry an install, the same API is served by the CLI path: the launcher's downloader writes the archive, the supervisor follows the `Sync` sequence, and the launcher gains `--uninstall-extension` forwarding to the runtime CLI. The routes, the app and the specs do not change.

### 3. The launcher downloads, then installs from a local file

This refines the sketch in which the runtime fetched the registry URL itself. The launcher downloads the archive into a cache directory under the configured user-data directory, caps its size, verifies the `sha256` the registry publishes for that version, and calls `install` with the archive addressed under the host's remote authority. The runtime then only ever reads a local file, never the network.

The refinement buys three things the runtime's downloader does not offer: a size cap, an integrity check against the registry's published hash, and a single component that talks to the registry — which is also where the confinement of decision 5 is enforced. The launcher's gallery proxy needs an HTTP client regardless, and Node's fetch follows the registry's CDN redirects.

The cache directory is not `vsix_dir`: startup installs every archive it finds there, so a downloaded file left behind would reinstall an extension the user removed. Downloaded archives are deleted once the install resolves, successfully or not.

*Alternative considered:* passing the registry URL straight to `install` and letting the runtime download — least code, but no size cap, no hash check, and the channel call blocks for the whole download.

### 4. Dependencies are resolved by the launcher from registry manifests

With no gallery configured the runtime resolves no dependencies and does not validate them (`out/server-main.js:26152-26155`), so an extension with unmet `extensionDependencies` installs and then fails at activation. The launcher walks the declared dependencies breadth-first over the manifests it already reads, installs each once in dependency order, and reports every outcome. A dependency that cannot be installed stops the install and is reported by identifier.

### 5. Downloads are confined to the configured registry

The install route takes an identifier and an optional version, never a URL. The launcher resolves the download location from the registry's own answer and refuses any location whose host is not the configured registry's host. Without this an authenticated caller could use the server as a fetch proxy.

### 6. The compatible tab is a catalog, not a verdict

A second sub-tab lists the extensions ttyx is known to run. Its source is `packages/vscode/extension.json`, a mapping from host kind (`browser`) to entries keyed by `publisher.name`, each carrying a declared version range. The app imports that file as JSON through the package's exports map, so the list needs no registry round-trip. Each row resolves install and removal by identifier alone: install goes to the registry and takes its latest version, and the declared range is shown as text and never parsed — the registry's versions, not the catalog's ranges, decide what installs. Whether an installed extension is listed as installed comes from the hosts' own scan, the same state the marketplace's installed view reads.

### 7. Mutations are serialized and reported per extension

New supervisor requests for install and removal go through the same single channel as `Sync` and `Restart`, so a mutation cannot race a re-sync or a restart. The result mirrors the existing install result: one entry per extension with its identifier, version, outcome and a bounded error. A removal the runtime refuses is an error, never a silent success. Child process output stays out of every response, as it does today.

The spike measured the channel leg at about a second for a 53 MB registry archive, download excluded, so one synchronous call per mutation is enough and no job identifier is needed. A route's timeout still has to cover the launcher's own download, which is what bounds a mutation's wall time. The reply's version field was absent for a real archive, so a route reports the version it resolved from the registry rather than the one the reply carries.

### 8. The app re-bootstraps after a mutation, and only then

The app calls `rebootstrap()` when an install or removal resolves — ending the running sessions, re-fetching the scan and starting a new browser worker. A failed mutation re-bootstraps nothing. The section's mount effect stays as it is: opening the section never re-scans on its own.

### 9. The registry is configuration

A new server flag names the registry's base URL and defaults to `https://open-vsx.org`; `/api/vscode/status` reports it, so the marketplace can show which registry it is browsing. An unreachable registry is a reported state with a retry, never an empty gallery.

### 10. The trust posture is stated, not prompted

One click, no confirmation dialog. A row shows the publisher verification the registry reports, and nothing claims the downloaded code is verified — this path has no signature verification, exactly like the operator's local `.vsix` installs. Whether an installed extension runs keeps following `--browser-extension-host`; the marketplace says so when installed extensions are not hosted. Removal keeps the extension's stored data, so a reinstall restores its state.

### 11. Routes and surfaces

```
GET  {base}/api/vscode/gallery/search?query=&offset=&size=&sortBy=
GET  {base}/api/vscode/gallery/extensions/{namespace}/{name}[/{version}]
GET  {base}/api/vscode/gallery/icon?path=<registry-relative path>
POST {base}/api/vscode/extensions/install      { "id": "...", "version"?: "..." }
POST {base}/api/vscode/extensions/uninstall    { "id": "..." }
```

Gallery reads are GETs under the existing authenticated nest; the two mutations are POSTs, so they inherit the same-origin check that already covers non-GET `/api/vscode/` paths. Failures reuse the `{ error, message }` envelope, and every route refuses with a reported reason when the integration is not configured or the server is not running. The icon route refuses a path that is absolute or leaves the registry base. The app gains a typed client beside `packages/app/src/utils/vscodeApi.ts` and a marketplace view beside the existing Extensions section, which keeps its installed tabs and gains a registry tab and a compatible tab — the second listing the curated catalog instead of the registry.

## Risks / Trade-offs

- **Installing into a running server is new for ttyx** — today's spec stops the server before installing, to avoid racing its data directories. → The runtime's own extension management installs this way, and the spike that opens the task list exercises it against a live server before anything else is built; the CLI path stays as the fallback.
- **The server downloads and installs third-party code** — a browser-kind extension runs in the page origin with ttyx's session. → Confinement to the registry host, a size cap, the registry's published hash, and hosting still gated by the opt-in. There is no signature verification; the marketplace says so rather than implying otherwise.
- **A large archive can outlast a request** — the channel call carries a timeout, and the supervisor serializes requests. → The spike measures a large install; if it is too slow, a mutation becomes a job the app polls, without changing the shape of the routes.
- **Open VSX is a third-party service whose API can drift** → Parsing is tolerant, the base URL is configuration, and an unexpected answer is reported as unavailable rather than as an empty gallery.
- **A removal can be refused by a dependent** → The refusal is reported verbatim; this change offers no cascade.
- **The dialog's section enumeration still omits Extensions** — `add-general-settings-section` modifies that requirement concurrently. → This change does not restate it; whoever syncs the specs next folds Extensions in.

## Migration Plan

Additive, with no data migration:

1. The spike settles the channel path; the routes, the launcher proxy and the app's view land behind the existing `--vscode-server` configuration, with the registry defaulting to Open VSX.
2. With the VS Code server not configured or stopped, every marketplace route reports a reason and nothing else changes; the installed list keeps working from the scan.
3. Rollback is not using the marketplace: nothing is persisted beyond the extensions the user installed, and removing them returns the server to its previous state.

## Open Questions

- Whether icons stay proxied through the launcher if the extra hop proves slow for a page of rows.
