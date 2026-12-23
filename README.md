# rustty

[![backend](https://github.com/xibaisike/rustty/actions/workflows/backend.yml/badge.svg)](https://github.com/xibaisike/rustty/actions/workflows/backend.yml)
[![frontend](https://github.com/xibaisike/rustty/actions/workflows/frontend.yml/badge.svg)](https://github.com/xibaisike/rustty/actions/workflows/frontend.yml)

**English** | [简体中文](README.zh-CN.md)

**Your terminal, now with a URL.**

rustty hosts real PTY sessions on a Rust server and streams them over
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

Build the web UI once first — both flows below serve (or embed)
`out-artifacts/web`:

```bash
pnpm install && pnpm run build
```

### 1. Client/server architecture

```bash
cargo build && ./bin/ttyx serve
```

`bin/ttyx` finds the freshly built `rustty` in `target/` and starts it with the
`config.json` in the current directory: its `env` and `args`, plus automatic
`--engines-config`/`--lsp-config` wiring when the config defines `engines` or
`lsp`. The bundled sample config serves the web UI on port 7861 — open
<http://localhost:7861>.

### 2. Desktop

```bash
cd tauri && cargo build && ../bin/ttyx
```

With no subcommand, `bin/ttyx` launches the Tauri desktop shell (built in `tauri/`)
instead (the window embeds the UI build from step one).

Yes, it serves a shell over HTTP. If strangers can reach your socket, act
accordingly — `-c` exists; treat it like a seatbelt:

```bash
target/debug/rustty -S -C cert.pem -K key.pem -c admin:correct-horse-battery-staple
```

## Docker image

Everything bundled — server, web UI, appearance catalog — in one image:

```bash
docker pull sikexibai/rustty:0.0.5
docker run --rm -p 7681:7681 sikexibai/rustty:0.0.5
```

The container serves the web UI on port 7681 with its workspace rooted at
`/workspace`; mount your own files to work on them:

```bash
docker run --rm -p 7681:7681 -v "$PWD:/workspace" sikexibai/rustty:0.0.5
```

## Server flags

Common server flags (see `rustty --help` for the full list):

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
| `--file-root <DIR>` | Enable the workspace file API rooted at `DIR`. It is also the default project: the workspace a client works in when it names no project of its own. |
| `--projects-parent <DIR>` | Directory under which client-registered project roots may live (default: `/`). Narrow it to confine the projects a client can add. |
| `--snapshot-dir <DIR>` | Where session HTML snapshots are stored. |
| `--engines-config <FILE>` | JSON document providing the agent-run engine registry. |
| `--lsp-config <FILE>` | JSON document providing the language-server preset registry. |
| `--themes-dir <DIR>` | Appearance catalog directory (see below). |

## Local VS Code extension server (development only)

The optional backend uses the copied runtime in `packages/vscode`, not the
external Hermes checkout. Install workspace dependencies with `pnpm install`
first. **Node.js 24 or newer must be provided by the host**, available on
`PATH`, and compatible with the runtime dependencies and their native-module
ABI; development checkouts are not bundled into Docker or the desktop app.
Packaged desktop builds instead ship the pinned Node.js runtime staged by
`pnpm artifact:vscode` (see "Desktop artifact" below). Rebuild native
dependencies for the Node version you actually use.

From the repository root, let ttyx launch and supervise the backend:

```bash
cargo run --bin rustty -- --interface 127.0.0.1 --port 7681 \
  --vscode-server packages/vscode
```

`--vscode-node` selects the host executable (default: `node` on `PATH`).
The extensions, user-data, snapshots, agent logs, and VSIX directories default
to `rustty/<leaf>` under the platform data directory (`$XDG_DATA_HOME` or
`~/.local/share` on Linux, `~/Library/Application Support` on macOS, `%APPDATA%`
on Windows); override them with `--vscode-extensions-dir`,
`--vscode-user-data-dir`, `--vscode-vsix-dir`, `--snapshot-dir`, and
`--agent-log-dir`. The VSIX directory supplies direct regular `.vsix`
files; a missing or empty directory is a no-op, and individual install
failures are reported without blocking the remaining files.
`--vscode-server-port` defaults to `0`.

Management routes use ttyx authentication and the configured base path:
`GET /api/vscode/status`, `GET /api/vscode/extensions`,
`POST /api/vscode/extensions/sync`, and `POST /api/vscode/restart`.
Enable `--check-origin` for the existing POST origin checks. Sync stops the
backend, installs files, and restarts it; restart resets the five-attempt
crash-recovery budget. Status remains available when disabled or failed.
Stopping ttyx with `SIGTERM` or `SIGINT` terminates and reaps its backend.

`--vscode-gallery-url <URL>` names the extension registry the gallery reads; it
defaults to `https://open-vsx.org` and must be an http(s) URL. The gallery
routes use the same authentication and base path:
`GET /api/vscode/gallery/search`,
`GET /api/vscode/gallery/extensions/<namespace>/<name>[/<version>]`,
`GET /api/vscode/gallery/icon?path=<registry-relative path>`,
`POST /api/vscode/extensions/install`, and
`POST /api/vscode/extensions/uninstall`. A read answers what the registry
listed, each row saying whether ttyx can run the extension; a mutation travels
the supervisor's own channel, so it cannot race a re-sync or a restart, and it
answers one outcome per extension. A stopped or unconfigured backend reports a
reason and asks the runtime nothing. Installs come from the registry only, are
capped and checked against the hash it publishes, and are not signature
verified.

For standalone launcher testing:

```bash
node packages/vscode/server/server.mjs --bind-addr 127.0.0.1:9001 \
  --disable-telemetry --disable-update-check
```

Only literal loopback addresses (`127.0.0.1` or `[::1]`) are accepted; ports
range from `0` (automatic selection) to `65535`. `GET /healthz` returns `200`
only after runtime initialization, and `503` while it is not ready. Stop with
`SIGTERM` or `SIGINT` for bounded runtime/listener cleanup.

Install operator-selected local VSIX files or list installed extensions:

```bash
node packages/vscode/server/server.mjs --install-extension /path/to/extension.vsix --force \
  --user-data-dir /tmp/ttyx-vscode/data --extensions-dir /tmp/ttyx-vscode/extensions

node packages/vscode/server/server.mjs --list-extensions --show-versions \
  --user-data-dir /tmp/ttyx-vscode/data --extensions-dir /tmp/ttyx-vscode/extensions

node packages/vscode/server/server.mjs --help
node --test packages/vscode/server/tests/launcher.test.mjs
```

`--install-extension` is repeatable. When omitted, the launcher's data and
extension directories default to `rustty/{data,extensions}` under the platform
data directory (`$XDG_DATA_HOME` or `~/.local/share` on Linux,
`~/Library/Application Support` on macOS, `%APPDATA%` on Windows)
and can be overridden with `--user-data-dir` / `--extensions-dir`; both modes
use the same canonical directories. Telemetry and update checks are disabled. An
explicit empty built-in-extension directory is created under user data, with
no imported built-in extensions or Hermes services. Workspace trust remains
enabled. The unauthenticated listener is for trusted local development only.
Readiness and inventory do not imply extension activation: a compatible VS
Code client is still required, and no web workbench or Monaco bridge is
provided. ttyx remains unchanged unless its optional VS Code backend is
explicitly configured.

### Editor language features from installed extensions

When the backend is running and ttyx's own facade extension is installed, the
language-server catalog lists a reserved `vscode` entry ahead of the registry
presets, claiming only the languages installed extensions contribute. Opening a
claimed file attaches the editor to an extension host instead of a registry
child process, over the same `/ws/lsp` wire.

- `--vscode-lsp-port <PORT>` fixes the loopback port of ttyx's language relay
  inside the backend; it defaults to `0`, which reserves a free port. The relay
  binds a literal loopback address only and is an unauthenticated local
  development surface.
- The session's workspace root is the nearest ancestor of the opened file that
  holds a project marker, never above `--file-root`; without a marker the file
  root is used. ttyx's markers are `Cargo.toml`, `package.json`,
  `pyproject.toml`, `go.mod`, `pom.xml`, `build.gradle`, `Gemfile`,
  `composer.json`, `mix.exs`, and `.git`.
- Extension settings come from `<user-data>/User/settings.json` — the
  `--vscode-user-data-dir` directory. A missing or unparsable file leaves the
  session on the extensions' contributed defaults and logs
  `VS Code relay: <file>: <reason>`; edits apply to sessions started
  afterwards. The workspace folder is opened as trusted, without a prompt.
- Completion, hover, signature help, definition, references, document symbols,
  formatting, and diagnostics are answered by the extensions' own providers
  against the editor's unsaved content; nothing is written to disk. Semantic
  tokens are not served.
- Turning the `vscode` entry off in **Settings → Language servers** makes files
  fall back to the first registry preset that claims them and is itself detected
  and enabled; when no such preset exists, the file opens without a language
  session.

The relay can also be driven from the standalone launcher:

```bash
node packages/vscode/server/server.mjs --bind-addr 127.0.0.1:9001 \
  --lsp-bind-addr 127.0.0.1:9002 \
  --disable-telemetry --disable-update-check
```

### Desktop artifact

The desktop shell cannot bundle `packages/vscode` directly: pnpm links the
package's dependencies with directory symlinks, and Tauri drops symlinked
directories while copying resources, so the packaged runtime would resolve no
dependency at all. Stage a self-contained copy instead:

```bash
pnpm artifact:vscode
```

The script builds the launcher and deploys its production dependencies with a
hoisted `node_modules` into `vscode-artifact/` (gitignored, no linked
directories), then stages the canonical package layout Tauri bundles as its
`vscode` resource:

```
vscode-artifact/
  package.json
  product.json
  server/{server,relay,pipe,gallery}.mjs
  scripts/facade-package.js
  extensions/ttyx-language-facade/...
  node_modules/@rustty/vscode-server-worker/...
  runtime/node/node[.exe]
```

The four platform packages
`@rustty/vscode-server-worker-{darwin-arm64,darwin-x64,linux-x64,win32-x64}`
are declared as optional dependencies of `packages/vscode`. The artifact
selects the one matching its target (`linux-x64`, `darwin-x64`, `darwin-arm64`,
`win32-x64`) and normalizes it to the canonical path shown above; a canonical
package is still accepted in a development checkout. Set
`TTYX_VSCODE_WORKER_DIR` to stage a locally built cross-platform worker
directory instead. The artifact is platform- and
ABI-specific; build it on the target platform (and pass that host target
through `TTYX_VSCODE_TARGET` if it is not detected), so the native modules
(`node-pty`, `@parcel/watcher`, `@vscode/spdlog`, `kerberos`,
`@vscode/deviceid`) match the bundled runtime. Cross-target staging is
rejected.

Node.js is bundled with the artifact: the script downloads the worker's
pinned Node version (24.22.3) from nodejs.org, verifies its archive checksum,
and places the `node`/`node.exe` binary under `runtime/node/`. Set
`TTYX_NODE_BINARY` to use an already installed binary of that version. Both
the worker's native modules and ripgrep are smoke-tested with the bundled
Node before the artifact replaces the previous one.

The artifact stays read-only: the launcher writes the facade `.vsix` and the
empty built-in extension directory under the user-data directory, never inside
the package. A build without a staged artifact still compiles and runs, and so
does one whose host has no Node on `PATH` — the shell reports the VS Code
backend as unavailable and everything else keeps working. A development build
falls back to the repository checkout in `packages/vscode` and uses `node` from
`PATH`.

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
starts the in-process `rustty` server on `127.0.0.1:7681` (loopback only, port
editable per device). Stopping it from the same section sends the window back
to the offline state. Server-backed HTTP calls go cross-origin to the loopback
server, which answers with a CORS allow-list for the Tauri asset origin
(`tauri://localhost`); WebSockets are unchanged.

The desktop shell pins explicit `--user-data-dir` and `--extensions-dir` paths
under the platform app data directory, so its state does not depend on `HOME`
or `XDG_DATA_HOME`. Its server log goes to the platform app log directory
(`desktop.log`).

The shell bundles the generated appearance catalog (`catalog/`) and the
repository `config.json` as Tauri resources, so a packaged desktop build serves
themes and the `lsp` preset registry without extra flags. An unpackaged
`cargo run` falls back to the repository copies. The staged `vscode-artifact/`
is bundled the same way as the `vscode` resource, including the pinned Node.js
binary under `runtime/node/`; without it the optional VS Code backend stays
unavailable.

macOS release builds are signed with the hardened runtime and notarized.
`node scripts/sign-vscode-artifact.mjs` pre-signs the Mach-O helpers in
`vscode-artifact/` (bundled Node, native modules, ripgrep) before Tauri copies
them into `Contents/Resources`, since Tauri itself only signs the app binary and
bundle. Set `APPLE_SIGNING_IDENTITY` (plus `APPLE_ID`, `APPLE_PASSWORD`, and
`APPLE_TEAM_ID`, or `APPLE_API_KEY`, `APPLE_API_ISSUER`, and
`APPLE_API_KEY_P8`) to sign and notarize locally. The release workflow imports
an `APPLE_CERTIFICATE`/`APPLE_CERTIFICATE_PASSWORD` pair into a temporary
keychain and publishes macOS arm64/x64 DMGs, a Linux x64 deb, and a Windows x64
NSIS installer.

Build the UI first — the window serves `out-artifacts/web` — then run the
shell:

```bash
pnpm install && pnpm run build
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
cd packages/app && pnpm run dev

# JS toolchain: tests and lint/format (Biome)
pnpm test && pnpm check

# Regenerate the appearance catalog into build-in/catalog
# (add --check to verify without writing, as CI does)
pnpm catalog:generate
```

### Monorepo builds (Turborepo)

The `packages/*` workspace is orchestrated by [Turborepo](https://turbo.build).
`turbo.json` owns the build graph, so package scripts never build each other:

| Command | What it does |
| --- | --- |
| `pnpm run build` | Builds every package in dependency order (`turbo run build`) |
| `pnpm run build:storybook` | Builds the Storybook workbenches |
| `pnpm run test:packages` | Runs each package's own test suite |
| `npx turbo run <task> --filter=<pkg>` | Runs one task in one package, e.g. `npx turbo run build --filter=@ttyx/ui-kit` |

`turbo run build` orders the graph for you: the protocol bundle before the
extension host, the design system's Monaco artifact before the app bundle that
copies it, and the vendored `deps/xterm.js` engine before the app build that
links against it. Those last two edges are declared in `turbo.json` because
the package manifests express them as local `link:`/`file:` paths rather than
workspace dependencies. Tasks with reproducible outputs (the design system,
the protocol bundle) are cached by Turborepo; the vendored engine and the app
bundle are always rebuilt.

The terminal engine is the vendored `deps/xterm.js` submodule and the editor
is `deps/monaco-editor`; both are built as part of `pnpm run build`. If a
build stops early with a "run `pnpm run build:xterm`" or `build:monaco` nudge,
that's the script telling you exactly what to run — see `packages/app/README.md`
for the full choreography.

## Repository layout

- `src/` — the Rust server (`rustty` binary and `tty_rust` library).
- `bin/` — the `ttyx` launcher: `serve` starts `rustty` with `./config.json`;
  no subcommand starts the desktop shell.
- `packages/app` — the React web UI (see `packages/app/README.md`).
- `packages/ui-kit` — the design system package (and Monaco build artifact).
- `packages/xterm-kit` — the xterm.js integration kit for the UI.
- `packages/vscode` — the optional VS Code extension server (see above).
- `vscode-artifact/` — its staged desktop artifact (gitignored;
  `pnpm artifact:vscode` produces it).
- `tauri/` — the Tauri desktop shell (`rustty` binary in `tauri/target/`).
- `build-in/` — built-in theme and icon-theme sources plus the generated
  appearance catalog.
- `deps/` — vendored submodules: `xterm.js` and `monaco-editor`.
- `config.json` — sample engine/LSP registry for `--engines-config` and
  `--lsp-config` (also bundled into desktop builds).
- `scripts/` — catalog and app-icon generators, the VS Code artifact stager,
  and its macOS pre-signing helper.
  staging script.
- `openspec/` — change specs driving the feature work.
