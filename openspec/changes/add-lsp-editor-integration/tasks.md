# Tasks

## 1. Backend: registry and configuration

- [x] 1.1 Add the `--lsp-config <FILE>` CLI flag and `Config` field, defaulting to `None`, and set `lsp_config: None` explicitly in the desktop `Config` literal in `src-tauri/src/main.rs` (mirroring `engines_config`); verify with config-parsing unit tests (flag present/absent) and `cargo test config`.
- [x] 1.2 Implement the `LspRegistry` model and loader in a new `src/lsp/` module: reads only the `lsp` key of the named document, validates preset ids with the engine-name charset rules, requires a non-empty `cmd`, rejects NUL bytes, tolerates unknown per-preset keys, keeps `env` values and `maxMemoryMb` server-side only, and fails startup fast on an unreadable/invalid file; verify with unit tests covering valid, invalid, foreign-keys-ignored, and unknown-preset-keys documents (`cargo test lsp`).
- [x] 1.3 Port the 17 terax-ai presets into a new `lsp` section of the repository `config.json` (engines field naming; extension → LSP-languageId `languages` maps; rust-analyzer's slimming `initializationOptions` and `CARGO_BUILD_JOBS` env; install hints), and add a structural test asserting the repository document parses into the registry the way the engines config test does; verify via `cargo test` on that structural test.

## 2. Backend: catalog and detection endpoint

- [x] 2.1 Implement `GET /api/lsp/servers` in `src/lsp/`: batch PATH detection per preset via `editor::locate_in_path`, projection `{id, name, languages, initializationOptions, install, detected}` with no `env` values serialized, mounted behind the shared auth middleware in `src/lib.rs` (routes stay mounted with an empty registry); verify with integration tests using a controlled PATH (found → absolute path, missing → null, unauthenticated → rejected, response contains no env values) and the README server-flag table gains the `--lsp-config` row rendered correctly.

## 3. Backend: WebSocket bridge

- [x] 3.1 Implement workspace-root resolution (walk up the preset's `rootMarkers` from the file's directory, clamp at the file root, file-root fallback, reject paths resolving outside the file root); verify with unit tests for marker-ancestor, fallback, and containment cases.
- [x] 3.2 Implement the `/ws/lsp?preset=<id>&path=<file>` upgrade handler and session spawn behind the shared auth middleware: registry-only argv with `${secret:NAME}` resolution via `resolve_secret_refs`, child cwd = resolved root, `tokio::process::Command` with piped stdio, error frame + close for unknown presets, and a `ready` control frame carrying the absolute root and file root; verify with an integration test driving a scripted stub child (e.g. a small echo program) over a real socket: ready frame arrives, unknown preset yields an error frame and no process, and extra client-supplied command fields have no effect.
- [x] 3.3 Implement the framing codec and lifecycle: strip `Content-Length` framing child→socket (one complete JSON-RPC message = one text frame, batched stdout reads stay separated), re-apply framing socket→stdin, periodic pings with missed-pong treated as closure, bounded stderr-tail capture, `exit` frame (code or signal + tail) followed by close, and kill-and-reap of the child on any socket close; verify with tests against the stub child (framing round-trip incl. two-messages-in-one-read, socket close kills the child, child death delivers a bounded exit frame).

## 4. ui-kit: LSP client and CodeEditor seam

- [x] 4.1 Implement the JSON-RPC engine, the three-method `LspTransport` interface, minimal v1 protocol types, the initialize handshake (before any synchronization), incremental document sync (open/change/save/close with version tracking), and the server-request responder (`workspace/configuration`, `window/workDoneProgress/create`, `client/registerCapability`, `client/unregisterCapability`, `workspace/workspaceFolders`, `-32601` for unknowns) under `packages/ui-kit/src/monaco/lsp/`; verify with vitest unit tests against a mock transport scripted as a fake server (handshake ordering, incremental change payloads, each shimmed request answered).
- [x] 4.2 Implement the monaco provider bridge: diagnostics → `setModelMarkers` (severity/range/message/source), completion (+resolve), hover, signature help, definition, references, document formatting, and document symbols, registered against the loaded runtime on bind and fully disposed (markers cleared) on unbind; verify with vitest using the kit's monaco test stub driving a scripted fake server (each provider round-trips one request; unbind clears markers and registrations).
- [x] 4.3 Implement the built-in semantic-services mute flip: first bind of a smart-service language (TS/JS, JSON, CSS, HTML) disables monaco's built-in semantic validation for it, last unbind restores it; verify with a unit test asserting the flip sequence over interleaved bind/unbind calls.
- [x] 4.4 Add the optional `lsp` binding prop to `CodeEditor` (attach client to the mounted editor and model on mount, release on prop removal/replacement and on unmount; unbound editors byte-identical in behavior) and export the client/transport API from the monaco subpath `index.ts`; verify with kit component tests (bind-on-mount, release-on-unmount, unbound-unchanged) plus `npm run typecheck` in `packages/ui-kit`.
- [x] 4.5 Add Storybook coverage for the LSP-bound code editor (a story with a scripted in-memory transport) following the kit's surface conventions; verify `npm run storybook:coverage` in `packages/ui-kit` passes with the new story counted.

## 5. App: catalog and session layer

- [x] 5.1 Add `packages/app/src/utils/lspApi.ts`: catalog fetch against `GET /api/lsp/servers` (base-path aware like the other API utils) and the `/ws/lsp` URL builder; verify with vitest unit tests on mocked fetch (empty catalog, failure shape, URL construction with preset and path params).
- [x] 5.2 Add the catalog model/controller following the app's MVC layout: fetched once at app start, refreshed on demand (settings-section open), inverted into extension → `{presetId, lspLanguageId}` lookup; verify with model/controller tests (lookup inversion across multi-extension presets, refresh replaces state, failed fetch degrades to empty without throwing).
- [x] 5.3 Implement the session manager: `LspTransport` over WebSocket, sessions keyed `(presetId, resolved root)` with containment-based joining (a file under an existing session's reported root joins it), per-editor refcounting with socket close on last release, `ready`-frame-driven `initialize` (rootUri/workspaceFolders from the reported root, document URIs from the reported file root), and exit handling (mark dead, unbind editors, sonner toast with the stderr tail); verify with unit tests over a mock socket (share/join/spawn decisions, refcount release closes, exit frame triggers toast + unbind).

## 6. App: settings LSP section

- [x] 6.1 Add the LSP enablement persisted store via `settings/persistence.ts` (versioned envelope, preset id → boolean, absent = enabled, corrupt/foreign-version payload falls back to defaults, reset clears); verify with store unit tests including the corrupt-payload fallback.
- [x] 6.2 Add the `lsp` section to the settings registry between Files and Agents and implement `components/settings/sections/lsp/LspSection.tsx`: read-only rows (name, covered extensions, detection status — checking / resolved path / not found — install hint command + docs link while not found), immediate-apply enable switch wired to the 6.1 store, catalog refetch on section open, empty-registry explanation, no create/edit/delete affordances, no dirty-guard registration; verify with section component tests and updated `SettingsDialog` tests asserting the new section order, plus the existing e2e `settings-sections.spec.ts` updated and passing.

## 7. App: editor wiring

- [x] 7.1 Wire FileEditor attachment: on open, look up the extension in the catalog, attach only when the preset is enabled AND detected, acquire/release the session around mount, and degrade silently to syntax-only when the catalog is empty, the fetch failed, or no preset claims the file; verify with FileEditor tests (attach on eligible open, no attach when disabled/undetected/unclaimed, release on unmount) over a stubbed session manager.
- [x] 7.2 Send the document-saved notification to the attached session after a successful text-endpoint save only (never after conflict or error); verify with FileEditor save tests asserting notify/no-notify per outcome.
- [x] 7.3 Feed `documentSymbol` results from the attached session into the CodeEditor breadcrumb `symbols` prop with cursor-enclosing tracking and symbol navigation; verify with a wiring test (symbols prop populated from a scripted symbol response; selection reveals the range).

## 8. Integration verification

- [x] 8.1 Add an end-to-end spec (`packages/app/e2e/lsp.spec.ts`): start the server with a test `--lsp-config` and a file root containing a marked project, open a matching file in the monaco editor against a language server available in the test environment (skip gracefully when its binary is absent), and assert server-driven behavior lands in the editor (e.g. diagnostics markers or completion items appear) and the child is gone after the tab/socket closes; verify `npx playwright test lsp` passes locally.
- [x] 8.2 Run the full gate — `cargo test`, `npm test` (workspace vitest), `biome check .`, `npm run typecheck` in ui-kit and app, and `openspec validate add-lsp-editor-integration --strict` — and confirm every suite and the validation pass with the change's deltas included.

## Workflow follow-up

- Archive `add-settings-dialog-sections` before this change (the `app-settings` delta stacks on its in-flight capability; the MUST-archive-after note lives in the delta header).
- Archive this change after the project's review requirements are satisfied, then verify the archived specs (`lsp-runtime` created; `ui-kit`, `file-explorer`, `app-settings` merged) with `openspec list --specs`.
