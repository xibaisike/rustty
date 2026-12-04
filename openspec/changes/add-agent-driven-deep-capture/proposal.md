# Proposal

## Why

Deep capture today drives the user's live PTY with a hardcoded pager loop: a `{more, man, htop}` allowlist, per-app scroll keys, settle-hash polling, row-overlap stitching, and best-effort restore keys. Every stage is a workaround for one fact — pager content never enters scrollback — and the result is fragile (unknown pagers rejected, `htop` never settles, restore is guesswork). Letting a CLI agent decide *how* to capture, through a small MCP tool surface backed by the existing deterministic machinery, removes the allowlist and the per-app hardcoding while keeping the safety guarantees server-side.

## What Changes

- **BREAKING** (behavioral): `POST /api/sessions/:name/snapshots?deep=1` becomes an async job — it returns `202` with a capture/run id instead of blocking and returning the created snapshot. The snapshot appears in the list when the capture finishes.
- **BREAKING** (behavioral): the `{more, man, htop}` pager allowlist is removed as the deep-capture gate. Eligibility becomes: writable server + the session's foreground process is not the session's shell. The deterministic scroll loop (`capture_deep`'s policy layer) is removed; its machinery (settle polling, frame hashing, page stitching, guards) is reused inside the new MCP tools.
- New MCP server endpoint (streamable HTTP) exposing session-scoped capture tools to the agent: `capture_context`, `send_keys` (named-key vocabulary only), `search`, `set_restore`, `finish`, `abort`.
- Agent-registered restore, fail-closed: no keys may be sent until restore keys are registered; registered restore executes on every exit path (finish, abort, agent crash, timeout), gated on the foreground still being the original app.
- Server-side safety enforced per tool call: foreground gate before every PTY write (keys can never land in a shell), named-key allowlist (no raw bytes, no `less` shell-escape characters), page/time bounds, one capture per session.
- Deep capture orchestrator: creates the capture state, spawns a `dsh-headless`-family agent run via the existing `AgentManager` with a per-run scoped token and MCP wiring, and finalizes the snapshot from server-accumulated frames (content never passes through model tokens).
- Info panel Snapshots section: Deep button eligibility follows the new gate; a capturing/pending state and failure reason are shown while the async job runs.

## Capabilities

### New Capabilities

- `session-capture-mcp`: the MCP tool surface ttyx exposes to a capture agent — tool contracts, named-key vocabulary, per-call foreground gating, agent-registered restore with server-enforced execution, bounds, and per-run token scoping.

### Modified Capabilities

- `session-html-snapshots`: "Pager deep capture" becomes agent-driven deep capture (new eligibility gate, async job, agent strategy instead of the allowlist loop); "Snapshot management API" gains the async deep-create contract and capture status; "Snapshots section in the Info panel" gains pending/failed capture states and the new eligibility wording.
  - Ordering dependency: this capability is currently defined only by the active, fully-implemented change `add-session-html-snapshots` (not yet archived to `openspec/specs/`). That change must be synced/archived before or together with this one; the delta here MODIFIES its requirement texts.

## Impact

- **Backend**: `src/snapshot/deep.rs` (policy removed, machinery kept), `src/snapshot/api.rs` (async create, capture status in list), new `src/snapshot/capture/` orchestrator + MCP endpoint; `src/agent/spawn.rs` / `src/config.rs` (per-run env injection for MCP wiring); `Cargo.toml` (MCP server SDK dependency, e.g. `rmcp`).
- **Config**: a capture engine template (e.g. `dsh-capture`) whose dsh patch mounts `@deepseek-ai/dsh-mcp-client` (streamable-http, url/headers from per-run env). Verified: dsh ships `dsh-mcp-client` with `streamable-http` transport and header auth.
- **Frontend**: `packages/app` snapshot API/model/controller/`SnapshotsSection` — 202 handling, pending state, polling for completion, eligibility tooltip wording.
- **Specs/process**: depends on `add-session-html-snapshots` and `add-agent-notebook-mvp` being archived (both fully implemented).
- **Security**: pager content is untrusted agent input; mitigations are the named-key vocabulary, per-write foreground gate, and token-scoped single-session MCP access. Restore fidelity becomes best-effort by design (agent-chosen strategy), reported honestly in the result.