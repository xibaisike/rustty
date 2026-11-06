# PRD — Agent Notebook (`packages/xterm-kit`)

Status: draft, product-level. Companion documents: `PRODUCT.md` (positioning, principles, operating context), `DESIGN.md` (visual system), `openspec/changes/` (implementation record). This PRD states *what the product is for and what it must do*; specs state *how it is verified*.

---

## 1. Background: two kinds of agent product

Agent products ship in two shapes, and they are not interchangeable — each is good at what its surface is good at.

| | **CLI agent** | **GUI agent (web / desktop)** |
|---|---|---|
| Surface | Terminal | Visual, navigable document/UI |
| Strength | Close to the Linux environment: files, processes, network, scripts | Visualisation and comparison: documents, code, charts, artifacts side by side |
| Typical work | Crawling & research, quality checks, test-case regression, data analysis | Reviewing plans, comparing proposals, presenting deliverables, showing artifacts |

Today these are two separate worlds. Research done in a terminal ends as scrollback; the document that should carry it starts empty; and the comparison a document makes easy (three runs, three models, side by side) is impossible in a terminal.

## 2. Vision: ttyx delivers the whole chain

ttyx's base is the terminal. On top of it, ttyx offers **two ways to drive agents — CLI and web — over the same workspace**, so a single project can move between them without losing state.

The product goal is **full-chain capability support**: from investigation to delivered artifact, each stage running on the surface that suits it best, with every stage's output durable and hand-off-able to the next.

```
      CLI surface                          Web / GUI surface
      (interactive terminal)               (agent notebook)
   ┌──────────────────────┐          ┌──────────────────────────────┐
   │ crawl, explore,      │  ─────►  │ plan & design review,        │
   │ run scripts, probe   │          │ multi-run comparison,        │
   │ quality, regression  │  ◄─────  │ artifact inspection          │
   └──────────────────────┘          └──────────────────────────────┘
              │                                     │
              └────────── notebook.md + workspace files ──────────┘
                        (one shared, git-trackable truth)
```

The notebook (`packages/xterm-kit`) is where the **web side** of that chain lives. It does not replace the terminal; it pairs with it. Within one notebook document:

- a **chat cell** drives a mature agent CLI in headless mode — this is where plans and designs are produced;
- a **terminal cell** is a real interactive PTY — this is where flexible CLI agent work happens;
- a **markdown cell** holds the durable, greppable, outline-navigable result.

Neither surface is subordinate. The terminal wins on environment reach and interactive improvisation; the notebook wins on structure, comparison, and durable delivery.

## 3. The delivery lifecycle

A ttyx project runs the same four stages. Stage ownership by surface is the product's core claim.

### Stage 1 — Investigation, plan, and design proposal
*Surface: notebook chat cell (headless CLI agent).*

The agent crawls and researches, then writes a plan and a design proposal as markdown output: goals, constraints, options considered, recommended approach. Output lands in the document as it streams — greppable and outline-navigable, never rescued from scrollback.

Acceptance: after this stage the user can read the plan and design in the document, find it by search and outline, and see which cells it drew on through @-references.

### Stage 2 — User-driven analysis and design revision
*Surface: notebook (comparison, editing) + terminal cell (ad-hoc verification).*

The user analyses the data, pushes back, and revises the design. Two mechanisms serve this:

- **multiple runs per chat cell** — run the same prompt against different models/engines, keep every result on the backend, and present the runs as a comparable set (each run's conversation and artifacts inspectable). This is the notebook's decisive advantage over a terminal.
- **interactive terminal cell** — when a revision needs a quick CLI probe, the user runs it beside the record instead of switching tools.

Acceptance: the user can hold three candidate plans side by side, open each run's full conversation, and converge on one, with the decision visible in the document.

### Stage 3 — Task submission and production
*Surface: notebook chat cell → produced artifacts.*

The converged design is submitted as a task. The agent produces deliverables — code, PPT, video, documents — which are **artifacts** attached to the run that produced them and inspectable from the notebook.

Acceptance: from a run, the user can see and open what it produced, not just what it said.

### Stage 4 — Quality check and regression
*Surface: interactive terminal cell (flexible CLI agent), with results referenced into the document.*

Quality inspection and use-case regression are interactive, environment-touching work, so they belong in a terminal cell running whatever CLI the user's project uses. What matters for the product is that the notebook can **carry the result forward**: the terminal cell sits beside the document, and its relevant output is referenced by downstream cells (Stage 5 of the loop — re-planning).

Acceptance: a regression run happens in-notebook, and its outcome can be cited by a later chat cell without copy-pasting from scrollback.

## 4. Product requirements

### R1 — Two agent surfaces in one workspace
ttyx SHALL offer a CLI surface (interactive terminal) and a GUI surface (agent notebook) over the same workspace files, so a project can move between them per stage. State that matters (documents, run records, produced files) SHALL live in the shared workspace, not in one surface's memory. *(terminal: shipped; notebook: shipped as a surface in the dock system)*

### R2 — Headless CLI agents as the intelligence
The notebook SHALL drive mature agent CLIs in headless mode and normalize their event streams into one cell-event contract. It SHALL NOT implement its own agent loop. Adding a new engine SHALL be an adapter, not a rewrite. *(shipped: `dsh-headless` + `mock`)*

### R3 — Chat cell: model/engine selection per cell
Each chat cell SHALL offer an engine/model selector in the cell header, and the selection SHALL persist with the cell in the document. *(shipped: `AgentCellState.engine` + per-cell selector; model-level selection within one engine is the next increment — see §6)*

### R4 — Chat cell: repeated execution, persisted runs, front-end run history
A chat cell SHALL be executable any number of times. Every run's raw event stream SHALL be persisted to the backend, and the document SHALL be the persistent index of that cell's runs. The front end SHALL list a cell's runs from the document index without fetching their content, and SHALL load a run's content only when the user opens it. *(shipped: `add-notebook-run-history` — persisted `runs` list, lazy load, NDJSON replay, run deletion)*

### R5 — Run inspection: conversation and artifacts
Opening a run SHALL show the run as it happened — the conversation, tool activity, subagent sections, and (per R6) the artifacts it produced — rendered through the same pipeline as a live run. *(conversation + tool + subagent: shipped; artifacts: next increment)*

### R6 — Artifacts as first-class run output
A run's produced files (documents, code, charts, PPT, video) SHALL be attachable to the run record and inspectable from the run in the notebook. Artifacts SHALL live in the workspace (git-trackable), with the document holding a path reference — never the bytes, never a secret. Deliverable types the notebook renders inline (code, documents, charts) SHOULD render in-place; others SHALL open through the workspace's existing file surfaces. *(design-defined, not yet implemented — see §6)*

### R7 — Interactive terminal cell
An interactive terminal cell SHALL be a complete xterm bound to a real PTY session on the server's session manager, capable of running any CLI agent the user's environment provides. Terminal scrollback SHALL NOT enter the persisted document. *(shipped; the app-side PTY binding to the ttyx session channel is the remaining slice)*

### R8 — Durable document
The document SHALL persist as markdown (`notebook.md` frontmatter + body) plus raw per-run NDJSON sidecars, through the workspace file API, both git-trackable. UI state SHALL be derivable and disposable; the document plus sidecars SHALL be the truth a user keeps, greps, and commits. *(shipped)*

### R9 — Runs outlive the browser
Runs SHALL survive browser reload via byte-offset reconnect with exactly-once catch-up; a server restart SHALL degrade a cell to "interrupted", and a re-run SHALL resume the conversation. *(shipped)*

### R10 — Agents can block on the user
Mid-run questions and permission requests SHALL surface as in-cell blocking cards with an off-screen attention badge, and the resolution SHALL be recorded in the document at the point it happened. *(shipped in the client; the server-side answer path to a live engine is the remaining slice)*

### R11 — Security: secrets never travel
Engine spawn authority and API key material SHALL stay server-side (registry allowlist + server-side secret injection). The client SHALL send an engine name and a prompt, never argv or keys. Documents SHALL carry key *references* only. *(shipped)*

### R12 — Navigability
Streaming agent output SHALL become a header tree as it arrives (subagents nest as document sections), navigable through an outline, with @-references composing other cells' finalized outputs into a run's prompt. *(shipped)*

## 5. Non-goals

- **Building an agent loop, planner, or model runtime.** Engines own intelligence; drift stays inside an adapter.
- **Replacing the terminal for environment-heavy work.** Crawling, quality checks, and regression stay on the CLI surface; the notebook does not grow into a shell IDE.
- **Being a Jupyter kernel host.** The notebook's unit is a whole agent CLI run, not a Python cell with an in-process kernel.
- **ipynb-compatible storage.** Markdown is the artifact; JSON notebook files and terminal soup are both rejected.
- **Multi-user collaboration, sharing, and permissions.** Single user, multi-tab tolerated.
- **In-notebook terminal scrollback persistence.** Terminal state is terminal state.

## 6. Current state and gaps

Implemented and verified (see `openspec/changes/`):

- cell-event contract + `dsh-headless` / `mock` adapters; runtime channel with reconnect;
- chat cells with per-cell engine override, streaming markdown output, subagent sections, outline, @-references, context block;
- interaction cards (question / permission) with attention badge;
- persisted per-cell run history with lazy loading, NDJSON replay, and deletion;
- `notebook.md` + sidecar codec, mid-run reload recovery, markdown-primary materialization;
- xterm cell (client + `LocalEchoPty`), canon visual system, Storybook coverage, 254+ tests.

Gaps between this PRD and the implementation — each needs an OpenSpec change:

1. **Model selection within an engine (R3).** Today's selector picks an engine; the lifecycle needs model/dataset-level choice per run, persisted per run.
2. **Artifacts (R6).** No artifact concept exists in the contract, the run record, or the views. Needs: an artifact event/record, a document-side reference list per run, and run-level artifact inspection UI.
3. **Run comparison (Stage 2).** Runs are listed and openable one at a time; side-by-side comparison of N runs is the lifecycle's decisive capability and is not built.
4. **Terminal-cell result hand-off (Stage 4).** A terminal cell's output cannot yet be referenced by a downstream chat cell; today references cover finalized markdown outputs only.
5. **App-side PTY binding (R7)** and **server answer path for interaction cards (R10)** — both known follow-up slices.

## 7. Success signals

- A project can go investigation → design → production → regression → revision without leaving ttyx, and the hand-offs lose no state.
- Agent output is findable by grep and by outline; nothing needed later is trapped in scrollback.
- A user can compare candidate plans from different models and defend the choice with the recorded runs.
- Deliverables produced by a run are reachable from the run that produced them.
- A reload never costs a run; a committed notebook is a readable, reviewable diff.
