# rustty

Share a terminal over the web: a Rust server (`ttyd`) that hosts PTY sessions
over WebSocket and HTTP, plus a React web UI (`packages/app`) and a bundled
Tauri desktop shell (`src-tauri/`).

## Running the server

```bash
cargo build --bin ttyd
target/debug/ttyd [options] [-- command args...]
```

Common server flags (see `ttyd --help` for the full list):

| Flag | Meaning |
| --- | --- |
| `-p, --port <PORT>` | Port to listen on (default `7681`, `0` = random). |
| `-c, --credential <USER:PASS>` | Require HTTP Basic auth on every route. |
| `-b, --base-path <PATH>` | Mount everything below a reverse-proxy base path (e.g. `/mounted/here`). |
| `-w, --cwd <DIR>` | Working directory for the child process. |
| `-D, --static-dir <DIR>` | Serve a static frontend build from `DIR`. |
| `-I, --index <FILE>` | Custom `index.html` for the app shell. |
| `--file-root <DIR>` | Enable the workspace file API rooted at `DIR`. |
| `--snapshot-dir <DIR>` | Where session HTML snapshots are stored. |
| `--engines-config <FILE>` | JSON document providing the agent-run engine registry. |
| `--lsp-config <FILE>` | JSON document providing the language-server preset registry. |
| `--themes-dir <DIR>` | Appearance catalog directory (see below). |

## Appearance catalog

The server can register the generated built-in appearance catalog — themes
(chrome tokens + terminal palettes) and file-icon themes with their glyph
artwork — and serve it to the app.

`--themes-dir <DIR>` points at a catalog directory containing `themes.json`,
`icon-themes.json`, and `icons/<icon-theme>/<asset>` files (the generator
writes exactly this layout into `build-in/catalog/`). When the flag is absent
the server looks for a `catalog` directory beside its own executable; the
packaged desktop build ships the catalog as a bundled resource, so a packaged
deployment needs no configuration.

With a catalog registered, three authenticated routes are mounted under the
configured base path:

- `GET {base}/api/appearance/themes` — the theme catalog (`themes.json`
  payload: every theme with its variants, chrome tokens, and terminal
  palettes).
- `GET {base}/api/appearance/icon-themes` — the icon-theme catalog
  (`icon-themes.json` payload: resolution rules and the asset identifier of
  every glyph).
- `GET {base}/api/appearance/icons/<theme>/<glyph>` — one glyph's artwork,
  with an image content type matching the asset (`image/svg+xml` or
  `image/png`) and `Cache-Control: public, max-age=31536000, immutable`.

The catalog is validated as a whole at startup (unique ids, 16-entry ANSI
palettes, well-formed colors, resolvable glyph references, on-disk asset
presence, and path-safe identifiers). A missing or invalid catalog never
blocks the server: it starts normally, terminal and workspace features keep
working, and the three catalog routes answer

```
503 {"code":"theme_catalog_unavailable"}
```

until a valid catalog is provided. Asset requests for an unknown icon theme
or glyph answer `404`, and glyph identifiers are resolved through the loaded
catalog only — never joined to disk — so traversal payloads cannot escape
the catalog directory.

## Desktop shell (ttyd Desktop)

The Tauri shell in `src-tauri/` renders the bundled web UI from the asset
protocol, so it opens without a running server. With no server the dock stays
usable and its workspace surfaces show an offline notice; **Settings → Server**
starts the in-process `ttyd` server on `127.0.0.1:7681` (loopback only, port
editable per device). Stopping it from the same section sends the window back to
the offline state. Server-backed HTTP calls go cross-origin to the loopback
server, which answers with a CORS allow-list for the Tauri asset origin
(`tauri://localhost`); WebSockets are unchanged.

The shell bundles the generated appearance catalog (`catalog/`) and the
repository `config.json` as Tauri resources, so a packaged desktop build serves
themes and the `lsp` preset registry without extra flags. An unpackaged
`cargo run` falls back to the repository copies.

Build the UI first — the window serves `packages/app/dist` — then run the shell:

```bash
cd packages/app && pnpm install && pnpm run build
cargo run --manifest-path src-tauri/Cargo.toml
```

`tauri dev` (if installed) builds the UI in watch mode through
`beforeDevCommand`; `generate_context!` embeds `frontendDist`, so a plain
`cargo run` needs the build above to exist.

## Repository layout

- `src/` — the Rust server (`ttyd` binary and `tty_rust` library).
- `packages/app` — the React web UI (see `packages/app/README.md`).
- `packages/ui-kit` — the design system package.
- `build-in/` — built-in theme and icon-theme sources plus the generated
  appearance catalog.
- `src-tauri/` — the Tauri desktop shell.
