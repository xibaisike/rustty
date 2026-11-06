# DESIGN — Agent Notebook (`packages/xterm-kit`)

Companion documents: `PRD.md` (why, lifecycle, requirements), `PRODUCT.md` (positioning, principles),
`openspec/changes/` (verified implementation record + acceptance), `.impeccable/design.json` (visual tokens).
This file is the **product + technical design**: what the core features are, how they look and behave, how data
moves, and who does what.

Status markers: **[shipped]** = implemented and verified in this package; **[gap]** = required by `PRD.md`,
not yet built (see PRD §6).

---

## 1. Product framework

### 1.1 Where the notebook sits

ttyx is a terminal base with two front doors onto the same workspace. The notebook is the GUI door.

```
┌─────────────────────────── ttyx app (browser / Tauri) ───────────────────────────┐
│  tab strip: terminals · editors · diffs · notebooks   (surface-zone dock system)  │
│                                                                                  │
│  ┌─────────────────────────── agent notebook ───────────────────────────────┐    │
│  │  header chrome: theme · settings ⚙   (all config lives in Settings)       │    │
│  │  ┌────────────────────────── document column (880) ────────┬───────────┐ │    │
│  │  │  chat cell  → markdown output cells → …                 │  outline  │ │    │
│  │  │  terminal cell (dark card)                              │   rail    │ │    │
│  │  └─────────────────────────────────────────────────────────┴───────────┘ │    │
│  └──────────────────────────────────────────────────────────────────────────┘    │
└──────────────────────────────────────────────────────────────────────────────────┘
        │ workspace file API            │ agent run channel (WS, bytes)   │ PTY WS
        ▼                               ▼                                ▼
  notebook.md + runs/*.ndjson      engine registry (config.json)     session manager
  (git-trackable truth)            server-side secret injection     (real PTY)
                                        │ exec (never PTY)
                                        ▼
                              dsh headless --json  /  <next engine>
```

Three structural commitments, inherited from `PRODUCT.md`:

1. **No agent loop in-house.** The notebook is a *driver + document*, not an intelligence.
2. **Secrets never cross the wire inward.** The client sends `{engine, prompt, cwd, sessionId?}`; argv and keys
   are server-resolved.
3. **Markdown is the artifact.** The document is greppable, outline-navigable, and reviewable as a diff.

### 1.2 Layer map (MVC, house convention)

State lives outside React; views subscribe through one `useSyncExternalStore` bridge.

```
                    ┌──────────────────────────── contract/ ───────────────────────────┐
                    │ events.ts  guards.ts  version.ts   (ACP-aligned vocabulary)      │
                    └───────▲──────────────────────────────────────▲──────────────────┘
                            │ normalize()                          │ emit events
      ┌─────────────┐   ┌───┴──────────┐              ┌────────────┴──────────────┐
      │ engines/    │   │ models/      │              │ controllers/              │
      │ dsh-headless│   │ NotebookModel│◄── mutations ┤ NotebookController        │
      │ mock        │   │ outputTree   │              │ NotebookPersistence       │
      │ types       │   │ outline      │              │ runRecovery  runReplay    │
      └──────▲──────┘   └───▲──────────┘              │ NotebookProvider (ctx)    │
             │              │ getSnapshot               └──────────┬────────────────┘
             │              │                                    │ useNotebook()
      ┌──────┴──────────────┴─────────────────────────────────────▼───────────────┐
      │ views/  NotebookView · SortableCell · AgentCell · MarkdownCell · XtermCell │
      │         RunHistory · OutlinePanel · RefsPicker · ContextBlockEditor         │
      │         InteractionCards · ToolCallBlock · ThinkingBlock                    │
      │         AttentionBadge · AppHeader + SettingsDialog                         │
      └──────────────────────────────▲────────────────────────────────────────────┘
                                     │
      ┌──────────────────────────────┴────────────────────────────────────────────┐
      │ runtime/  AgentChannel (RunChannelPort)  frames  transport  errors        │
      │ persist/  docCodec  sidecar  fileStorage  flushPolicy  runFileLoader      │
      │ terminal/ PtyTransport (seam)  LocalEchoPty (dev)                         │
      └───────────────────────────────────────────────────────────────────────────┘
```

---

## 2. Core features

### F1 — Chat cell: a headless agent run, materialized as document text **[shipped]**

A chat cell is a prompt plus a run control. Running it:

1. composes the prompt — notebook **context block** + body + **@-references** to other cells' finalized outputs
   (`controllers/NotebookController.composePrompt`);
2. resolves the effective engine (per-cell override, else notebook default) and the cell's stored `sessionId`;
3. asks the server to spawn the engine in headless mode with cwd pinned to the workspace root;
4. normalizes the engine's NDJSON into contract events (`engines/dsh-headless.ts`);
5. folds events per animation frame into a header tree (`models/outputTree.ts`) and streams the derived markdown;
6. on `run-end` serializes the tree into a **finalized markdown cell** (D7) — persisted after the chat cell for
   grep/round-trip, and rendered inside the chat cell as that run's tab (UIUX.md §2.4: runs are never siblings of
   the cell in the document flow).

Cell = **persistent agent**: `sessionId` is written back on every `run-start`, so re-running resumes the same
conversation, like a Jupyter kernel accumulating state.

### F2 — Multi-run history with lazy load and replay **[shipped]**

A cell may run many times. The document records each terminal run as an explicit sidecar path
(`runs/<runId>.ndjson`) in the cell's `runs` list — the document is the **only** persistent index, so every file
on disk is reachable from the document.

- the run list renders from document summaries alone (outcome chip + `endedAt`) — **zero file requests**;
- selecting a run tab renders the **persisted finalized body** from the document (instant, editable, no file
  fetch); the NDJSON *replay* path (same pipeline as a live run, frame-coalesced, skip-to-end) is the fallback for
  history entries whose body is absent (legacy/imported documents);
- deletion is file-first (doc entry + file + the run's output cell — the tab body), never offered for the active
  run; a hand-edited output is demoted to a plain markdown cell instead of being destroyed.

### F3 — Model/engine selection per cell **[shipped, engine-level; gap for model-level]**

The cell header's right side carries the engine selector; the choice persists with the cell. Notebook-level
config supplies the default plus the `engines` list from the server registry. **Gap:** choosing a *model within*
an engine, per run, and recording it per run in the document.

### F4 — Interactive terminal cell **[shipped client-side]**

A full xterm bound to a real server PTY through the `PtyTransport` seam (`LocalEchoPty` in dev). Runs whatever
CLI the user's environment provides — the quality-check / regression surface of the lifecycle (PRD Stage 4).
The model stores **identity + title only**; scrollback never enters the document. **Gap:** app-side PTY binding to
the ttyx session channel, and terminal output being referencable by a later chat cell.

### F5 — Blocking interactions (question / permission) **[shipped client-side]**

Mid-run questions and tool-permission requests surface as **in-cell cards** inside the document flow (never
modals or toasts), with a floating amber attention badge when the blocked cell is scrolled off-screen. Resolutions
persist as **record rows** at the exact point they happened. **Gap:** the server-side answer path that forwards an
answer to a still-running engine.

### F6 — Artifacts per run **[gap]**

The lifecycle's Stage 3 output — code, documents, charts, PPT, video — attached to the run that produced it and
inspectable from that run. Design intent: artifacts live in the workspace (git-trackable); the document holds a
path reference per run; renderable types render inline, others open via the existing file surfaces.

### F7 — Run comparison **[gap]**

The lifecycle's decisive capability (PRD Stage 2): N runs of one cell, side by side, to choose a design. Today
runs are openable one at a time.

### F8 — Document persistence and reload survival **[shipped]**

`notebook.md` (frontmatter: engine/model/keyRef, cell order, session ids, per-cell run index; body: prompts +
finalized outputs) plus raw sidecars, through the workspace file API. Runs survive reload by byte-offset
reattach (`since_bytes` = persisted length ⇒ exactly-once catch-up); server restart degrades a cell to
`interrupted`, and a re-run resumes the conversation.

---

## 3. UI / UX design

### 3.1 Design language: "The Quiet Document Instrument"

The Jupyter-class canon at the Deepnote/Hex craft bar — a **document instrument, not a dashboard**.

| Aspect | Decision |
|---|---|
| Ground / surface | warm-paper tinted ground; white document cards; hairline 1px chrome |
| Column | 880px reading column, 8px between cells, prose 14px/1.65 |
| Accent | **one** accent (info blue) = primary action, keyboard focus, or active run — nothing else |
| State vocabulary | **closed**: blue = active, amber = waiting on user, green = done, red = failure/interrupted (dashed) |
| Type | mono for identifiers/code/data only — never prose, headings, or buttons; headings ≤ 1.25em |
| Elevation | flat at rest; two-step shadow vocabulary; depth only responds to drag/overlay/float |
| Chrome | per-cell affordances (drag grip, delete, edit, inserts) rest at `opacity: 0`, reveal on hover/focus-within |
| Themes | light + dark via ui-kit tokens through the `--xk-*` alias layer **on `.xk-notebook`**, never `:root` (root aliases would freeze light values) |
| Terminal | the one hard-coded dark card in both themes — a window onto a machine, not a document surface |
| Motion | opacity/transform only, <~200ms, gated behind `prefers-reduced-motion: no-preference` |

### 3.2 Anatomy

```
                                                    ◑ theme    ⚙ settings        ← header chrome only
┌ outline rail (232, sticky) ┐   ┌ cell card ─────────────────────────────────────┐
│ ● agent: research xyz      │   │ [running●]  ⟳ session-8f2a   ⤢ ⌄  [engine ▾]  │  ← header
│   ├ sub: crawler           │   │ ┌ prompt editor (sans prose) ────────────────┐ │
│   │   ▪ tool: web_fetch ✓  │   │ │ … type "@" → menu of ALL other cells       │ │
│   ├ sub: analyst           │   │ └────────────────────────────────────────────┘ │
│   ● agent: design v2  ●wait│   │ tok 12.4k · cache 8.1k · ctx 41%               │  ← stats (expanded)
│                            │   │ [@design-v2 ×] [@research ×]     Run ▸  Cancel │  ← footer chips
└────────────────────────────┘   └────────────────────────────────────────────────┘
      ↓ N runs → ONE output block, one tab per run (equal weight)
┌ output block ───────────────────────────────────────────────────────────────────┐
│ ⌄ run 1 ●done 2h sonnet │ run 2 ✕failed 1d dsh │ run 3 ●done 5m sonnet  ›       │
│ ─────────────────────────────────────────────────────────────────────────────── │
│ # research                          done · 2h ago · sonnet   (active tab)       │
└────────────────────────────────────────────────────────────────────────────────┘
│                            │   ⚠ permission: write_file  [allow once][always][deny]│ ← blocking card
│                            │                                                     │
└────────────────────────────┘   └────────────────────────────────────────────────┘
        hover between cells → ＋ Chat  ＋ Text  ＋ Terminal
```

Cell kinds: **chat** (agent), **markdown** (finalized + hand-editable), **terminal** (xterm). All cells support
drag reorder (dnd-kit gutter grip), delete, and in-place insert at any index.

### 3.3 States and status machine

```
idle ──Run──► running ──run-end ok──► done
                │  ▲
      ws drop ──►│  │── reattach (since_bytes)
                ▼  │
           reconnecting         (reconnect budget exhausted → failed)
                │
    server restart / orphan ──► interrupted  ──re-run──► running (same sessionId)
                │
            Cancel ──► cancelled
```

Pill semantics: `running` blue + pulsing · `waiting on user` amber + pulsing (in the outline: an amber dot) ·
`done` green · `failed` red · `interrupted` red with a dashed edge (provisional) · `idle`/`cancelled` neutral.

### 3.4 Interaction rules (the invariants a reviewer should enforce)

1. **Blocking is inline.** Permissions/questions never become modals, toasts, or overlays; they render in the cell
   flow and persist as record rows — the document shows the decision where it happened.
2. **Attention is never red.** Waiting wears amber; red is reserved for real failure and destructive actions.
3. **Chrome is quiet.** A hundred-cell notebook must not become a wall of buttons: repeat-per-cell affordances hide
   at rest.
4. **Structure arrives with the stream.** Subagent events create nested `## sub: <name>` sections as they happen —
   output is never rescued from scrollback and re-structured afterwards.
5. **Editing is decoupled from re-running.** A finalized run's tab holds plain editable text; a re-run adds a new
   tab and never overwrites, merges into, or restyles an earlier tab or a hand edit.
6. **Dashed = provisional.** Interrupted runs, unresolved refs, inert HTML, and the empty drop zone.
7. **Terminal scrollback never persists.** The terminal card keeps its own palette and its own lifetime.

### 3.5 Run tabs: browse, replay, compare

A chat cell has **one output block** regardless of run count; runs are **tabs inside it** (§2.4 of `UIUX.md`).
Each tab is self-describing (ordinal · outcome pill · relative time · model) and renders from the document index
with no file fetch; selecting a tab for the first time lazy-loads and replays its sidecar through the identical
markdown seam as a live run, inside that tab. Delete is confirm-armed, active-run-excluded, and never touches
sibling tabs. Tabs are equal weight — no run is promoted — because comparing candidate designs across models is the
lifecycle's decisive capability (`PRD.md` Stage 2), and a stable tab strip turns that comparison into flipping
tabs without growing the document.

Why tabs rather than stacked output cards: stacking makes document length a function of how many times you
experimented, which punishes exactly the behaviour the product wants (try three models, keep all three).

**Gap:** an N-up comparison view (F7), and cross-run diffing — tabs make both the natural next step.

---

## 4. Data flow

### 4.1 Live run: prompt → spawn → events → document

```
 user ──Run──► AgentCell
                  │ controller.runCell(cellId)
                  ▼
      NotebookController
        ├ composePrompt(context, refs, cell.prompt)   [models/outputTree]
        ├ effective engine (cell.engine ?? config.engine)
        ├ sessionId (cell.sessionId, resume)
        └ channel.startRun({engine, cwd, prompt, sessionId})
                  │
                  ▼
      runtime/AgentChannel ──WS /ws/agent──►  Rust: POST run + attach (since_bytes = persistedLength)
                  │                                   │
                  │                                   ├ registry(config.json) → argv + secret env
                  │                                   ├ spawn: dsh headless --json   (pipe, no PTY)
                  │                                   └ append stdout bytes → runs/<runId>.ndjson
                  │                                              (server is JSON-oblivious)
                  │  ◄──── raw byte frames (replay log[since..] then live)
                  ▼
      engines/dsh-headless.normalize()  ── NDJSON → contract events ──┐
                  │                                                   │
                  │                              run-start(sessionId) ┤
                  │                              message-chunk        │
                  │                              tool-call(-update)   │
                  │                              subagent-start/end   │
                  │                              question / permission│
                  │                              final / run-end      │
                  ▼                                                   ▼
      NotebookModel.applyEvents  ── per-frame fold ──►  ONE snapshot (version bump)
        ├ blocks + header tree (deriveHeaderTree)          │
        ├ draft markdown (streaming view)                   │
        ├ status transitions + sessionId write-back         │
        └ on run-end: serializeRunMarkdown → new markdown cell
                  │
                  ▼
      NotebookPersistence (flushPolicy, debounced)
        ├ notebook.md   (frontmatter + body) ── workspace file API
        └ runs/*.ndjson (raw bytes, sidecar) ── workspace file API
```

### 4.2 Reconnect and exactly-once catch-up

```
 live ── ws drop ──► reconnecting
                        │ attach {runId, since_bytes = length(persisted sidecar)}
                        ▼
                  server replays log[since_bytes ..]  → then live frames → then exit report
                        │
   invariant: the resume point is the PERSISTED byte length, never "bytes I remember"
   ⇒ debounced writes are safe (the unpersisted tail is simply re-sent)
   ⇒ no duplicates, no gaps, no dedup logic, no event ids
```

Raw-byte discipline: the sidecar stores bytes exactly as received; `\r` stripping and `JSON.parse` happen only in
the adapter layer — otherwise client byte counts and server offsets diverge and the protocol breaks.

Server restart = the run really dies (child process gone). The engine's own session store survives, so
`runRecovery` marks the cell `interrupted` and a re-run resumes with the same `sessionId`.

### 4.3 Replay a stored run (fallback when the document holds no finalized body)

```
 open run ──► runFileLoader (GET sidecar) ──► runReplay: chunk apply per frame
                                              └─► same normalize → same outputTree → same MarkdownCell
                                                  (+ skip-to-end → jump to final serialization)
 delete run ──► controller.deleteRun ──► remove doc entry → DELETE file
                                        (output cell removed with the run; a hand-edited
                                         output is demoted instead; active run rejected)
```

### 4.4 Document round-trip

```
 NotebookModel ──encodeNotebookDoc──► notebook.md           ──fileStorage──► workspace (git)
      ▲                                  │ frontmatter: schemaVersion, config{engine,model,keyRef},
      │                                  │              cells[{id,kind,prompt,engine?,sessionId?,refs,runs[]}]
      └──decodeNotebookDoc/notebookDocMapping─────────────┘   body: prompts + finalized markdown
 Key rule: frontmatter carries a key *reference* only. Decode is forward/backward compatible
 (unknown cells/fields preserved or ignored, never fatal).
```

---

## 5. Use cases

### 5.1 Use-case diagram

```
                        ┌───────────────────────────── ttyx agent notebook ─────────────────────────────┐
                        │                                                                            │
  ┌────────┐            │   (UC1) Draft a plan: run a chat cell against a research prompt            │
  │        │────────────┼──►(UC2) Reference another cell's output into this run                    │
  │        │            │   (UC3) Pick the engine/model for a cell                                   │
  │  User  │            │   (UC4) Re-run a cell to compare models / iterate                           │
  │  (dev) │            │   (UC5) Browse / replay / delete a cell's past runs                         │
  │        │            │   (UC6) Answer a question or approve a tool permission                      │
  └───┬────┘            │   (UC7) Run an interactive CLI in a terminal cell (QC, regression)         │
      │                 │   (UC8) Edit a finalized output by hand                                     │
      │                 │   (UC9) Navigate the document by outline / search                            │
      │                 │   (UC10) Reload the browser mid-run, keep the run                           │
      │                 │   (UC11) Inspect the artifacts a run produced            [gap: F6]          │
      │                 │   (UC12) Compare N candidate runs side by side            [gap: F7]          │
      │                 └──────────────┬──────────────────────────────┬──────────────────────────────┘
      │                                │                              │
      │                     ┌──────────▼──────────┐        ┌──────────▼───────────┐
      │                     │ Agent engine (CLI)  │        │ ttyx server          │
      │                     │ dsh headless / next │        │ registry · spawn ·   │
      │                     │ owns intelligence   │        │ log · PTY · files    │
      │                     └─────────────────────┘        └──────────────────────┘
```

### 5.2 Main scenario — research → revise → produce (happy path)

| # | Actor | Step |
|---|---|---|
| 1 | User | Writes a context block (project brief, constraints) once, at notebook level |
| 2 | User | Adds a chat cell: "research X, propose a plan and design"; picks an engine; presses Run |
| 3 | System | Composes the prompt, spawns headless, streams markdown — headings and subagent sections appear as work proceeds |
| 4 | Engine | Requests a tool permission → blocking card appears in the cell; badge if scrolled away |
| 5 | User | Allows once; the resolution persists as a record row at that point |
| 6 | System | On `run-end`, materializes the finalized markdown cell; the outline gains entries; `sessionId` is written back |
| 7 | User | Re-runs the same cell with a second engine/model → a second run and second output section, both kept |
| 8 | User | Opens both runs in history, compares, edits the chosen design by hand in the markdown cell |
| 9 | User | Adds a chat cell @-referencing the edited design: "produce the code and slides for this" |
| 10 | System | The reference injects the finalized text into the new run's prompt; output and artifacts land in the document |

### 5.3 Secondary scenarios

- **Regression in the terminal (PRD Stage 4).** User opens a terminal cell beside the document, runs the project's
  CLI test agent, watches it live, and cites the result in a following chat cell. *(Citing terminal output is
  today done by hand — F4 gap.)*
- **Reload mid-run.** Browser reload with a run in flight → cell shows `reconnecting`, replays the missed byte
  tail, continues streaming with no gap or duplication.
- **Server restart.** Run dies → cell `interrupted` (dashed) → user re-runs; the engine session resumes the
  conversation from `sessionId`.
- **Audit / cleanup.** User expands a cell's run list, opens a run from last week, replays it, and deletes the
  failures; finalized markdown stays intact.

### 5.4 Error and edge paths

| Situation | Behaviour |
|---|---|
| Engine exits non-zero / error event | cell `failed`, red pill, stderr detail surfaced in a tool/error block |
| Engine not in registry | run rejected server-side; cell shows the error, no spawn |
| Missing credential | server injects nothing; engine's own error is surfaced verbatim (never a key in the client) |
| Reconnect budget exhausted | `failed`, with the last known state preserved |
| Sidecar missing on disk | run entry shows "unavailable"; document keeps the summary, replay disabled |
| Delete the active run | refused structurally (no affordance; controller rejects defensively) |
| Hand edit then re-run | new output section appended; the edit is never overwritten |

---

## 6. Decisions on record (abridged)

| # | Decision | Rationale |
|---|---|---|
| D1 | Drive engines' headless modes, normalize to one contract | Reuses mature agents; solves all pains at the source; the contract+adapters are the durable asset |
| D2 | DSH headless first, vocabulary ACP-aligned | Verified protocol; ACP profile is near-passthrough later |
| D3 | Thin byte-pipe channel, not PTY piggyback | Keeps NDJSON a byte stream; avoids re-scraping terminal soup and merged stderr; works browser-first |
| D4 | Templates+secrets server-side, protocols client-side | RCE surface shrinks to an allowlist; keys never reach client/files/git; Rust stays JSON-oblivious |
| D5 | Append-only log + `since_bytes`; resume point = persisted length | Exactly-once catch-up with no ids and no dedup |
| D6 | Cell = persistent agent (`sessionId` per cell) | Notebook semantics without an in-house memory model |
| D7 | Markdown-primary dual representation | Greppable/git-friendly document; run state stays in the model, not in static text |
| D8 | Zustand vanilla store + one snapshot per frame | Streaming text can't thrash React; single version bump per frame |

Full records: `openspec/changes/add-agent-notebook-mvp/design.md`,
`.../add-notebook-run-history/design.md`, `.../add-notebook-interaction-cells/proposal.md`.

---

## 7. What this design does not cover yet

Mapped to PRD §6 gaps — each needs its own OpenSpec change:

1. **Model selection within an engine**, recorded per run (F3).
2. **Artifacts** — contract event/record, per-run reference list, run-level inspection UI (F6).
3. **Run comparison view** (F7).
4. **Terminal output → downstream references** (F4, PRD Stage 4).
5. **App-side PTY binding** and the **server answer path** for interaction cards (F4, F5).

---

## 8. Implementation note (2026-10-27 UIUX.md round)

The run-tab model is implemented as a **render-time grouping** of the existing persistence: every terminal run
still owns one finalized markdown cell in the document body (D7 preserved), and the views hide those cells from the
flow and render them as that run's tab inside the chat cell's single output block. `models/runTabs.ts` projects tab
meta from the document index (ordinal, outcome, time, engine/model captured at run start); `models/NotebookUIState.ts`
holds view-local tab selection and block collapse (never encoded). See `UIUX.md` §11 for the recorded rule
adjustments.
