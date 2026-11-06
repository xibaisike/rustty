# Proposal

## Why

Terminal-based coding agents suffer three compounding pain points: every agent CLI is configured and operated differently (per-tool API keys, model flags, interaction idioms), agent-team collaboration is opaque (subagents hide inside one streaming TUI), and agent output is unsearchable terminal soup — this project's own `add-on-demand-terminal-history` change cites agent CLI sessions approaching 5 MB of scrollback, and `add-session-html-snapshots` exists to rescue output that would otherwise be lost. Borrowing the Jupyter Notebook interaction model fixes all three at the source: a notebook configures provider/model/key once, every agent is a cell whose output materializes as markdown cells, and subagents are managed through markdown header hierarchy — making output greppable, outline-navigable, and git-friendly by construction.

Instead of building an agent loop, the notebook drives mature agent CLIs in headless mode and normalizes their machine-readable event streams. DeepSeek Harness goes first: `dsh headless --json` emits NDJSON run events on stdout with diagnostics on stderr, opens with a `session` event carrying `sessionId` and `cwd`, and resumes a persisted session via `--session-id` (all verified locally).

## What Changes

- `packages/xterm-kit` gains its first source tree and becomes the notebook MVP host (future app base): cell-event contract, engine adapters, runtime channel client, notebook model/controller/views, document codec, storybook + tests.
- An engine-agnostic **cell event contract** with ACP-aligned vocabulary (`run-start`, `message-chunk`, `tool-call`, `tool-call-update`, `subagent-start`/`subagent-end`, `final`, `run-end`), plus two adapters: `dsh-headless` (NDJSON → contract events, session-id tracking) and `mock` (event replay for storybook development).
- **Notebook UI**: a notebook-level config bar (provider, model, key reference — never a raw key), agent cells (prompt + run controls + status), streaming markdown output cells with agent/subagent header hierarchy, an outline panel navigating the header tree, and cell reordering.
- **Prompt composition**: a notebook-level context block and `@`-references to other cells' outputs are composed into each run's prompt by the controller.
- A **thin Rust agent-run channel**: engine-template registry in server config (command, args, env with server-side secret injection), piped non-PTY spawn, raw-byte streaming over a dedicated WebSocket, an append-only per-run log file, reconnect replay from a client-supplied `since_bytes` offset, and run list/kill/exit reporting. The server never parses event JSON.
- **Cell = persistent agent**: each agent cell stores its engine session id from the `run-start` event and passes it on re-runs (`--session-id`), with cwd pinned to the notebook's workspace root.
- **Persistence**: the notebook document as markdown with frontmatter (finalized outputs) plus a raw NDJSON sidecar per run, written through the existing workspace file API. The sidecar stores raw bytes and doubles as the reconnect position: resume point = persisted byte length, giving exactly-once catch-up.
- **Mid-run reload**: agent runs survive browser reload; the notebook reattaches, replays the missed byte tail, and continues streaming without loss or duplication.
- Notebook docks as a multi-instance keep-alive surface in the center/zones tab system (final slice).
- Delivered in three slices: MVP-0 (contract + mock engine + notebook UI in storybook), MVP-1 (run channel + dsh adapter + real end-to-end run with mid-run-reload acceptance), MVP-2 (subagent tree, @-references, document codec, dock integration).

## Capabilities

### New Capabilities

- `agent-notebook`: The notebook document surface — agent cells and markdown output cells, notebook-level engine configuration, header-based agent/subagent outline, prompt composition with a context block and cell references, and document + sidecar persistence.
- `agent-run-channel`: Server-side agent runs — engine-template registry with secret env injection, piped spawn, byte-stream delivery, append-only run log, `since_bytes` reconnect replay, and run lifecycle (list, kill, exit).
- `agent-engine-adapters`: The cell event contract and per-engine adapters that translate headless engine output into contract events (DSH headless first, mock replay for development), including engine session-id capture for cell persistence.

### Modified Capabilities

- `surface-zones`: the notebook joins the multi-instance keep-alive surface family (keep-alive zone panes, mixed host tab strips).
- `terminal-workspace`: the center tab strip lists and orders notebook tabs alongside terminal, editor, and diff.

## Impact

- **Rust server** (`src/`): new `agent/` module (registry, spawn, routes, ws) following the existing session/api patterns; `config.rs` + `config.json` gain an `engines` section (command templates + secret env references); `lib.rs` wires the new routes behind the existing auth middleware. The Tauri app inherits the backend automatically (`src-tauri` path-depends on the same crate).
- **packages/xterm-kit**: first implementation (contract/engines/runtime/models/controllers/views/persist, stories, tests). Existing dependencies (zustand, dnd-kit, ui-kit, xterm) suffice; one markdown-rendering dependency is added (selection recorded in design.md).
- **packages/app**: final slice only — notebook surface registration and dock wiring (`surfaceInstances`, zone hosts, workspace restore).
- **Security**: the engine allowlist and server-side secret injection keep API keys out of the frontend, notebook files, and git; clients send an engine name and prompt, never argv.
- **External**: requires the DSH CLI on the server host (`dsh headless --json`, `--session-id`); future engines plug in as adapters, with ACP-speaking agents near-passthrough.
