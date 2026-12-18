# ttyd web UI (React 19 + Vite)

## Develop

1. Start ttyd (e.g. `ttyd bash` on port 7681).
2. Install the workspace once from the repo root (`pnpm install`), then, from this directory: `pnpm run dev` (default port 9000; proxies `/token` and `/ws` to localhost:7681).

## Build

`pnpm run build` outputs `out-artifacts/web/` with hashed JS/CSS (not a single
inlined document).
The ui-kit monaco editor artifact also lands in `out-artifacts/web/monaco/` (copied by the
`monacoStaticAssets` plugin in `vite.config.ts`; dev serves it through a
middleware instead). If the build stops early with "run `pnpm run build:monaco`
in packages/ui-kit", do that first — it refreshes `packages/ui-kit/dist/monaco`
from the vendored editor repo.

The terminal engine is the vendored `deps/xterm.js` submodule, linked through
local `link:` dependencies (`@xterm/xterm` and its addons). If dev/build stops early
with "run `pnpm run build:xterm`", do that first — it installs (when missing) and
compiles the submodule at its pinned commit (`lib/xterm.mjs`, `lib/xterm.js`,
and the addon bundles), which `vite.config.ts` refuses to start without. Bumping
the engine is a deliberate submodule update followed by re-running `build:xterm`,
never a registry version bump.

On a fresh checkout (after `git submodule update --init`), the one-command path
that produces a working app is `pnpm run build` at the repo root: Turborepo
builds the vendored engine, the ui-kit artifacts and this app in dependency
order. `pnpm run build:fresh` in this directory still builds the engine first,
then the app, when you want only the app's half.

The emitted `dist` targets **Safari 14.1+** (macOS Big Sur's WebKit, iOS 14):
`vite.config.ts` sets `build.target` and the `safari14CompatCss` plugin flattens
Tailwind's cascade layers and downlevels the colors 14 lacks — Safari 14 drops
`@layer` wholesale, so the sheet would otherwise not apply at all. Run
`pnpm run check:safari14` after a build to confirm the output stays on that
floor. `:has()`-driven rules (rail corner radii, the output MAX promotion) are
a known degradation there — Safari 14 has no `:has()`.

## Design system (`@ttyx/ui-kit`)

The UI is built on the sibling design system package, consumed as a source
dependency:

```jsonc
// package.json
{ "dependencies": { "@ttyx/ui-kit": "link:../ui-kit" } }
```

`src/style/kit.css` is the style entry, mirroring
`packages/ui-kit/tests/consumer-fixture`:

- `@import "@ttyx/ui-kit/styles.css";` brings Tailwind 4 (preflight), the kit's
  theme tokens, scrollbar preset, typography, and utilities in one sheet.
- `@source "../node_modules/@ttyx/ui-kit/src";` is **required**: the kit ships
  TypeScript source, so without the scan its utility classes are never emitted —
  and nothing errors, components just render unstyled.
- The dark theme is class-based (`@custom-variant dark`). The app owns the
  theme: `src/theme.ts` remains the source of truth and toggles the kit's
  `.dark` class on the root element (with `oc-theme-switching` suppressing the
  cross-fade for one frame during a swap). The kit itself toggles nothing.

## Desktop mode

The app also supports a desktop shell that runs the local ttyd server and opens the frontend in a Tauri window. Launch it from the repo root:

```bash
cargo run --bin ttyd -- --port 7681 --index packages/app/dist/index.html --static-dir packages/app/dist &
```

Then open the app with `?mode=desktop` or use the bundled Tauri wrapper:

```bash
cargo run --manifest-path tauri/Cargo.toml
```

The desktop shell starts the backend on `http://127.0.0.1:7681/?mode=desktop` and renders the same web UI inside a native window.

## Embedded `html.h` / default binary UI

This project does **not** regenerate [`../src/html.h`](../src/html.h). The C server still uses the existing generated header when no custom index is provided.

To serve this build from ttyd instead:

```bash
ttyd -I /path/to/app/dist/index.html -D /path/to/app/dist ...
```

Use `base: './'` in [`vite.config.ts`](vite.config.ts) so asset URLs resolve under subpaths when needed.

## Workspace file API

The file API is disabled unless the server is started with `--file-root <PATH>`.
Optional limits are `--file-text-limit` (default 2 MiB) and `--file-upload-limit`
(default 100 MiB). Requests use paths relative to the configured root and are
mounted below `{base_path}/api/files`:

- `GET /tree?path=&limit=&cursor=` lists direct children.
- `GET /text?path=` reads bounded UTF-8 text; `PUT /text?path=` requires `If-Match`.
- `PUT /upload?path=` uploads one file; `If-None-Match: *` requests create-only behavior.
- `GET /download?path=` streams a file and accepts one `bytes` range.
- `GET /search?name=&path=&limit=&cursor=` recursively searches regular-file
  basenames. Plain text is a case-sensitive substring; `*` and `?` provide
  anchored wildcards. Responses include workspace-relative file metadata,
  `complete`, and an opaque `nextCursor` when more work remains.
- `GET /content/search?query=&path=&matchCase=&wholeWord=&regex=&include=&exclude=&limit=&cursor=`
  searches the UTF-8 text content of regular files and groups matches by file
  (see "Workspace content search and replace" below).
- `POST /content/replace` applies reviewed edits with per-file entity-tag
  verification (same section).

All file routes use the server authentication policy. Modifying requests with an
`Origin` header must match `Host`; authenticated non-browser clients may omit it.
Only relative workspace paths are accepted; search never follows symbolic links
or exposes host paths. Search is bounded per request and cursors are not
snapshots, so concurrent tree changes may cause a file to be missed or repeated.
The service does not provide delete, rename, copy, directory creation, or archive
extraction.

### Workspace content search and replace

`GET /api/files/content/search` (mounts only when `--file-root` is set) matches a
query against the text content of regular files beneath the workspace root,
matching the same confinement, no-follow, and host-path-privacy rules as the
filename search.

Query parameters (`{base_path}` prefix assumed; examples use workspace-relative
paths):

- `query` (required, non-empty) — the text or pattern to match.
- `path` — optional workspace-relative directory restricting the search.
- `matchCase=1`, `wholeWord=1`, `regex=1` — interpretation flags. With none
  set, the query is a case-insensitive literal; `matchCase` makes the literal
  case-sensitive; `wholeWord` requires word boundaries around it; `regex`
  compiles the query once per request and an invalid expression is rejected
  with a structured `bad_request` before any traversal.
- `include` / `exclude` — comma-separated patterns matched against
  workspace-relative paths. A pattern with `*` or `?` is an anchored wildcard
  (`*` → any run, `?` → one character); anything else is a case-sensitive
  substring. A file is searched when it satisfies every include pattern and no
  exclude pattern.
- `limit` — file groups per page (default 100, clamped to 1–1000).
- `cursor` — the opaque continuation returned by the previous page.

The response is `{ files, complete, nextCursor?, skippedBinary, skippedLarge }`.
Each file group carries the workspace-relative `path`, the file's current
`etag` (captured from the scanned bytes), `totalMatches`, a `truncated` flag,
and `matches` capped at 100 per file in line order. A match is
`{ line, column, match, lineText, start, end }`: 1-based line and character
column, the matched text, the full line without its newline, and absolute
byte offsets (end-exclusive) with `content[start:end]` equal to `match`. Files
that are not valid UTF-8 are counted in `skippedBinary`; files over
`--file-text-limit` in `skippedLarge`.

Each request is bounded: the traversal examines at most 5000 entries, collects
at most 2000 matches per page, and honors the per-file cap and the page limit;
any exhausted budget returns `complete: false` plus a `nextCursor`. The cursor
is bound to the query, flags, patterns, and directory — replaying it with
different parameters is a structured `bad_request`. A capped file's remaining
matches are not reachable through later pages.

`POST /api/files/content/replace` applies a reviewed batch:

```json
{
  "query": "user_(\\d+)", "regex": true,
  "files": [
    { "path": "src/user.rs", "etag": "sha256:…",
      "edits": [{ "start": 43, "end": 49, "replacement": "user-$1" }] }
  ]
}
```

For each file the server verifies the current `etag` (bytes unchanged since
the search), applies the edits in descending offset order to an in-memory
copy, and writes through the same atomic save path as text saves; a file that
fails verification is never partially applied. When `regex` is true, the
replacement expands capture references (`$1`, `${name}`, `$$`) against the
matched slice. The response is `200` with per-file outcomes:

```json
{ "results": [
  { "path": "src/user.rs", "status": "replaced", "etag": "sha256:…" },
  { "path": "src/gone.rs", "status": "conflict" },
  { "path": "src/locked.rs", "status": "error", "code": "not_found", "message": "…" }
] }
```

Batches are capped at 100 files and 1000 edits per file; overlapping or
duplicated offsets in one file reject that file. The replace route inherits
the file API's same-origin check for mutations.

### Search panel and command palette

The side bar **Search** panel is a VS Code-like workspace search view,
revealed and focused from anywhere with `Ctrl+Shift+F` (`Cmd+Shift+F` on
macOS); editor-local find stays on `Ctrl+F`. It defaults to **Content** mode:
the query field with match-case, whole-word, and regex toggles; files to
include and files to exclude fields; results grouped by file with match
counts, highlighted line previews, and collapsible groups. Activating a match
opens the file at its line and column while the result list stays in place.
Skipped binary/oversized files and budget-truncated pages surface as
"results may be partial" feedback, and the per-file cap shows as a
`first N of total` group badge. A collapsible **Replace** field reviews
matches per file or per match, applies them through the verified replace
endpoint with the server-side `$` capture expansion shown in its placeholder,
and reports per-file success, conflict (with a Refresh affordance), or
failure. **Filename** mode keeps the previous by-name search — plain text is
a case-sensitive substring, `*`/`?` an anchored basename wildcard — with its
folder-scope field, the explorer's "Find in Folder…" prefill, include/exclude
filtering, and load-more pagination.

The **command palette** opens from anywhere with `Ctrl+Shift+P`
(`Cmd+Shift+P` on macOS; some browsers reserve the Ctrl variant, and the
chord can be rebound in Settings → Hotkeys). A query starting with `>`
matches registered command titles case-insensitively — seeded commands find
in files, find files by name, and navigate to Files or Settings; any other
query searches workspace filenames through the filename search endpoint.
Enter runs the highlighted entry (arrow keys move, `Escape` or an outside
click dismisses), and the overlay exposes combobox/listbox semantics for
assistive technology. Opening resets to an empty query with usage hints and
recently opened files; the panel's own state is untouched while the palette
is open.

## Git visual manager

The Git panel is available when `--file-root <PATH>` enables the workspace file
service. It follows the active terminal session's cwd, discovers only containing
repositories within `file_root`, and shows changes, local and remote branches,
stashes, and inline or side-by-side file diffs. Workspace watch events trigger
fresh Git reads; manual refresh remains available when watching is unavailable.

Authenticated resources are mounted below `{base_path}/api/git`:

- `GET /context?sessionId=<id>&cwd=<cwd>` resolves the repository context.
- `GET /changes`, `/branches`, and `/stashes` accept the same session/cwd query
  plus an optional `limit`.
- `GET /diff?...&path=src/app.ts&source=unstaged` returns normalized text hunks.
- `GET /stashes/<id>?...` inspects one stash by its stable object ID.
- `POST /stash` supports only `push`, `apply`, `pop`, and `drop`.

Responses contain repository-relative paths only. Absolute paths, traversal,
symlink escapes, sessions outside `file_root`, and repositories above the
workspace boundary are rejected before repository inspection. Lists default to
200 entries and are capped at 1000; text diff input is capped at 2 MiB per side
and reports binary, oversized, unavailable, or truncated states explicitly.

Read operations use gitoxide and do not require the Git executable. The four
stash writes use a constrained argument-only `git` process with a validated
repository cwd, bounded output, and a timeout. If that executable is unavailable,
the API returns a capability error without changing repository state. Commits,
branch switching, merge/rebase, push/pull, remote configuration, credentials,
and arbitrary Git commands are intentionally unsupported.

## Settings

The shell's Settings control opens one dialog with eight sections: Appearance,
Features, Server, Hotkeys, Files, LSP, Agents, and Skills. Client preferences
apply as soon as they change and persist per device in `localStorage`; only the
Agents section is draft-then-save because it writes the server's engine
registry, and only Server controls a process rather than a preference.
Closing the dialog or switching away from a dirty Agents draft asks before
discarding it. Secrets are never shown or written from the dialog.

| Section | Storage / owner | Contents |
| --- | --- | --- |
| Appearance | `ttyd-appearance` (v1) | Color mode and terminal palette family |
| Features | dock view state | Rail hover preview and rail surfaces |
| Server | `ttyx-server-port` (v1) | Desktop server status, Start/Stop, and the loopback port (read-only outside the desktop shell) |
| Hotkeys | `ttyd-hotkeys` (v1) | Per-action chord overrides for the shell, terminal find, workspace search, and the command palette |
| Files | `ttyd-file-routing` (v1) | File-suffix editor rules and the default open area |
| LSP | `ttyd-lsp-enabled` (v1) | Per-device enable flags for the server's language-server presets |
| Agents | server `--engines-config` document | Engine command/args, models, base URL, API-key variable presence |
| Skills | `ttyd-skills-enabled` (v1) | Enabled skill ids, filtered against the server's discovery |

The keys are defined once in the section stores (`src/settings/persistence.ts`
provides the versioned wrapper; each section owns its parser). A corrupt or
unknown payload falls back to that section's defaults and is rewritten on the
next change.

### Server (Server section)

The desktop shell loads the bundled UI from the Tauri asset origin and starts
with **no server**: the dock renders, the welcome center and any restored
terminal panes show a "Server is not running" notice, and server-backed panels
keep their empty/error states. Settings → Server shows the status and binds
loopback only (`127.0.0.1`); Start and Stop go through the Tauri commands
`server_status`, `server_start` and `server_stop` (`src/server/desktop.ts`).
Every URL builder reads `src/server/endpoint.ts`: a browser page served by ttyd
keeps relative same-origin URLs (including a reverse-proxy base path), while
the desktop shell with a running server uses `http://127.0.0.1:<port>` and the
server answers with CORS for the Tauri asset origin. A successful Start or Stop
reloads the window so every model and terminal resolves the new endpoint.

### Agent engines (Agents section)

The section edits the server's `--engines-config` document through
`GET /api/agent/engines` and `PUT /api/agent/engines`. Nothing is written until
Save; the draft lives in `src/agents/store.ts`, and Switch/Cancel/close restore
the loaded registry (the dialog asks first). A save validates the whole map —
locally with the same field paths the server reports — and the server answers
`400` with `fields: [{ field, message }]` for anything it rejects, `409` when it
was started without an engine config.

One engine entry:

```json
{
  "cmd": "claude",
  "args": ["--print", "--model", "{model}"],
  "env": { "ANTHROPIC_API_KEY": "${secret:ANTHROPIC_API_KEY}" },
  "promptVia": "stdin",
  "resumeFlag": ["--continue"],
  "models": ["opus", "sonnet"],
  "baseUrl": "https://api.example.com"
}
```

| Field | Meaning |
| --- | --- |
| `cmd` | Executable, resolved through the server's `PATH` |
| `args` | Arguments in order; `{model}` / `{baseUrl}` expand from the fields below |
| `env` | Extra environment entries, merged over the server's own environment |
| `promptVia` | `stdin` (default) or `argv-last` (the prompt is appended as the last argument) |
| `resumeFlag` | Flag that resumes a previous session when a run carries a `sessionId` |
| `models` | Advertised model ids; the first is the default |
| `baseUrl` | Optional endpoint origin |

**API key projection.** A key is an `env` entry whose value is exactly
`${secret:NAME}`; the server reads the value of `NAME` from its own environment
at spawn time. The listing therefore reports only the entry name
(`apiKeyEnv`) and whether `NAME` is set (`apiKeySet`) — the dialog shows a
"set"/"unset" badge, never a value, and Save writes the reference back rather
than any secret. A `${secret:NAME}` reference is valid before `NAME` exists, so
a key can be configured ahead of the deployment. Every other `env` entry is
shown the same way: an entry name plus the server variable it references.

**Model and base-URL tokens.** `{model}` and `{baseUrl}` are substituted
once, over `args` and `env` values, when the spawn plan is built — an inserted
value is never rescanned, so a model name that happens to contain `${...}`
cannot turn into a secret reference. The model is the one the run requested
when it appears in `models`, otherwise the first entry; a `{model}` token with
no model, or a `{baseUrl}` token with no base URL, rejects the run instead of
spawning a malformed command. Templates without tokens are byte-identical to
before. The running registry is swapped only after the document is durably
written, and runs already in flight keep the generation they started with.

### Skills (Skills section)

`GET /api/agent/skills` lists what the server discovered; it is read-only and
needs no save. The dialog groups the listing by root and stores only the ids
this device enables (`ttyd-skills-enabled`, v1). An enabled id is sent as
`skills` on `POST /api/agent/runs`; the server rejects a run naming an unknown
id, and prepends a bounded index of the selected skills to the prompt (see
`src/agent/skills.rs`). Runs with no enabled skills send no `skills` field and
compose exactly the prompt they did before.

## WebSocket framing and the find-in-history opcodes

Terminal traffic rides a single WebSocket whose frames are prefixed with one
byte identifying the message kind. The authoritative constant list lives in
[`../../src/ws.rs`](../../src/ws.rs) (`MSG_*` client -> server, `OUT_*`
server -> client) and is mirrored by the client's `Command` enum in
[`src/components/terminal/xterm/index.ts`](src/components/terminal/xterm/index.ts):

| Prefix | Direction | Payload |
| ------ | --------- | ------- |
| `0` / `0` | input / output | raw bytes |
| `1` / `1` | resize / window title | JSON / UTF-8 |
| `2` / `2` | pause / preferences | - / JSON |
| `3` / `3` | resume / set terminal size | - / JSON |
| `4` / `4` | history request / replay meta | JSON / JSON |
| `5` / `5` | snapshot request / history metadata | - / JSON |
| `6` / `6` | keep-alive ping / history page | - / binary |
| `7` / `7` | **search request** / history error | **JSON** / JSON |
| - / `8` | - / history reset | - / JSON u64 |
| - / `9` `:` `;` | - / screen diff, snapshot, session meta | binary + JSON |
| - / `c` `q` | - / clipboard, color query | JSON |
| `{` / - | client options | JSON |
| - / `r` `e` | - / **search results, search error** | **JSON** |

Find-in-history (see `openspec/specs/terminal-history-search`) adds three
opcodes:

- `7` (`MSG_SEARCH`) carries `{ id, generation, query, case_sensitive?,
  whole_word?, regex? }` — the flags default to `false` when omitted.
- `r` (`OUT_SEARCH_RESULTS`) answers with the client's `id`, the searched
  `generation`, uncapped `total`, a `truncated` flag, and `matches` as
  compact `[display_row, col, len]` triples (visible cell columns, same
  display-row coordinates as history pages, results capped server-side).
- `e` (`OUT_SEARCH_ERROR`) reports `{ id, generation, kind, message }` where
  `kind` is `stale-generation` (current generation included) or
  `invalid-regex`.

Results are generation-tagged exactly like history pages: clients must drop
replies whose `generation` no longer matches the latest history metadata.
