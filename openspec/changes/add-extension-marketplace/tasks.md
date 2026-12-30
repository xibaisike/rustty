# Tasks

## 1. Spike: install and remove over the management connection

- [x] 1.1 Add a runnable spike that opens the management connection the scan uses and calls `extensions.install` with a `file:` URI for a small local `.vsix` against a running runtime, and verify the extension appears in the next `scanExtensions` answer while the server pid is unchanged; record in design.md whether `transformIncomingURI` leaves a `file:` URI untouched and whether the scan is fresh the moment `install` resolves
- [x] 1.2 Extend the spike to `extensions.uninstall` for that extension and to a removal refused by a dependent, and verify the scan drops the removed extension and that the refused removal reports an error naming the dependent
- [x] 1.3 Measure a large install through the channel with a real registry archive, and record in design.md whether one synchronous call suffices or a job identifier is needed; if a job is needed, update design.md and this task list before group 4 starts
- [x] 1.4 Not applicable: 1.1 to 1.3 all passed, so no CLI fallback was recorded; design.md decision 2 already names the routes that stay unchanged if the channel path ever fails

## 2. Launcher: registry client and gallery routes

- [x] 2.1 Implement a registry client in `packages/vscode/server` for search, detail, manifest and icon reads against a configurable base URL, following the registry's CDN redirects and caching manifests per identifier and version, and verify unit tests cover a parsed search row, a parsed detail, a manifest read and a followed redirect
- [x] 2.2 Add the curated catalog `packages/vscode/extension.json` and the package's `./extension.json` export so the app imports it as JSON, and verify tests cover a browser-kind mapping carrying a declared version range and an empty catalog
- [x] 2.3 Add launcher routes for gallery search, extension detail and icon bytes, each refusing a location or path that leaves the configured registry, and verify tests cover a foreign host, an absolute icon path, and that answering a gallery request opens no extension-host connection
- [x] 2.4 Document the gallery routes and their payloads in `packages/vscode/EXTENSION-HOST-METADATA.md` and verify the documented paths match the routes

## 3. Launcher: install and removal

- [x] 3.1 Implement the dependency walk over registry manifests — breadth-first, each identifier once, dependency order — and verify unit tests cover a chain, a diamond, a cycle, and a dependency that is already installed
- [x] 3.2 Implement the downloader: fetch into a cache directory under the configured user-data directory and never into `vsix_dir`, enforce a size cap, verify the registry's published `sha256`, and delete the archive once the install resolves, and verify tests cover a hash mismatch, an oversized archive, a foreign host, and that `vsix_dir` is left untouched
- [x] 3.3 Add launcher routes that install by identifier with an optional version and remove by identifier, over the management connection the spike settled on, returning one outcome per extension, and verify tests cover a successful install, a failing dependency, a refused removal, and a failure whose response carries no child process output
- [x] 3.4 Document the install and removal routes, the cache directory and the confinement rules in `packages/vscode/EXTENSION-HOST-METADATA.md`, and verify the documented paths match the routes

## 4. Rust server: configuration and routes

- [x] 4.1 Add the registry flag to `src/config.rs` with its documented default, report it on `Status`, and update `Config::test_default()` and the `src/lib.rs` struct literals, and verify `cargo test` covers the default and an explicit value
- [x] 4.2 Add supervisor requests that install and remove by identifier through the existing supervisor channel, so a mutation cannot race a re-sync or a restart, and verify `cargo test` covers a mutation serialized against a concurrent sync and a stopped server reporting a reason without contacting the runtime
- [x] 4.3 Add the authenticated gallery and mutation routes under `/api/vscode` with the `{ error, message }` envelope, and verify `cargo test` covers an unauthenticated request, a cross-origin mutation, the base path, and that the existing `GET /extensions` and `POST /extensions/sync` still answer
- [x] 4.4 Document the flag and the routes in `README.md` and verify the documented paths match the routes

## 5. App: marketplace view

- [x] 5.1 Add a typed client for the gallery and mutation routes beside `packages/app/src/utils/vscodeApi.ts`, with shape guards and a typed error, and verify unit tests cover a parsed search page, a parsed detail, and an error envelope
- [x] 5.2 Add the marketplace view beside the existing Extensions section, with the installed and marketplace views, search, paging, and a row showing name, publisher, version, verification mark and one action, and verify a component test asserts the row's fields and that the installed view is active when the section opens
- [x] 5.3 Add the 兼容插件 sub-tab under Marketplace, list the catalog's extensions by identifier with their declared version range shown as text, offer install for a not-installed catalog entry and removal for one the hosts' scan reports installed, and show an empty state when the catalog holds nothing, and verify component tests cover each
- [x] 5.4 Implement the row's action states — install, remove, update, in progress, and a reported failure including a refused removal — and verify component tests cover each, including that a row in progress offers no second action
- [x] 5.5 Re-bootstrap the extension hosts when a mutation resolves and not when it fails, and verify a test asserts that a successful install ends the sessions and re-fetches the scan while a failed one leaves them running
- [x] 5.6 Render the unavailable state with a retry when the registry cannot be reached, and the not-hosted note when the extension-host opt-in is off, and verify component tests cover both

## 6. Integration checks

- [ ] 6.1 Install a browser-kind extension from the catalog through the app against a running ttyx server, and verify it appears in the installed list, is hosted by the browser worker, and the VS Code server pid is unchanged
- [ ] 6.2 Remove that extension and verify it leaves the installed list, that no session is initialized with it, and that its stored data survives a reinstall
- [ ] 6.3 Verify the operator `.vsix` path and the existing language session behave as before with the marketplace in place, and that a stopped or unconfigured VS Code server reports a reason on every marketplace route

## Workflow follow-up

- Archive the change after the project's review requirements are satisfied.
- Verify the archived result.
- When `add-general-settings-section` syncs the `app-settings` section enumeration, fold Extensions into that list.
