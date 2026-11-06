# Design

## Context

Motivation: see proposal.md — Why. This design records the explored and verified constraints that shape the approach.

**Engine facts (verified locally by sampling `dsh headless --json`):**

- stdout is clean NDJSON; diagnostics go to stderr; exit code propagates.
- First event is `{"type":"session","sessionId":"session-...","cwd":"..."}` — cell identity and resume handle arrive before any work.
- Lifecycle events: `{"type":"status","phase":"turn_start|step_start|step_end|turn_end",...}`; `turn_end` carries a structured `reason` (`{kind:"error",error:{message,code}}` observed); a final `{"type":"final","text":"..."}` event carries the answer.
- Success-path events (message deltas, tool calls, subagent events) were **not** sampled yet — the dev shell has no `DEEPSEEK_API_KEY`. First implementation task is one sampled successful run to freeze contract v0.
- `--session-id <id>` resumes a persisted session; sessions live under `~/.dsh/sessions/<workspace-slug>` — **per-workspace**, so cwd discipline is mandatory.
- Credentials: `DEEPSEEK_API_KEY` may be injected via the launching environment (documented in the engine's own error message).
- DSH also ships `acp` (Agent Client Protocol stdio) and `sdk` (JSON-RPC stdio) profiles — a future upgrade path from one-shot NDJSON to a persistent, standardized channel.

**PTY-carry experiment (`script -qec`, byte-level inspection):**

- Long NDJSON lines (>200 chars) survive an 80-column PTY **intact** — wrapping is a display-layer (vt100 grid / xterm) effect, never a byte-stream effect.
- ONLCR turns every `\n` into `\r\n`; stderr **merges** into the same byte stream (a non-JSON `dsh: MISSING_CREDENTIAL` line was captured inline).

**Backend facts (`src/`):**

- The main WebSocket is session-bound with 1-byte-tagged binary framing (`ws.rs`); `SessionManager` is server-authoritative, survives reconnects, and serves history via since/paging (`HistoryMetadata`/`HistoryPage`).
- All HTTP routes sit behind one shared auth middleware (`lib.rs`); `api.rs` (session CRUD) and the nested `file_service`/`git_service` routers are the patterns to copy.
- `src-tauri` path-depends on the same crate: one backend implementation serves browser and desktop.
- Precedent warnings: agent CLI sessions accumulate ~5 MB of terminal history (`add-on-demand-terminal-history`); output retention was previously solved by rescue snapshots (`add-session-html-snapshots`).

**Frontend facts:**

- House convention is Model/Controller/View with state outside React, bridged by `useSyncExternalStore` (app's `models/` + `controller/`).
- `ui-kit` provides Monaco (markdown language id), collapsible/tabs/dnd building blocks, and explicitly does **not** provide markdown preview (README: injected as children).
- `packages/xterm-kit` is an empty package with exactly the needed deps pre-declared (zustand, dnd-kit, ui-kit, xterm + addons); it is designated the MVP host and future app base.
- MVP target runtime is **browser first** (user decision), so a frontend-only spawn path (Tauri shell) is not the starting transport.

## Goals / Non-Goals

**Goals:**

- One engine-agnostic cell event contract; engines plug in as thin TS adapters.
- A server channel that is JSON-oblivious: spawn from a template, pipe bytes, keep an append-only log, replay from a byte offset, report exit.
- Exactly-once mid-run reload catch-up with no event ids, no dedup logic, and no server-side event understanding.
- Secrets and spawn authority never reach the client; notebook files never contain keys.
- Markdown-first artifacts: finalized outputs are greppable, outline-navigable, git-trackable documents.
- A base-package shape (xterm-kit) that later absorbs the terminal view under the same Run abstraction.

**Non-Goals:**

- No in-house agent loop (no LLM API client, no tool executor) — engines own intelligence.
- No PTY/vt100 reuse for agent runs; no terminal-soup transport for structured events.
- No run survival across **server** restarts (child processes die with the server; engine session memory still survives on disk).
- No ACP adapter in this change — the contract only borrows ACP vocabulary; `dsh --profile acp` is a later upgrade.
- No multi-user/multi-watcher coordination; MVP is single-user, multi-tab tolerated.
- No two-way sync from hand-edited finalized markdown back into runs (re-runs append; edits are left alone).
- No Tauri-specific spawn path (browser first; the contract layer keeps transport swappable).

## Decisions

### D1. Engine route: headless adaptation (B2), contract-first

Considered: (A) in-house agent loop against OpenAI-compatible APIs — rejected: largest scope, re-builds what mature CLIs already do, frontier engines iterate faster than we can follow. (B1) wrap engine TUIs in xterm cells — rejected: reintroduces pain 1 (per-CLI interaction idioms) and forces scraping structured output out of terminal rendering. (B2) drive engines' headless machine-readable modes and normalize their event streams — chosen: reuses mature agents, gives clean events, and every pain point is solved at the source.

The durable asset is the **contract + adapter set**, not any single engine integration.

### D2. Engine #1: DSH headless; contract vocabulary aligned to ACP

DSH chosen for MVP: protocol readiness verified locally (NDJSON, session-first event, `--session-id` resume, stdout/stderr separation), and it is the team's daily driver. Alternatives: Claude Code (`claude -p --output-format stream-json`) — mature but subagent visibility degrades to a `Task` tool call with final result only (the header team-tree would flatten to two levels); Codex (`codex exec --json`) — viable second adapter, flags unverified (web search unavailable during exploration).

Contract event names borrow ACP's `session/update` vocabulary (`message-chunk`, `tool-call`, `tool-call-update`, ...). Payoff chain: MVP maps DSH NDJSON → contract; upgrade maps `dsh --profile acp` ≈ passthrough; ecosystem ACP agents (gemini-cli, claude-code-acp) then plug in nearly free; non-ACP engines keep hand-written mappers.

### D3. Transport: dedicated thin byte-pipe channel (not PTY piggyback, not Tauri spawn)

| | backend change | live stream | mid-run reload | stderr | browser mode |
|---|---|---|---|---|---|
| Option 0: Tauri spawn | none | clean | client-managed | separated | **no** |
| Option 1: PTY session piggyback | ~none | intact (`\r\n`) | vt100 grid soup | merged | yes |
| **Option 2: byte pipe (chosen)** | one route + one WS forwarder | clean | log + `since_bytes` | separated | yes |

Browser-first rules out Option 0 as the starting point. Option 1 is *viable* — the experiment disproved byte-level corruption — but rejected on principle: after reload, session history replays from the vt100 grid as width-wrapped display lines (ghost-text/OSC133R territory), so recovering NDJSON would mean re-scraping terminal soup, contradicting the notebook's structure-at-source promise; stderr merges into the event stream; stdin echo and resize reflow add noise and cost for zero benefit. Option 2 keeps the stream a plain byte channel end to end.

### D4. Engine knowledge split: templates + secrets server-side, protocols client-side

Clients send `{engine, cwd, prompt, sessionId?}` — never argv. The server resolves an `engines` registry in `config.json`:

```json
"engines": {
  "dsh-headless": {
    "cmd": "dsh", "args": ["headless", "--json"],
    "env": { "DEEPSEEK_API_KEY": "${secret:deepseek}" },
    "prompt_via": "stdin",
    "resume_flag": ["--session-id", "{sessionId}"]
  }
}
```

This contains the RCE surface to an allowlist, keeps keys out of frontend/files/git (notebook docs store only `keyRef`), and still leaves Rust JSON-oblivious: template resolution and env injection are data operations. All protocol translation (NDJSON → contract), prompt composition (context block + @-references), and session-id tracking live in TS adapters inside xterm-kit — the fast-iterating layer.

### D5. Reconnect: append-only run log + `since_bytes`, resume point = persisted length

Each run appends raw stdout bytes to a server-side log file (file-backed, not a memory ring — the 5 MB precedent). WS attach carries `since_bytes`; the server replays `log[since_bytes..]` then switches to live frames, then reports exit. Same family as the terminal-history since/paging protocol and SSE `Last-Event-ID`, with a byte offset instead of an event id — no server-side framing required.

**Exactly-once rule:** the client's resume point is the byte length of its **persisted** sidecar, not the bytes it remembers receiving. Consequences: debounced sidecar writes are safe (the unpersisted tail is simply re-sent); the model rebuilds deterministically from sidecar + replayed tail; no duplicates, no gaps, no dedup logic.

**Raw-byte discipline:** the sidecar stores bytes exactly as received (including `\r\n`); normalization (`\r` strip, `JSON.parse`, event mapping) happens only in the adapter/render layer — otherwise client byte counts and server log offsets diverge and the protocol breaks.

Server restart = run truly dies (accepted, see Non-Goals); the engine's own session store survives, so the cell degrades to "interrupted, re-run resumes the conversation".

### D6. Cell = persistent agent

The `session` event's `sessionId` is written back to cell metadata on every run; re-running a cell passes `--session-id`, so a cell accumulates conversation like a Jupyter kernel accumulates state. Spawn cwd is pinned to the notebook's workspace root because DSH sessions are stored per-workspace. Notebook-level sharing stays lightweight and explicit: a context block plus `@`-references to other cells' finalized outputs, composed into the prompt by the controller — no implicit shared-memory model.

### D7. Storage: dual representation, markdown-primary

- **While streaming**, truth is the structured header tree in `NotebookModel` (agent sections, subagent subsections, tool blocks); markdown text is a derived view.
- **On `run-end`**, the codec serializes the tree into finalized markdown: `# <agent>` / `## sub: <name>` headers, tool calls as collapsible quote blocks, status footer.
- **On disk**: `notebook.md` (frontmatter: provider/model/keyRef, cell order, session ids; body: prompts + finalized outputs) and `runs/<runId>.ndjson` sidecars (raw events = replay/audit view), both via the existing workspace file API, both git-trackable.
- Finalized markdown cells become plain editable text (Monaco, ui-kit); **editing and re-running are decoupled** — a re-run appends a new output section and never overwrites a hand edit.

Alternatives: ipynb-style JSON document — rejected, markdown-first *is* pain 3's answer; pure-markdown single source of truth — rejected, run state (streaming, statuses, session ids) does not live happily in a static document, and two-way sync is a trap.

### D8. xterm-kit shape: house MVC + Run-abstraction base narrative

```
packages/xterm-kit/src/
  contract/     cell event types + runtime guards + version
  engines/      EngineAdapter {spawnRequest, normalize}; dsh-headless.ts, mock.ts
  runtime/      AgentChannel: REST + WS client, attach/since, kill
  models/       NotebookModel (zustand): cells, runs, streaming buffers, header tree
  controllers/  NotebookController: runCell, cancel, insertCell, composePrompt
  views/        NotebookView / ConfigBar / AgentCell / MarkdownCell / OutlinePanel / ToolCallBlock
  persist/      docCodec: NotebookDoc <-> notebook.md + sidecars
  stories/ tests/
```

Streaming pipeline: WS bytes → adapter `normalize()` → per-run buffer coalesced per animation frame → `useSyncExternalStore` subscriptions → throttled markdown re-render (the terminal world's "fit on settle" philosophy: no heavy work on intermediate frames).

Base narrative: xterm-kit unifies on **Run** — a server-side, stream-producing, reconnect-surviving object. PTY run → xterm renderer (terminal cells; the terminal view migrates from app later, per ui-kit README's stated follow-up); agent run → markdown renderer (this change). Notebook cells are drag-reorderable (dnd-kit); notebook state lives outside React so even a keep-alive failure cannot lose it.

### D9. MVP slices and headline acceptance

- **MVP-0** (frontend only, parallelizable): contract v0 frozen against one sampled successful DSH run; mock engine replays sampled NDJSON in storybook; notebook UI (config bar, agent cell, streaming markdown cell, outline) complete against the mock.
- **MVP-1** (backend thin route + real engine): `POST/GET/DELETE /api/agent/runs` + `/ws/agent` byte forwarder + engines registry; dsh-headless adapter; **acceptance: run "list files, then reply ok" end-to-end, then reload the browser mid-run — the cell shows reconnecting, catches up from the persisted offset, and continues to completion with the finalized markdown cell and sidecar showing no gap and no duplication.**
- **MVP-2** (pains 2/3 closed): subagent header tree from real subagent events; context block + @-references; docCodec persist/reopen; notebook registered as a multi-instance keep-alive surface in center/zones.

## Risks / Trade-offs

- [Success-path DSH events unsampled — delta/tool/subagent shapes unknown] → first task of MVP-0 is one sampled successful run (`DEEPSEEK_API_KEY=... dsh headless --json "..." > sample.ndjson`); contract v0 freezes against real bytes; adapters stay thin so schema surprises stay local.
- [DSH CLI drift (flags, event schema, session format across versions)] → record engine version in run metadata; runtime guards reject unknown event shapes into a raw-fallback section instead of crashing; mock-replay tests pin the sampled fixtures.
- [Subagent granularity may be coarse in headless NDJSON (as in Claude Code's `Task` flattening)] → contract keeps `subagent-start/end` optional; if DSH flattens, MVP-2 degrades gracefully to tool-call-level sections under the agent header; the sampling task decides.
- [Run log growth on very long runs] → file-backed by design (no memory cap); post-exit GC follows the snapshot-dir policy; MVP ships without auto-GC and documents manual cleanup.
- [Sidecar flush lag widens the replay window after reload] → bounded debounce (replay cost is linear, client-side, and idempotent by the exactly-once rule); flush on `run-end` and on `pagehide`.
- [Byte-offset protocol is strict: any client-side stream mutation breaks `since_bytes`] → raw-byte discipline is a contract-level invariant with a dedicated unit test (persist === received bytes).
- [Markdown renderer selection affects bundle size and collapse/outline behavior] → decide during MVP-0 behind the `MarkdownCell` seam; prefer a small parse library + own component mapping over a heavy all-in-one.
- [PTY piggyback will look tempting again when the backend route hits friction] → this file records the experiment and the rejection rationale; revisit only if Option 2's cost materially exceeds one route + one forwarder.

## Migration Plan

Greenfield — no data migration. Backend additions are route-additive behind existing auth; `config.json` gains an optional `engines` section (absent = endpoints return an empty registry). Implementation note (MVP-1): the workspace file API could not create parent directories, which blocks first-save of `notebook.md` under a notes dir and first `runs/<runId>.ndjson` sidecar write; a minimal, opt-in directory-ensure capability is added to `file_service` (no default behavior change, same auth, strict file-root containment) as a route-additive backend extension. The notebook surface is not registered in the dock until MVP-2, so MVP-0/1 ship invisible to the existing workspace; rollback is removing the routes and the surface registration.

## Open Questions

- Markdown renderer library — **decided (task 5.1)**: `marked@18` used as a synchronous zero-dependency LEXER + own React component mapping, seam-isolated behind `MarkdownCell` (`src/views/markdown.tsx`, `MarkdownCell.tsx`, `ToolCallBlock.tsx`). Token mapping gives collapsible tool-quote blocks with stable `h-tool-<callId>` anchors and dedup'd heading slugs for outline navigation; `lexer()` memoized per markdown string pairs with the model's per-frame coalescing as the D8 throttled re-render; injection-safe (html tokens render inert, link/image URLs scheme-allowlisted). Rejected: heavy all-in-one renderers (fragile plugin surgery for the collapse/anchor seams, bundle size).
- WS handshake details for `/ws/agent` (auth token carriage — follow the main WS pattern).
- Run log GC timing/policy (post-MVP; snapshot-dir precedent available).
- Multi-tab semantics for one run (MVP: broadcast to all attached watchers is acceptable; last-writer-wins for the sidecar).
- Outline panel placement: in-notebook gutter vs a right-rail info section (both cheap; decide with MVP-2 dock integration).
