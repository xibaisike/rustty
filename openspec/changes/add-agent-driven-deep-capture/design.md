# Design

## Context

See proposal.md (Why) and the two spec deltas for the behavior contract. Current state that shapes this design:

- `src/snapshot/deep.rs` already contains the capture machinery worth keeping: `settle()` (grid-hash quiescence polling), `frame_hash`, `stitch_pages` (maximal row-overlap merge), `capture_visible`, and Drop-guard patterns for restore + lock release. Its *policy* (allowlist, per-app key maps, stall-as-EOF) is what gets removed.
- The agent-run channel (`src/agent/spawn.rs`, `AgentManager::create_run`, `RunRequest`) spawns engine templates as piped child processes with prompt-via-stdin, durable stdout logs, progress watch channels, and `request_kill`. `Run::wait_for_exit` / `subscribe_progress` exist for supervision.
- Engine plans (`src/config.rs` `EngineTemplate::build_plan`) resolve `{model}`/`{baseUrl}` tokens and `${secret:NAME}` env refs at spawn time. There is no per-run env injection today.
- Verified: dsh ships `@deepseek-ai/dsh-mcp-client` supporting `transport: streamable-http` with custom `headers`, configured as a cordis plugin entry (the same patch mechanism `dsh-llm-patch.yml` already uses). Header values can reference `process.env` via `!!js`.
- Sessions track the shell's pid + start time (`pty_root_pid`, `pty_root_start`, set in `src/pty.rs` spawn) and the foreground pg leader (`PtyHandle::process_group_leader`). "Foreground is not the shell" is a pid comparison, not a name guess.
- Server is axum 0.7; routes carry a shared `auth_middleware`. The snapshot list endpoint already piggybacks volatile `DeepEligibility` for a polling UI.

## Goals / Non-Goals

**Goals:**
- Agent decides capture strategy; server owns every mechanism and guarantee (settle, stitch, gating, restore, bounds, lock).
- Captured bytes never pass through model tokens — the agent sees one screenful per turn; the document is assembled server-side.
- Reuse the agent-run channel and the snapshot store/render path unchanged.
- Async UX with no new frontend transport: the existing list polling carries capture state.

**Non-Goals:**
- No raw-byte PTY access for the agent, ever.
- No fallback to the old deterministic loop (removed; agent failure is an explicit error).
- No multi-session or long-lived MCP tokens; one token per capture job.
- No change to `full` (visible-grid) snapshots, snapshot HTML format, or storage layout.
- No notebook UI for capture runs; the run is backend-internal (its log remains inspectable via the existing agent API).

## Decisions

### D1. Capture state machine in a `CaptureManager`, tools operate on it

New in-memory registry (sibling of `AgentManager`): `captureId -> CaptureState`. States: `AwaitingRestore -> Capturing -> Finalizing -> Done | Failed(reason)`. `CaptureState` holds: session name, original foreground pid+comm+start-time, accumulated `Vec<ScreenSnapshot>`, registered restore keys, page count, deadlines, the agent run id, and the scoped token. The per-session `capture_in_progress` flag stays as the concurrency gate. A supervisor tokio task per capture watches the agent run (`subscribe_progress`/`wait_for_exit`) and the deadlines; every termination path (finish, abort, run exit without finish, timeout, kill) runs the same finalizer: gated restore → lock release → state update. Drop guards backstop panics.

*Alternative:* stateless tools re-deriving everything per call — rejected; restore registration and frame accumulation are inherently stateful, and the fail-closed rule needs a state machine.

### D2. Named-key vocabulary, mapped server-side

Tools accept key *names*: `space, enter, up, down, page_up, page_down, home, end, g, G, q, esc`. The server maps names to bytes (CSI sequences for navigation; these work across less/more/htop). `search(text)` sends `/` + sanitized text + `enter`; text with any control character is rejected. Rationale: `man` runs `less`, which has shell escapes (`!cmd`, `:cmd`) — a foreground gate cannot stop those because the write happens *while the pager is foreground*. Raw bytes are therefore unsafe at any gate; a named vocabulary makes the dangerous sequences inexpressible. `q` and `esc` are included so the agent can exit pagers or back out of modes deliberately.

*Alternative:* raw bytes + denylist — rejected; denylists over escape sequences are leaky.

### D3. Agent-registered restore, fail-closed, foreground-gated execution

`set_restore(keys)` must succeed before the first `send_keys`/`search` (error otherwise). Registration is replaceable. At termination the server writes the registered keys **only if** the foreground pg leader still matches the recorded original app (pid + start-time comparison; comm as a sanity check). If the app exited (e.g. `more` at EOF), restore is skipped and reported (`executed | skipped_app_gone`). Result reports restore outcome honestly; exact position is best-effort by design.

*Alternative:* server-tracked scroll counting — rejected by decision in exploration; it breaks when the agent uses `G`, search, or `q`.

### D4. Eligibility: writable + foreground leader ≠ session shell

`eligibility()` becomes `writable && leader_pid != pty_root_pid` (start-time verified against pid reuse). `DeepEligibility.app` stays for UI explanation. The allowlist constant and per-app key/restore maps are deleted.

### D5. Minimal hand-rolled MCP streamable-HTTP endpoint

New route `POST {base}/api/capture/mcp` speaking JSON-RPC 2.0: `initialize`, `notifications/initialized`, `tools/list`, `tools/call`, `ping`. Responses are plain `application/json` (the Streamable HTTP spec permits this; the MCP SDK client dsh uses accepts JSON responses). Auth: `Authorization: Bearer <capture-token>` looked up in the `CaptureManager`; the route is mounted **without** the shared credential middleware (the agent child cannot know server credentials) — the unguessable per-capture token is the auth, and it fixes the target session (tools take no session parameter). GET (server→client SSE stream) returns 405; no server-initiated messages are needed.

*Alternative:* `rmcp` SDK — its axum integration targets axum 0.8; adopting it means an axum upgrade across the server. Rejected for blast radius; the needed MCP subset is small. Revisit if the tool surface grows.

### D6. Agent wiring: capture engine template + per-run env

- New engine template `dsh-capture` in `config.json` (same `dsh headless --json` family) with its own patch file. The patch mounts one `dsh-mcp-client` instance: `transport: streamable-http`, `url`/`headers` read from `process.env.TTYX_CAPTURE_URL` / `TTYX_CAPTURE_TOKEN` via `!!js`, `failOnStartupError: true` (missing wiring must fail the run fast, not silently produce a tool-less agent).
- The capture patch also **disables dsh's native execution tools** (bash, fs editor, web): the capture agent must act *only* through the MCP tools, otherwise its own shell tool bypasses every guarantee in D2/D3. Exact cordis patch syntax for tool removal is a verification task (T1).
- `RunRequest` gains `extra_env: BTreeMap<String, String>`, merged over the resolved plan env in `create_run`. The orchestrator injects the per-run URL + token. No template placeholder changes; notebook runs are unaffected (empty extra_env).
- Prompt: session context (app, cmdline, cwd, size), the tool contract, strategy guidance (prefer paging; stop at content end; live apps like htop: capture a few pages then finish), budget, and the instruction that final answers are verdicts, never content.

### D7. Async API over existing polling

`POST ?deep=1`: validate eligibility + lock, create capture + token, spawn run, return `202 {captureId, runId, state}`. `list_snapshots` response gains `capture: {state, reason?, pages}` next to `deep` eligibility. Frontend: Deep button → 202 → pending indicator; existing list polling picks up completion (snapshot entry) or failure (reason). No new WS channel; `/ws/agent` remains available for debugging the run log.

*Alternative:* attach the Snapshots section to `/ws/agent` — rejected; it would pull the notebook adapter machinery into the Info panel for a job that finishes in tens of seconds.

### D8. Bounds

`MAX_PAGES = 512` (kept). Overall deadline 120s and inter-call idle timeout 60s (agent turns are slower than the old 75ms poll loop; the old 30s overall bound is too tight). Every tool response carries `pagesLeft` / `timeLeftMs`. On any bound: refuse further writes, kill the run (`request_kill`), run the finalizer, fail with `bounds` / `timeout` reason.

## Risks / Trade-offs

- [Pager content is untrusted agent input (prompt injection)] → named keys make shell-escape sequences inexpressible; foreground gate blocks writes once the shell is foreground; native dsh tools disabled (D6); token scopes blast radius to one session's capture.
- [dsh patch cannot disable native tools as assumed] → T1 verification spike before building the orchestrator; fallback: a dedicated minimal cordis composition for capture instead of a patch over the headless bundle.
- [Latency/cost: ~1 LLM turn per page, tens of seconds per capture] → fast model default (template's first model), hard bounds, budget feedback lets the agent wrap up early; async UX so nothing blocks.
- [Restore fidelity is best-effort (agent may have jumped/searched)] → honest `restore` reporting in the result; `esc`/`q` in vocabulary let the agent normalize state before finishing; guidance in the prompt to restore-friendly strategies.
- [Server restart mid-capture loses in-memory state; restore cannot run] → accepted, same exposure as today's in-flight captures; the pager may be left displaced. Snapshot store itself is restart-safe (unchanged).
- [MCP client quirks (reconnect loops, tool-name normalization)] → `failOnStartupError: true`, server-qualified tool names documented in the prompt, integration test against the real dsh engine (not only a mock client).
- [Two axum/MCP ecosystems drifting] → hand-rolled endpoint is pinned to the MCP subset dsh exercises; integration test is the contract guard.

## Migration Plan

1. Archive/sync `add-session-html-snapshots` and `add-agent-notebook-mvp` first (both fully implemented) so main specs exist for the MODIFIED delta.
2. Land backend (CaptureManager + MCP endpoint + orchestrator + RunRequest.extra_env) with the old `capture_deep` policy still present behind the new path until the frontend switches; then delete the policy layer and allowlist.
3. Deployment config: add `dsh-capture` engine template + capture patch file to `config.json` (requires the same `DEEPSEEK_API_KEY` secret the notebook already uses).
4. Frontend switch to 202/polling semantics.
5. Rollback: revert code; snapshot files and store format are unchanged, so no data migration either way.

## Open Questions

- Exact cordis patch syntax to disable native dsh tools (T1 spike; does not change specs or approach — only the patch file's content).
- Whether `dsh headless` accepts the capture patch alongside the existing LLM patch in one file or needs a merged patch (T1; wiring detail).