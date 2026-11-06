# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Developers who drive terminal-based coding agents — first and foremost the ttyx team itself (dogfooding). Their situation: several agent CLIs (dsh today, others later), each configured and operated differently, running long sessions whose output piles up as unsearchable terminal scrollback (this repo's own history records agent CLI sessions approaching 5 MB of scrollback).

## Product Purpose

ttyx is a browser-first terminal workspace (Rust server + web/Tauri frontend). Within it, the agent notebook (`packages/xterm-kit`) turns agent work into a Jupyter-like document: each chat cell drives a mature agent CLI in headless mode, output materializes as markdown cells, subagents nest as document sections, and a full interactive terminal (xterm) can live in a cell beside them. Success means agent output is greppable, outline-navigable, resumable across browser reloads, and git-friendly by construction.

## Positioning

The notebook never builds an agent loop. It drives mature agent CLIs through their machine-readable headless modes and normalizes the event streams into one cell-event contract (ACP-aligned vocabulary). The durable asset is the contract plus the adapter set; any single engine integration is replaceable. Markdown is the primary artifact — not ipynb-style JSON, not terminal soup.

## Operating Context

- Browser-first against the ttyx Rust server; the Tauri desktop app inherits the same backend.
- Engines are configured server-side (a registry in `config.json`); the client sends an engine name and a prompt, never argv or keys. Documents carry a key *reference* only.
- Documents persist as `notebook.md` (frontmatter: engine/model/keyRef, cell order, session ids; body: prompts + finalized outputs) plus raw NDJSON run sidecars, both through the workspace file API, both git-trackable.
- Runs survive browser reload: byte-offset reconnect (`since_bytes`) with exactly-once catch-up; a server restart degrades a cell to "interrupted, re-run resumes the conversation".
- Notebooks dock as multi-instance keep-alive surfaces in the center/zones tab system, beside terminals, editors, and diffs.
- Single-user; multi-tab tolerated.

## Capabilities and Constraints

- Cell kinds: chat (agent), markdown, xterm. Cells support add, delete, and drag-reorder.
- Chat cell: per-cell engine selector (top-right of the cell); prompt composed from a notebook-level context block plus @-references to other cells' finalized outputs; output renders as streaming markdown; mid-run questions and tool-permission requests surface as in-cell blocking cards with an off-screen attention badge; subagent events auto-create nested output sections.
- Xterm cell: a complete interactive terminal attached to a real PTY session on the server's session manager; terminal scrollback stays out of the persisted document.
- Cell = persistent agent: the engine session id is stored per cell and passed on re-runs; run cwd is pinned to the notebook's workspace root.
- Security: engine allowlist plus server-side secret injection; no key material in the frontend, documents, or git.
- The implemented MVP baseline and its verified engine/backend facts live in `openspec/changes/add-agent-notebook-mvp/` (proposal, design, specs, acceptance records).

## Evidence on Hand

- `openspec/changes/add-agent-notebook-mvp/`: proposal.md (the why), design.md (verified engine + backend facts), specs/, tasks.md, acceptance records.
- Sampled DSH headless NDJSON fixtures (success, tool-use, and error paths) in the xterm-kit test suite.
- A working MVP implementation with Storybook stories in `packages/xterm-kit` — the incumbent this design round extends and re-skins.

## Brand Commitments

- The notebook wears the **category canon** — the Jupyter-class notebook executed at full craft — chosen by the user over four bolder directions (2026-10-24). No irony, no smuggled quirk.
- The craft bar is **Deepnote / Hex**: polished cell states, left-gutter actions, soft surfaces, excellent streaming and loading states.
- The notebook lives inside the ttyx app's warm-paper chrome; the canonical document look must hold in both light and dark themes via the ui-kit token system.

## Product Principles

1. **Structure at the source.** Agent output becomes navigable markdown as it streams — never rescued from scrollback after the fact.
2. **Engines own intelligence.** No in-house agent loop; adapters stay thin so engine drift stays local.
3. **Secrets never travel.** Spawn authority and key material stay server-side; documents carry references, never keys.
4. **The document is the durable artifact.** UI state is derived and disposable; `notebook.md` plus sidecars are the truth you keep, grep, and commit.
5. **Runs outlive the browser.** Reconnect and exactly-once catch-up are contract-level guarantees, not best-effort recovery.
