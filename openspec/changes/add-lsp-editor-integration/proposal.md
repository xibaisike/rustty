# Proposal

## Why

ttyx's Monaco editor surfaces are syntax-only: no diagnostics, completion, hover, or code navigation. The terax-ai project has a proven LSP stack (preset catalog, PATH detection, refcounted sessions with crash and idle discipline), but it is shaped for a desktop app — CodeMirror plus Tauri `invoke` commands running everything on the local machine. ttyx is a browser talking to an axum server that owns the files, so language servers must run **server-side** and speak to the editor over a WebSocket bridge. This change ports that stack into ttyx's architecture: opening a file in Monaco acquires a language-server session automatically when a matching CLI is installed on the server, and a new Settings tab shows which servers the server's `PATH` provides.

## What Changes

- **Server-side LSP runtime**: a new `--lsp-config <FILE>` flag loads an `lsp` registry key from a shared JSON config document (the repository `config.json` gains the section, same file `--engines-config` already points at). Engines conventions throughout: clients spawn **by preset id only and never send argv**; a named-but-invalid file fails startup fast; preset ids follow the engine-name charset rules; `env` values (including `${secret:NAME}` refs resolved via the existing `resolve_secret_refs`) never appear in any API response. No flag = empty registry: endpoints stay mounted, the catalog is empty, every spawn is rejected.
- **Catalog + detection API**: `GET /api/lsp/servers` merges the registry with batched PATH detection (reusing `editor::locate_in_path`) and serves the browser-safe projection `{id, name, languages, initializationOptions, install, detected}`.
- **LSP WebSocket bridge**: `GET /ws/lsp?preset=<id>&path=<file>` (shared auth middleware) resolves the workspace root by walking the preset's `rootMarkers` up from the file, clamped to `--file-root` with the file root itself as fallback; spawns the preset CLI with piped stdio (the `tokio::process` precedent from agent runs); strips LSP `Content-Length` framing so one JSON-RPC message equals one WS text frame (the `/ws/agent` attach → frames → exit-frame pattern); reports child exit with a stderr tail; kills the child when the socket closes — sessions die with the tab.
- **ui-kit LSP client**: a hand-rolled, transport-agnostic JSON-RPC/LSP client in `@ttyx/ui-kit/monaco` wired against the vendored AMD monaco runtime — deliberately **not** `monaco-languageclient`, which would require npm `monaco-editor` and collide with the vendored-artifact design. v1 features: incremental document sync, diagnostics → markers, completion (+resolve), hover, signature help, definition, references, document formatting, and `documentSymbol`; a server→client request shim (answering `workspace/configuration` and friends, ported from terax's transport); and muting monaco's built-in TS/JSON/CSS/HTML semantic workers for LSP-covered languages so diagnostics do not double up. `CodeEditor` gains an optional `lsp` prop binding one client to the mounted editor and model.
- **App integration**: a session map keyed `(presetId, root)` refcounts open editors per tab; a successful file save sends `didSave`; `documentSymbol` results feed the kit's existing (currently unused) breadcrumb `symbols` prop; extension → preset lookup comes from the served catalog, inverting its `languages` maps (extension → LSP languageId).
- **Settings "LSP" tab**: a read-only section in the existing settings dialog — one row per catalog entry showing name, covered extensions, detection status (`checking… / <path> / not found on PATH`), and install hints — plus a per-device enable switch persisted through the existing settings persistence store. **Detected ⇒ active by default**; the tab is the opt-out. No catalog editing from the browser (that would reopen the arbitrary-command surface the preset-id rule closes).
- **Desktop parity**: the Tauri shell builds `lsp_config: None`, shipping without LSP exactly as it ships without an engines registry; a bundled default catalog is a possible follow-up.
- **Preset data**: the 17 terax-ai presets (TypeScript, rust-analyzer, pyright, ruff, gopls, clangd, zls, lua-ls, ruby-lsp, intelephense, yaml-ls, bash-ls, json-ls, css-ls, html-ls, svelte-ls, vue-ls, sourcekit) port into the dev `config.json` `lsp` section, including rust-analyzer's memory-slimming `initializationOptions`.

No breaking changes: one new server flag, two new routes, one optional kit prop, one new settings section; every surface degrades to today's behavior when no `lsp` registry is configured. Deferred to later changes: RSS memory budgets, rename, code actions, inlay hints, workspace symbols, browser-side catalog editing (engines-style `PUT`), desktop-bundled presets.

## Capabilities

### New Capabilities

- `lsp-runtime`: the server's language-server process runtime — registry loading and validation from `--lsp-config`, the catalog/detection HTTP endpoint, the WebSocket stdio bridge, workspace-root resolution, and child-process lifecycle (spawn by preset id, exit reporting, kill on disconnect).

### Modified Capabilities

- `ui-kit`: adds requirements for the editor surfaces' LSP seam — the transport-agnostic LSP client (JSON-RPC engine, provider registration, marker updates, server-request shim), the `CodeEditor` `lsp` binding prop, and built-in semantic-worker muting for LSP-covered languages.
- `file-explorer`: adds requirements for LSP attachment on the app's monaco editor surfaces — catalog-driven preset lookup, per-`(presetId, root)` session acquisition with refcounting across open editors, `didSave` on successful save, and document symbols feeding the editor breadcrumbs.
- `app-settings`: adds the LSP section requirement — read-only catalog rows with PATH-detection status and install hints, and the per-device enable switch with detected-enabled-by-default semantics. (The capability's main spec is still in flight in `add-settings-dialog-sections` — fully implemented, pre-archive; this change's delta stacks on that capability path and MUST archive after it.)

## Impact

- **`src/config.rs`** (backend): `--lsp-config` CLI flag and `Config` field; `LspRegistry` model with engines-style validation (id charset, required `cmd`, no NUL, bounded sizes); fail-fast loading; desktop `Config` builders default the field to `None`.
- **`src/lsp/`** (new backend module): registry types; detection via `editor::locate_in_path` against the server `PATH`; root-marker resolution clamped to the file root; bridge session manager over `tokio::process::Command` with piped stdio, `Content-Length` framing codec, stderr-tail capture, exit frames, disconnect kill; HTTP + WS handlers; routes mounted behind the shared auth middleware in `src/lib.rs`.
- **`src-tauri/src/main.rs`**: `lsp_config: None` in the desktop `Config` literal (mirrors `engines_config: None`).
- **`packages/ui-kit/src/monaco/`**: new `lsp/` submodule (JSON-RPC client, minimal protocol types, monaco provider bridge, `LspTransport` interface); `code-editor.tsx` gains the `lsp` prop and mount wiring; `index.ts` exports; Storybook coverage per the kit's surface conventions. No new npm runtime dependencies.
- **`packages/app/`**: `utils/lspApi.ts` (catalog fetch); an LSP session model/controller following the app's MVC layout; `components/settings/sections/lsp/` section + a persisted activation store via `settings/persistence.ts`; `FileEditor` wiring (acquire/release around mount, `didSave` after successful PUT, symbols prop).
- **`config.json`**: new `lsp` section with the 17 ported presets.
- **`README.md`**: `--lsp-config` row in the server-flag table.
- **No changes** to `terax-ai` (reference only) and no new Rust crates.
