# rustty

[![backend](https://github.com/xibaisike/rustty/actions/workflows/backend.yml/badge.svg)](https://github.com/xibaisike/rustty/actions/workflows/backend.yml)
[![frontend](https://github.com/xibaisike/rustty/actions/workflows/frontend.yml/badge.svg)](https://github.com/xibaisike/rustty/actions/workflows/frontend.yml)

**Your terminal, now with a URL.**

rustty hosts real PTY sessions on a Rust server (`ttyd`) and streams them over
WebSocket and HTTP to a React web UI (`packages/app`), with a bundled Tauri
desktop shell (`tauri/`) for people who prefer their terminal inside a
different rectangle.

It's `ssh` with extra steps — but the steps are themes, an LSP bridge, a file
manager, git integration, and a coding-agent launcher. We checked. Good steps.

## What's in the box

- **Real PTYs over WebSocket** — `portable-pty` on the server, xterm.js in the
  browser. Your scrollback, your colors, your increasingly creative `PS1`.
- **Sessions & snapshots** — list sessions and processes over `/api/sessions`,
  then fossilize any session as an HTML snapshot for future archaeologists.
- **Workspace file API** — tree, navigation, search, edits with `If-Match`
  optimistic locking, deletes, and change watching, rooted at `--file-root`.
- **Git integration** — status and diffs served by [`gix`](https://github.com/GitoxideLabs/gitoxide),
  so the UI never has to shell out to `git` and pretend that's fine.
- **LSP bridge** — register language-server presets in JSON (`--lsp-config`)
  and get hover, completion, and diagnostics over a WebSocket bridge.
- **Agent runs** — a JSON registry of agent engines (`--engines-config`),
  spawned and resumed over `/ws/agent`. Yes, it's a terminal that can drive a
  coding agent. No, the recursion has no documented base case.
- **Appearance catalog** — themes (chrome tokens + terminal palettes) and
  file-icon themes, validated at startup like a suspicious suitcase.
- **Desktop shell** — the same UI in a Tauri 2 window with an in-process
  server, bundled resources, and a surprisingly dignified offline mode.

## Quick start

```bash
cargo build --bin ttyd
target/debug/ttyd                # zsh if installed, else $SHELL, on :7681
target/debug/ttyd -- bash        # ...or bring your own shell
```

Open <http://localhost:7681>. To serve the web UI from the same process:

```bash
cd packages/app && pnpm install && pnpm run build
target/debug/ttyd -D packages/app/dist
```

Yes, it serves a shell over HTTP. If strangers can reach your socket, act
accordingly — `-c` exists; treat it like a seatbelt:

```bash
target/debug/ttyd -S -C cert.pem -K key.pem -c admin:correct-horse-battery-staple
```

## Server flags

Common server flags (see `ttyd --help` for the full list):

| Flag | Meaning |
| --- | --- |
| `-p, --port <PORT>` | Port to listen on (default `7681`, `0` = random). |
| `-i, --interface <ADDR>` | Host to bind, or a UNIX socket path (unset = every interface). |
| `-c, --credential <USER:PASS>` | Require HTTP Basic auth on every route. |
| `-H, --auth-header <NAME>` | Trust this HTTP header for auth-proxy setups. |
| `-b, --base-path <PATH>` | Mount everything below a reverse-proxy base path (e.g. `/mounted/here`). |
| `-w, --cwd <DIR>` | Working directory for the child process. |
| `-W, --writable` | Allow clients to write to the TTY. |
| `-O, --check-origin` | Reject cross-origin WebSocket upgrades and state-changing file/git requests (CSRF). |
| `-S`, `-C`, `-K` | Enable TLS and set the certificate/key files. |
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

said with a straight face and a fully functional terminal. Asset requests for
an unknown icon theme or glyph answer `404`, and glyph identifiers are
resolved through the loaded catalog only — never joined to disk — so traversal
payloads cannot escape the catalog directory.

## Desktop shell (ttyd Desktop)

The Tauri shell in `tauri/` renders the bundled web UI from the asset
protocol, so it opens without a running server. With no server the dock stays
usable and its workspace surfaces show an offline notice; **Settings → Server**
starts the in-process `ttyd` server on `127.0.0.1:7681` (loopback only, port
editable per device). Stopping it from the same section sends the window back
to the offline state. Server-backed HTTP calls go cross-origin to the loopback
server, which answers with a CORS allow-list for the Tauri asset origin
(`tauri://localhost`); WebSockets are unchanged.

The shell bundles the generated appearance catalog (`catalog/`) and the
repository `config.json` as Tauri resources, so a packaged desktop build
serves themes and the `lsp` preset registry without extra flags. An
unpackaged `cargo run` falls back to the repository copies.

Build the UI first — the window serves `packages/app/dist` — then run the
shell:

```bash
cd packages/app && pnpm install && pnpm run build
cargo run --manifest-path tauri/Cargo.toml
```

`tauri dev` (if installed) builds the UI in watch mode through
`beforeDevCommand`; `generate_context!` embeds `frontendDist`, so a plain
`cargo run` needs the build above to exist.

## Development

```bash
# Rust server: build and test
cargo test

# Web UI: dev server on :9000, proxying /token and /ws to :7681
cd packages/app && pnpm install && pnpm run dev

# JS toolchain: tests and lint/format (Biome)
pnpm test && pnpm check

# Regenerate the appearance catalog into build-in/catalog
# (add --check to verify without writing, as CI does)
pnpm catalog:generate
```

The terminal engine is the vendored `deps/xterm.js` submodule and the editor
is `deps/monaco-editor`. If a build stops early with a "run `pnpm run
build:xterm`" or `build:monaco` nudge, that's the script telling you exactly
what to run — see `packages/app/README.md` for the full choreography.

## Repository layout

- `src/` — the Rust server (`ttyd` binary and `tty_rust` library).
- `packages/app` — the React web UI (see `packages/app/README.md`).
- `packages/ui-kit` — the design system package (and Monaco build artifact).
- `packages/xterm-kit` — the xterm.js integration kit for the UI.
- `tauri/` — the Tauri desktop shell (`ttyd-desktop`).
- `build-in/` — built-in theme and icon-theme sources plus the generated
  appearance catalog.
- `deps/` — vendored submodules: `xterm.js` and `monaco-editor`.
- `config.json` — sample engine/LSP registry for `--engines-config` and
  `--lsp-config` (also bundled into desktop builds).
- `scripts/` — catalog and app-icon generators.
- `openspec/` — change specs driving the feature work.
