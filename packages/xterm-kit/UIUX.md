# UI/UX — ttyx Agent Notebook

Interface specification for `packages/xterm-kit`. Sources: `DESIGN.md` §3 (summary), `PRD.md` (requirements),
`src/style/views.css` + `src/views/*.tsx` (ground truth), and the design-system record
*"The Quiet Document Instrument"* (2026-10-24 canon decision).

Normative words: **MUST / SHOULD / MAY**. Each rule states its reason so a reviewer can tell a bug from a taste
difference. Implementation is the arbiter where this document and the code disagree — and a disagreement is a
change to be recorded, not a drift to be tolerated.

---

## 1. Visual concept

**The Jupyter-class notebook, executed at Deepnote/Hex craft.** A document instrument, not a dashboard: the
surface exists to make agent work readable, comparable, and durable — so the interface recedes and the content
leads.

Five commitments that decide every ambiguous case:

| # | Commitment | Consequence |
|---|---|---|
| 1 | **Content over chrome** | Repeat-per-cell controls rest invisible; notebook config lives in Settings, never in a bar; the document at rest is cards and prose |
| 2 | **One accent, one meaning** | Blue = primary action, keyboard focus, or active run. Nothing else is blue |
| 3 | **A closed state vocabulary** | Four state families, each with exactly one meaning — no new hue without a new meaning |
| 4 | **Structure is the interface** | Headings, outline, and run list *are* the navigation; no separate dashboard exists |
| 5 | **One deliberate exception** | The terminal cell is dark in both themes — a window onto a machine, not a document surface |

---

## 2. Layout

### 2.1 Regions

```
┌ .xk-notebook (min-h-full, --xk-doc ground, px-5 pb-6) ─────────────────────────────────┐
│                                                          ◑ theme   ⚙ settings        │  ← AppHeader (chrome only)
│                                                                                        │
│  ┌ .xk-notebook-body  max-w-1180  flex gap-5 ────────────────────────────────────────┐ │
│  │  ┌ .xk-notebook-main  max-w-880  flex-col gap-2 ────────┐  ┌ outline (232) ────┐  │ │
│  │  │  toolbar (＋ chat ✎ text ⌨ terminal)                  │  │ Outline           │  │ │
│  │  │                                                       │  │ ● agent: …        │  │ │
│  │  │  [insert zone]                                        │  │   ├ sub: …        │  │ │
│  │  │  ┌ cell card ────────────────────────────────────────┐ │  │   │ ▪ tool ✓     │  │ │
│  │  │  └───────────────────────────────────────────────────┘ │  │ ● agent: …    ●   │  │ │
│  │  │  [insert zone]                                        │  │ (sticky)          │  │ │
│  │  │  …                                                    │  └───────────────────┘  │ │
│  │  └───────────────────────────────────────────────────────┘                        │ │
│  └───────────────────────────────────────────────────────────────────────────────────┘ │
│                                                        [attention badge ◐ 2] (fixed)    │
└────────────────────────────────────────────────────────────────────────────────────────┘
```

**There is no config bar.** Notebook settings (engine, model, key reference, workspace, context block) live
exclusively in the **Settings dialog** (§5.9); the document surface carries no configuration chrome at all. The
only persistent notebook-level controls are the two inline header buttons (theme, settings) — chrome, not content.

Measurements (as implemented):

| Property | Value | Note |
|---|---|---|
| Notebook padding | `px-5 pb-6` | 20px / 24px |
| Body max width | **1180px**, centered | document + rail together |
| Document column | **880px**, centered, `flex-col gap-2` | 8px between cells |
| Outline rail | **232px**, sticky | collapses below **960px** (`position: static`, full width) |
| Card radius | `--xk-radius` = **9px** | terminal cell matches exactly |
| Cell focus ring | `--xk-accent-border` + `0 0 0 3px var(--xk-accent-bg)` | via `:focus-within` |
| Cell hover | border → `--xk-border-strong` | the whole hover state |
| Scroll margin | **12px** on every outline target | headings, cells, tool calls |
| Header chrome | inline `ghost/icon` buttons, `px-5 pt-2` | theme + settings, top-right |

**Reading measure MUST stay ~880px.** A wider column makes 14px prose unreadable and turns the notebook into a
dashboard — the one thing it is not.

### 2.2 Responsive behaviour

- ≥ 960px: two regions (document + sticky outline rail).
- < 960px: single column; the outline becomes a static block **above or below** the document, never an overlay.
- The document column keeps its 880px measure above 960px; below 960px it goes full width (`max-width: none`)
  with 12px side padding, and the outline becomes a static full-width block (`max-height: 320px`, scrollable).
- Cell header controls wrap by priority: status pill → model id → engine selector. The prompt editor never shrinks
  below ~8 rows.

### 2.3 Cell anatomy (chat cell)

```
┌ chat cell: prompt + controls ─────────────────────────────────────────────────
│ [running ●]  session-8f2a              qwen3.8-max  [engine ▾]                │
│ ┌ prompt (markdown at rest; input box while focused) ───────────────────────┐ │
│ │ Research X and propose a plan…                                            │ │
│ │ ▸ @ design-v2 · research · notes · …                                      │ │
│ └───────────────────────────────────────────────────────────────────────────┘ │
│  tok 12.4k · cache 8.1k · ctx 41%                                             │
│  ⓘ 2 refs  [@design-v2 ×] [@research ×]         Run ▸    Cancel               │
└───────────────────────────────────────────────────────────────────────────────┘
┌ output block — ONE block per cell, one tab per run ───────────────────────────
│ ── run 1 ●done 2h ago sonnet ─┬─ run 2 failed 1d ago dsh ─┬─ …  +  ─────── ⤢ ─
│ # research                              done · 2h ago · sonnet                │
│ ## sub: crawler                                                               │
│ ▸ tool: web_fetch                                            [completed]      │
│ ⚠ permission: write_file                → record row: allow-once              │
└───────────────────────────────────────────────────────────────────────────────┘
```

A chat cell is **two stacked cards**: the prompt cell on top, the output block below. The prompt cell never grows
with run count; the output block shows one tab per run (§2.4).

- **Left gutter** (outside the cards, revealed on hover/focus): drag grip + delete. Never a visible column.
- **Focus-toggled prompt**: at rest the prompt is a **rendered markdown block**; activating it (click, or Enter/Space
  on the focused preview) swaps in the **input box** with the caret at the end, and blur or `Esc` swaps back. An
  empty prompt always shows the input box — there is nothing to render, and the field is the invitation. Activation
  only: focus alone never flips the mode, so tabbing past a cell is safe.
- **No min/max chrome on the prompt card.** The header reads status + session id left, and the effective **model
  id** + per-cell engine selector right. (The widen action lives on the output block, §2.4.)
- **Insert zones** between every pair of cells: a hairline with ＋ Chat / ＋ Text / ＋ Terminal pills, revealed on
  hover/focus, inserting at exactly that index.
- **New cells land focused**: any insert (toolbar, zone, or empty state) scrolls the fresh cell into view
  (`nearest` — a cell inserted at a visible zone never jumps the document; reduced motion ⇒ instant, §7.7) and
  focuses its primary input: the prompt field for chat, the **source editor** for text (a just-inserted text cell
  mounts already in edit mode), the terminal for a shell. Only user-facing inserts do this — hydration, run
  outputs, and background model inserts never steal focus or scroll.

### 2.4 Multi-run output block (tabbed)

A chat cell has **exactly one output block**, however many times it has run. Runs are organised as **tabs inside
that block** — one tab per run, one active tab at a time. Runs are siblings of each other; they are never siblings
of the cell in the document flow.

```
┌ output block (its own card, directly under the prompt cell) ──────────────────
│  ⌄  run 1 ●done 2h ago sonnet │ run 2 ✕failed 1d ago dsh │ run 3 ●done 5m ago · sonnet  ›
│ ─────────────────────────────────────────────────────────────────────────────
│  # research                              done · 2h ago · sonnet
│  ## sub: crawler
│  ▸ tool: web_fetch                                            [completed]
│  ⚠ permission: write_file                → record row: allow-once
└───────────────────────────────────────────────────────────────────────────────
```

**One block, many tabs.** The block is a single card in the document — same border, radius, and vertical spacing as
any other cell. Adding a run adds a **tab**, never a new card. Reason: N runs of one cell are N *views of one
output*, not N documents; a column of stacked cards grows the document without bound and reads as N dashboards.

**Tab anatomy.** Every tab is self-describing, readable without opening it:

| Part | Content | Type |
|---|---|---|
| ordinal | `run <n>` — per-cell counter, oldest = 1 | micro |
| outcome | status pill: green `done` · red `failed` · red dashed `interrupted` · neutral `cancelled` · blue pulsing `running` | micro pill |
| time | relative (`2h ago`) | micro, muted |
| model | the engine/model that produced it (`sonnet`, `dsh`) | mono micro |

All four parts are always present so the strip is scannable as a comparison row; the active tab carries the accent
underline plus a `--xk-border-strong` bottom edge.

**Order and selection.**

- Tabs are ordered **chronologically, oldest → newest**. The order is stable: deleting a run removes its tab and
  leaves the others in place.
- The **newest run's tab is selected by default** when a run finalizes. While a run streams, its tab is selected —
  and if the user has explicitly selected an older tab, streaming does **not** steal selection; the live tab instead
  pulses and shows a dot (off-screen blocked runs are covered by the attention badge, §5.4).
- Pressing **Run** always appends a new tab and selects it. A re-run never overwrites, merges into, or restyles an
  existing tab.
- If the strip overflows, it scrolls horizontally (`scrollbar-width: thin`) with `‹`/`›` scroll affordances; the
  active tab is always scrolled into view. The strip **never wraps** to a second row — wrapping would change the
  cell's height every time a run is added.

**Equal weight.** No tab is privileged. The newest is not wider, brighter, bolded, or crowned; only state colors and
the active underline differ. Comparing candidate designs across models (`PRD.md` Stage 2) is a tab-flipping action,
so all tabs sit at the same weight and the same fixed height.

**Lazy load per tab.** A tab's meta (`run n`, outcome, time, model) renders from the document index alone — no file
fetch. Selecting a tab for the first time lazy-loads and replays its sidecar **inside the block**, progressively,
with skip-to-end; loaded tabs are cached for the session. Switching tabs after first load is instant.

**Collapse.** The block collapses to just the tab strip (`⌄` on the block's left edge), so a cell with eight runs
costs one row in the document. Collapse state is view-local and never persisted.

**Max.** The head's right-edge `⤢` action widens the whole cell group (this block and its prompt card) from the 880
measure to the body width — a wider document column, never a viewport overlay, so the outline rail stays visible.
`Esc` or the toggle restores the measure. Max state is view-local and never persisted.

**Live streaming.** The active run streams inside its own tab with the caret and any pending interaction cards
(§5.3). Interaction cards are **inside the tab**, never in the strip. On finalize the tab stops pulsing and gains
its outcome pill; position and rank are unchanged.

**Deleting a run.** Confirm-armed inline on the tab (revealed on hover/focus), **absent for the active run**. Delete
removes the tab, the document entry, and the sidecar file — and never touches sibling tabs. The tab strip is
therefore the complete, in-place run history: there is no separate history drawer (§5.7).

**Tabs over a stack — why.** Stacking makes the document's length a function of how many times you experimented,
which punishes exactly the behaviour the product wants (try three models, keep all three). Tabs keep the document's
length a function of how many *thoughts* it contains, while every run's full record stays one click away — and the
strip gives the whole run set a single scannable summary line (outcomes, times, models) that a stack of collapsed
cards cannot provide.

---

## 3. Color

**All color values come from `packages/ui-kit/src/styles/tokens.generated.css`** (generated from
`openchamber-{light,dark}.json`, `@layer base`). The notebook never invents a hue, never hard-codes a hex, and never
reads a raw token in a view: views read `--xk-*`, and every `--xk-*` is an alias of exactly one ui-kit token, with the
light value as fallback for token-less hosts.

```
tokens.generated.css ──► ui-kit semantic token ──► --xk-* alias (declared on .xk-notebook) ──► view class
   (single source)          (:root / .dark)              (src/style/views.css)                (src/views/*)
```

Two mechanics that are not optional:

- **Aliases are declared on `.xk-notebook`, never on `:root`.** Custom properties substitute `var()` where they are
  declared and inherit the substituted result, so a `:root` alias would freeze the light values and dark mode would
  silently break. On `.xk-notebook`, `var(--foreground)` & co. resolve against that element's own inheritance, so a
  `.dark` ancestor flips the entire surface.
- **The terminal is the one exception** (§5.8): it hard-codes its own palette because a terminal is dark in both
  themes. It is not a document surface and does not ride these tokens.

### 3.1 The one-accent rule

Blue — `--status-info` (`#2c6ebd` light / `#479fe6` dark) — MAY appear only as a **primary action**, a **keyboard
focus ring**, or an **actively running** state. If an element wants blue and is none of those three, it does not get
blue. Reason: when blue is scarce, "the thing that is happening" is findable by scanning.

Note the palette's `--primary` is warm **rust** (`#b35017` light / `#da7c47` dark), not blue: the theme's primary
action color and the notebook's active-state accent are deliberately different tokens. Which one a control uses is
decided by its role — an app-level primary *button* may take `--primary`; a notebook state indication always takes
`--status-info`.

### 3.2 The closed state vocabulary

Each state family is one ui-kit token group (`-`, `-text`, `-background`, `-border`). Both theme values are listed so
a reviewer can check contrast without opening the theme files.

| Meaning | ui-kit group | Light `<token>` / `-text` | Dark `<token>` / `-text` | `--xk-*` aliases | Usage |
|---|---|---|---|---|---|
| Active / running | `--status-info` | `#2c6ebd` / `#2a68b4` | `#479fe6` / `#479fe6` | `--xk-accent`, `--xk-accent-text`, `--xk-accent-bg`, `--xk-accent-border` | running pill (pulsing), streaming caret, focus |
| Waiting on the user | `--status-warning` | `#886914` / `#826413` | `#c67f13` / `#c67f13` | `--xk-warn`, `--xk-warn-text`, `--xk-warn-bg`, `--xk-warn-border` | waiting pill (pulsing), permission card, outline dot, attention badge |
| Done | `--status-success` | `#517734` / `#4e7232` | `#76ad4f` / `#76ad4f` | `--xk-ok-text`, `--xk-ok-bg`, `--xk-ok-border` | completed pill, completed tool status |
| Failure | `--status-error` | `#b7493f` / `#ae463c` | `#da5b4a` / `#db5f4e` | `--xk-err-text`, `--xk-err-bg`, `--xk-err-border` | failed, interrupted, `Deny` / destructive affordances **only** |
| Neutral | `--foreground` / `--muted-foreground` | `#44443d` / `#696960` | `#dbd7cc` / `#949187` | `--xk-text`, `--xk-text-muted` | idle, cancelled, metadata, chrome |

Tint rule: `-background` is the family hue at ~**12.5% alpha** (the generated `…20` suffix) and `-border` at
~**31%** (`…50`). The `--xk-*` state aliases do **not** add tints of their own — `--xk-accent-bg`,
`--xk-warn-bg`, `--xk-ok-bg`, `--xk-err-bg` are straight aliases of the corresponding `-background` token. The only
locally computed color in the notebook is the `::selection` wash (`color-mix(--status-info 22%)`) plus the two
foreground-derived mixes in §3.3, and each derives from a token so it follows the theme.

Non-negotiable:

- **Attention is never red.** Waiting on a human is `--status-warning` (amber). Reason: red trains avoidance; a
  blocked run needs approach.
- **Failure never wears amber.** `interrupted` is `--status-error`/`--xk-err-*` with a **dashed** edge — provisional,
  not waiting.
- A new state MUST take one of these four families or none. There is no fifth hue. The palette also exposes
  `--destructive` separately (`#b7493f` light / `#da5b4a` dark): it is for destructive **actions**, not for reporting
  a failed run, which is `--status-error`.

### 3.3 Surfaces

| Element | ui-kit token | Light | Dark |
|---|---|---|---|
| Ground | `--background` → `--xk-doc` | `#fdfcfa` | `#120f0e` |
| Card | `--card` → `--xk-card` (light overrides to `#ffffff`) | `#ffffff` | `#1b1918` |
| Elevated / popover | `--popover` | `#f3f2f0` | `#1b1918` |
| Muted surface | `--muted` / `--secondary` | `#f7f6f4` | `#0e0c0b` |
| Border / input | `--border` → `--xk-border` | `#e5e1debf` (~75%) | `#242323bf` (~75%) |
| Border strong | `--interactive-border-hover` | `#cbc7c2` | `#504e4c` |
| Hover wash | `--interactive-hover` → `--xk-hover` | `#0000000a` | `#ffffff0f` |
| Active wash | `--interactive-active` → `--xk-active` | `#00000014` | `#ffffff1a` |
| Selection | `--interactive-selection` | `#a9998f2b` | `#c8c6c52b` |
| Focus ring | `--interactive-focus-ring` | `#b3501755` | `#da7c4755` |
| Cursor | `--interactive-cursor` | `#393a34` | `#dbd7cc` |
| Overlay scrim | `--surface-overlay` | `#39393420` | `#00000099` |

Two derived values are computed, not tokenized — they must be derived from a token so they follow the theme:

- `--xk-border-strong` = `color-mix(--foreground 24%)` — the cell's hover edge.
- `--xk-tile` / `--xk-tile-subtle` = `color-mix(--foreground 4% / 2.5%)` — chrome blocks, stats, quote blocks.

### 3.4 Elevation and radius

| Depth | Value | When |
|---|---|---|
| Cell (flat) | `0 1px 2px rgb(15 23 42 / .05)` — `--xk-shadow-cell` | card at rest |
| Raised | `0 2px 10px -2px rgb(15 23 42 / .14), 0 1px 2px rgb(15 23 42 / .06)` — `--xk-shadow-raised` | drag, overlay, floating badge |

**Flat by default.** Shadow is a *response* to state, never decoration; no zero-offset halos; two shadows exist and a
third is a design change. Radius rides the ui-kit scale: `--radius-sm` 4px, `--radius-md` 7px, `--radius-lg` **9px**
(the card radius), `--radius-full` 9999px (pills).

**Dashed borders mean provisional**: interrupted runs, unresolved refs (incl. no-output `@` rows), inert HTML/raw
fallback, the empty drop zone, the empty-notebook state.

### 3.5 Terminal palette (the documented exception)

`src/style/xterm.css` hard-codes its own values because a terminal must be dark in both themes:

| Element | Value |
|---|---|
| Ground | `#15181d` |
| Border | `rgba(0,0,0,.4)` |
| Shadow | `0 1px 2px rgba(15,17,21,.18), 0 10px 28px -12px rgba(15,17,21,.35)` |
| Focus edge | `rgba(125,162,255,.5)` |
| Header hairline | `rgba(255,255,255,.06)` |

This block is the **only** place in the notebook allowed to contain literal colors. A review that finds a literal
hex anywhere else is a defect.

## 4. Typography

Type sizes and families come from the same token layer as color — `packages/ui-kit/src/styles/tokens.css`
(`--text-*`, `--font-*`, `--transition-*`) — aliased into `--xk-*` exactly like the colors, so a view never sets a
one-off size.

| Role | ui-kit token | Value | `--xk-*` alias | Applies to |
|---|---|---|---|---|
| Prose | `--text-markdown` | 0.875rem (14px), line-height 1.65 | `--xk-text-markdown` | agent output, prompts, notes |
| Meta | `--text-meta` | 0.78125rem (12.5px) | `--xk-text-meta` | stats, timestamps, secondary labels |
| Micro label | `--text-micro` | 0.75rem (12px) | `--xk-text-micro` | pills, field labels, chips, tab meta |
| Code | `--text-code` | 0.75rem (12px) | `--xk-text-code` | code, identifiers, tool names, session ids |
| Mono family | `--font-mono` | `ui-monospace, "SFMono-Regular", "Menlo", "Cascadia Mono", "Segoe UI Mono", monospace` | `--xk-font-mono` | every mono role |
| Motion | `--transition-fast` / `-normal` / `-slow` | 150 / 250 / 350ms ease | `--xk-transition` (fast) | hover, reveal, state change |

Headings inside agent output are **not** tokenized — they are relative to the prose size, capped at 1.25em (§4 rule 2).

Rules:

1. **Mono is for machines.** Identifiers, code, tool names, session ids, and numeric data (with `tabular-nums`)
   set in mono. Prose, headings, and buttons never do — a human wrote it as a sentence, it sets in sans.
2. **Modest headings.** Agent output headings never exceed 1.25em, and notebook chrome stays smaller than the
   content it annotates. `h1` 1.25em/700 · `h2` 1.12em/650 · `h3` 1.02em/600 · `h4–h6` 1em/600.
3. **Subagent indent.** `h2[id^="sub-"]` gets `padding-left: 12px` — hierarchy is carried by indent, not by size.
4. **Streaming caret** is a thin element at the tail of the draft text; it disappears the moment the run ends.

---

## 5. Components

### 5.1 Status pill (`status-badge`)

| Status | Look | Copy |
|---|---|---|
| `idle` | neutral chip | `idle` |
| `running` | blue tint, pulsing dot | `running` |
| `reconnecting` | blue tint, subtle | `reconnecting` |
| `cancelled` | neutral, muted | `cancelled` |
| `interrupted` | red tint, **dashed** border | `interrupted` |
| `failed` | red tint, solid | `failed` |
| `done` | green tint | `done` |

The pill is the primary state readout: a user MUST be able to answer "what is happening in this notebook?" by
scanning pills alone.

### 5.2 Engine selector (per cell)

A quiet chip with a chevron in the **cell header**, right-aligned, `max-width: 220px`; it opens a menu listing the
server registry. It reflects the cell's override, or the notebook default from Settings when unset. Changing it
never disturbs an existing run — it applies to the next Run. The cell header is the *only* place a per-cell engine
appears; the notebook default lives in Settings (§5.9) and the document surface shows no other configuration.
*(Model-level selection within an engine: gap, `PRD.md` §6.)*

### 5.3 Interaction cards (blocking)

- **Permission** (`--xk-warn*`): the one warm object on the page while pending. Title = tool name in mono; body =
  the request; actions `Allow once` / `Always allow` / `Deny` (Deny in red text only).
- **Question** (accent blue): the agent's question, suggested answers as pill chips, plus a free-text row.
- Both render **inline in the cell flow**, in document order, at the point they arose. They are never modals,
  toasts, or overlays — reason: a blocking decision is part of the record, and a record cannot be a popup.
- Once resolved they collapse into a **record row** (`[permission: write_file] allow-once`) that persists in the
  finalized markdown, so the decision is readable forever where it happened.
- While pending, the cell pulse is amber and the outline entry shows a pulsing amber dot.

### 5.4 Attention badge

Fixed bottom-right amber pill, present **only** while a blocked cell is scrolled out of view. Clicking
smooth-scrolls the first waiting cell to center (scroll-margin 12px keeps its header visible). It is the single
floating element in the product; it must never become a notification centre.

### 5.5 Tool call block

A collapsible **status-colored card** (the pi-web message-view pattern: the card carries its state in its chrome):
border + faint wash by status (pending amber / running blue / completed green / error red). The header row reads
left → right: the **colored mono tool name**, a one-line input/result glimpse (ellipsized), the status pill (the
word still ships with the color, §5.1), and the disclosure chevron at the right edge. Input and result sit below
hairlines inside the expanded body; the result clips at ~280px with expand. Tool blocks are *evidence*, not
content — they collapse by default so the prose stays readable.

**Thinking block** (same family): a compact mono card on a `--primary-base` border with a lightbulb mark at the
top-left. Collapsed, the trigger shows a one-line preview of the reasoning; expanded, the preview hides and the
full muted text renders below. The chevron sits at the right edge.

### 5.6 Outline rail

Sticky, 232px, id-targeted navigation into the document:

- agent entries semibold, subagent entries muted and indented, tool entries mono with status pills;
- **one entry per run tab**, labelled by that tab's meta (ordinal + outcome), nested under the cell's entry — so the
  rail is a map of the runs that exist; clicking an entry scrolls to the block, selects that tab, and expands it;
- the active run's entries appear as they stream — clicking jumps to the section;
- a pulsing amber dot marks any run waiting on the user;
- it is a **map of the finished document**, not a file tree: finalized outputs, not chat cells. Runs of one cell
  nest under that cell's entry (matching the tab strip's order), never flattened into the document at top level.

### 5.7 Run tabs: open, replay, delete

The tab strip of §2.4 **is** the run history — there is no separate history drawer, list, or popover to keep in sync
with the document. Per tab:

- **Meta** (always visible in the tab): ordinal, outcome pill, relative time, model — rendered from the document
  index alone, with no file fetch. This is what makes a cell's runs comparable at a glance.
- **Select** (first time a tab is opened): lazy-loads the run's NDJSON and replays it through the same pipeline as a
  live run, progressively, inside the block. Loaded runs are cached for the session. Replay offers **skip to end**.
- **Delete**: confirm-armed inline on the tab, revealed on hover/focus, and **absent for the active run**. Deleting
  removes the tab, the document entry, and the sidecar file — and never touches sibling tabs. If the deleted tab was
  selected, selection falls to its chronological neighbour, not to "nothing".
- **Unavailable**: a tab whose sidecar vanished still renders its meta, in a dashed "unavailable" state, and selecting
  it shows an inline explanation instead of a replay. A run never silently disappears — the document and the disk
  must not disagree invisibly.

Copy is factual (`done` / `failed` / `cancelled`), never editorial. Ordering is chronological and stable; finding a
two-hour-old run shows the layout it had when it finished.

### 5.8 Terminal cell

The one dark card in both themes, with the documented hard-coded palette of §3.5 (`#15181d` ground, 9px radius,
grounded shadow). Header = liveness dot (green live / grey exited) + mono OSC-driven title + ghost `Restart`;
body = xterm at 320px. Focus takes the terminal's own blue edge (§3.5), not a document token. Scrollback never enters
the document.

### 5.9 Settings dialog

**All notebook-level configuration lives here — and only here.** The document surface has no config bar, no
inline engine dropdown, and no settings row; the sole entry point is the ⚙ button in the header (§5.9.1).

Fields, grouped behind **three tabs** (only the active tab's panel renders; the draft is shared, so switching tabs
never loses an edit):

| Tab | Fields |
|---|---|
| **AGENT** | default engine, default model, key reference (`keyRef`), workspace root (pinned run cwd) |
| **CONTEXT** | the notebook context block — the shared brief composed into every run's prompt |
| **Appearance** | theme (light / dark) |

Rules:

- `keyRef` is a **reference label**, never a value. No field, tooltip, log line, or error in the dialog may print
  key material; the UI has no code path that can display a key. A muted helper line states the resolution is
  server-side.
- Fields show the **effective** value and mark whether it is an explicit setting or a default.
- Changing a default **never** mutates already-run outputs and never changes a cell that has an explicit override;
  it applies to future runs of cells that follow the default.
- The context block is a textarea with a character count and a one-line explanation of when it is injected. It is
  the shared brief every run receives — that is why it lives in Settings rather than in front of the document on
  every visit.
- **Save / Cancel** semantics: edits are local to the dialog until saved; closing with unsaved edits asks once.
  `Esc` closes, focus returns to the ⚙ button, and the dialog is a `role="dialog"` with a labelled title.
- The dialog is the one legitimate modal in the product. It is *configuration*, not a decision about agent work —
  blocking agent decisions stay inline (§5.3). Reason: config is a mode you enter deliberately and leave; a
  permission request is a fact that belongs in the record.

#### 5.9.1 Header chrome

Two inline ghost icon buttons, top-right, `px-5 pt-2`, no card or bar behind them: theme toggle and settings.
Nothing else is notebook-global. Anything that would want to sit in a persistent toolbar must first justify why it
is not a document cell, an outline entry, or a Settings field.

### 5.10 `@` mention menu (references)

Typing **`@` in a chat cell's prompt editor** opens an inline menu listing **every referencable cell in the
notebook**, filtered as the user keeps typing. This is the primary way to compose references; there is no separate
"add reference" dialog.

```
prompt editor
┌────────────────────────────────────────────────────────────────┐
│ Summarise @desi▏ and reconcile with the crawler notes          │
│  ┌──────────────────────────────────────────────────────────┐  │
│  │ @design-v2        markdown · has output                  │  │ ← matched, selected
│  │ @design-v3        markdown · has output                  │  │
│  │ @design-index     markdown · no output yet     (dashed)  │  │ ← listed, not yet referencable
│  └──────────────────────────────────────────────────────────┘  │
└────────────────────────────────────────────────────────────────┘
```

**What the list contains.** All cells of the notebook except the cell being edited — every kind (chat, markdown,
terminal), in document order, matched by a substring of the cell's label (its first meaningful line, `#` stripped)
and its cell id. The menu **never** omits a cell to be helpful; a cell with no finalized output still appears, with
its state stated, so the user learns *why* nothing will be injected rather than wondering why the cell is missing.

**Each row shows:** label (the cell's first meaningful line, ~48 chars + ellipsis), cell kind in muted micro text,
and an availability state — `has output` / `no output yet`. Rows with no output render dashed (§3.3) consistent with
the provisional-state rule, but they remain selectable.

**Keyboard and pointer.** `↑`/`↓` move, `Enter`/`Tab` accept, `Esc` dismisses, clicking accepts; the menu is
`role="listbox"` with `aria-activedescendant` following the highlight. `Esc` closes the menu **without** removing
the typed `@` (the next keystroke is ordinary text). Accepting inserts an inline token at the caret and closes the
menu. `@` typed inside a word (e.g. `user@host`) MUST NOT open the menu — it opens at a word boundary or after
whitespace. When the query matches nothing, the menu shows one inert row (`no matching cells`) rather than vanishing.

**Inserted token.** Accepting inserts `@<label>` as plain text at the caret, styled as a token in the editor, plus a
trailing space. The token is *identity-bearing*: it resolves to the referenced cell id, not to its visible label, so
renaming or rewriting the target cell never breaks the reference. Duplicates are allowed in the text but collapse to
one injection at composition time.

**Two-way mirror with the footer chips.** The footer chip row (§2.3) shows the resolved reference set — `[@design-v2 ×]`
for every token in the text. Removing a chip removes that token from the text; deleting the token removes the chip.
The chips are a *view* of the text's tokens, not a second source of truth. A token whose target no longer exists
renders dashed with `(missing cell)` and is skipped at composition, so a prompt is never silently wrong.

**Composition result.** At Run time, `@design-v2` injects the referenced cell's **finalized output** (for a chat
cell, its persisted output blocks; for a markdown cell, its text; for a terminal cell with no document output, it is
skipped and the fact is surfaced in the run's first record line). Cells with no output yet inject nothing and are
skipped — the reference is kept so the prompt becomes meaningful once the target runs. Reason: references are
intent, and a prompt must be able to refer to a cell that will be produced later in the session.

### 5.11 Empty states

Dashed `1.5px` border, centered, two lines: a headline (`This notebook is empty`) and one sentence of orientation
(`Chat cells drive agents, text cells hold notes, terminal cells run a live shell.`) plus the three add-cell
actions. Empty states orient; they never sell.

---

## 6. Motion

| Interaction | Motion |
|---|---|
| Hover/focus reveal of chrome | `opacity` 0 → 1, `--xk-transition` (150ms) |
| Status pill running/waiting | soft pulse; amber for waiting |
| Streaming caret | steady, no blink loop beyond the text tail |
| Insert zone / gutter | opacity only |
| Attention badge | appears/disappears on opacity, no bounce |

Constraints: transform/opacity only (never layout properties); duration ≲ 200ms; everything gated behind
`@media (prefers-reduced-motion: no-preference)`. Streaming text MUST NOT animate per character — the model folds
events per animation frame precisely so text appears in frame-sized steps, not thrash.

---

## 7. Accessibility

1. **Contrast**: every state color pair meets ≥ 4.5:1 for text and ≥ 3:1 for non-text state indicators, in both
   themes. Amber and green are the usual offenders — verify with real tokens, not by eye.
2. **Never color alone**: every status also carries a word (`running`, `failed`) and, for provisional states, a
   dashed edge. Color-blind users must read the machine state.
3. **Keyboard**: cells are reachable in document order; the gutter grip is focusable (dnd-kit keyboard sensor
   drives reorder); blocking cards put focus on the first action; `Deny` is never the auto-focused default of a
   permission prompt (safety) nor buried (honesty) — it is the third of three, in reading order.
4. **Focus visibility**: `:focus-within` gives the card an accent edge plus a 3px tint ring. Never remove the
   outline without an equivalent.
5. **Live regions**: streaming output is not announced per chunk. Announce state *transitions* (run started,
   waiting on you, finished, failed) through a polite live region; a screen-reader user MUST NOT be flooded.
6. **Targets**: interactive controls ≥ 24×24px hit area; icon-only buttons carry `aria-label`.
7. **Motion**: respect `prefers-reduced-motion` by keeping reveals instant rather than disabling information.
8. **`@` menu is fully keyboard-driven**: `↑`/`↓`/`Enter`/`Esc`, `role="listbox"` + `aria-activedescendant`, and
   the inserted token stays ordinary, selectable text — never an image or an uneditable widget.
9. **Settings dialog traps and restores focus**: focus moves to the first field on open, `Esc` closes, focus returns
   to the ⚙ button; the dialog's title labels it (`role="dialog"` + `aria-labelledby`).

---

## 8. Content and voice

- **State copy is literal.** `running`, `failed`, `3 runs`, `2h ago`. No cheerleading, no exclamation marks, no
  "Oops".
- **Errors keep the engine's words.** An engine error surfaces verbatim (plus a muted hint), because the person
  reading it is debugging a CLI, not being consoled.
- **Actions are verbs**: `Run`, `Cancel`, `Allow once`, `Deny`, `Restart`. Nothing clever.
- **Empty/help text is one sentence.** If it needs two, the layout is wrong.
- **Never expose a secret.** No field, tooltip, log line, or error may print key material — only the `keyRef`
  label.

---

## 9. Do / Don't (review checklist)

**Do**
- Declare new theme-aware values as `--xk-*` aliases on `.xk-notebook` with light fallbacks.
- Alias only from `tokens.generated.css` (color) and `tokens.css` (`--text-*`, `--font-*`, `--transition-*`,
  `--radius-*`); if a needed value does not exist there, add the token upstream rather than a local hex.
- Keep the state vocabulary closed: blue active, amber waiting, green done, red failure.
- Let per-cell chrome rest at `opacity: 0`, revealed on hover/focus-within.
- Set identifiers, code, and data in mono with `tabular-nums`.
- Render blocking interactions inline and persist their resolutions as record rows.
- Use dashed borders for provisional states.
- Keep notebook configuration in the Settings dialog; keep the document surface free of config chrome.
- Keep one output block per cell and organise its runs as equal-weight tabs.
- Open the `@` menu on `@` at a word boundary and list **all** other cells, stating availability.

**Don't**
- Don't declare `--xk-*` aliases on `:root` — custom properties substitute at the declaration site, so a root
  alias freezes light values and dark theme silently breaks.
- Don't add a second accent hue, and don't hard-code a hex, `rgb()`, or `hsl()` outside §3.5's terminal block.
- Don't use `--primary` (rust) for a notebook *state* — state colors are `--status-*` only.
- Don't use red for attention or waiting.
- Don't surface permissions or questions as modals, toasts, or overlays.
- Don't add a third shadow or zero-offset halos.
- Don't retheme the terminal cell or let scrollback into the document.
- Don't put raw CSS class names or one-off tokens into new components — extend the alias layer.
- Don't exceed 1.25em for agent output headings, or 880px for the reading column.
- Don't reintroduce a config bar, inline notebook-level engine dropdown, or settings row on the document surface.
- Don't append a new run's output into, or restyle, an earlier run's tab; don't promote the newest tab.
- Don't wrap the tab strip to a second row, and don't put interaction cards outside the active tab.
- Don't hide a cell from the `@` menu because it has no output yet — state the availability instead.

---

## 10. Open UI/UX work

Aligned with `PRD.md` §6 — each is a design task before it is an implementation task:

1. **Model selector within an engine** (§5.2) — where the model picker lives relative to the engine chip in the cell
   header, and how a per-run model is shown in the tab meta (§2.4).
2. **Artifacts per tab** (§2.4) — a tab's artifact list and inline renderers (code/document/chart); needs a
   chip/thumbnail vocabulary that does not compete with the run's markdown.
3. **Tab overflow at scale** (§2.4) — with 20+ runs the strip needs grouping (by day) or an overflow menu; the
   pattern must stay scannable and must not become a separate history surface.
4. **Run comparison view** — N-up columns of one cell's runs, beside the tabbed single-run view; the column chrome
   must reuse the card and status-pill vocabulary, not invent a table.
5. **Cross-run diff** — tabs make runs adjacent; a per-tab affordance to diff two runs (prompt and output) is the
   natural comparison step after #4.
6. **`@`-mention menu at scale** (§5.10) — with a hundred cells the flat filtered list needs grouping (by kind, by
   recency) or virtualisation; grouping must not hide no-output cells.
7. **Terminal → document reference** (§5.8) — affordance for citing a terminal selection into a downstream chat
   cell's references.
8. **Waiting-on-user prominence** — with many blocked cells, the single amber badge may not scale; needs a rail
   treatment in the outline rather than a second floating element.

---

## 11. Implementation notes (2026-10-27, the implementation round)

This section records agreements where the shipped implementation resolves a rule above. Per the document's own
premise, a disagreement is a **change recorded**, not drift tolerated; the rule above stays as written.

1. **Tab content comes from the document, not a refetch** (§2.4, §5.7). A terminal run's tab renders the persisted
   finalized markdown body that already ships in `notebook.md` (instant, editable, hand edits survive). The sidecar
   **replay** path is used only where no persisted body exists — a history entry whose output cell is absent
   (legacy/imported documents) — and it keeps the progressive playback and skip-to-end behaviour. Reason: fetching
   and re-animating content the document already holds would make a tab's body diverge from the durable text the
   user edits, and would slow the common case. "Meta renders from the index alone" still holds exactly.
2. **Deleting a run deletes its tab body** (§2.4, §5.7). The tab and its content are one record, so delete removes
   the run entry, the sidecar, and the output cell. Exception: a hand-edited output is **demoted** to an ordinary
   markdown cell (provenance cleared) instead of being destroyed — the edit is never lost (design D7).
3. **Tab meta model** (§2.4). The tab strip shows `model` when one was captured at run start, else the engine name —
   one compact mono token (`sonnet` / `dsh`), as the section's examples show; the full `engine · model` pair is in
   the tab's `title`. Both are recorded per run, so changing defaults later never relabels past runs (§5.9).
4. **Max widens the column** (§2.4). The output block's max action expands the cell group from the 880px measure to
   the document column's full available width (~894px in a 1180px body beside the 232px rail); the outline rail
   remains visible. It is a width change, not a viewport-covering overlay.
5. **No streaming tint** (§3.2). The live draft keeps the flat card surface; "this is happening" is carried by the
   status pill and the streaming caret. This keeps the palette to the documented computed colors (selection wash +
   the two foreground mixes).
6. **Accepted `@` tokens are ordinary textarea text** (§5.10, §7.8). The token is plain, selectable text; identity
   lives on the cell's `refs` ids, so a rename never breaks injection. Removing a chip removes its token text;
   removing a chip whose target cell was deleted drops the ref but cannot locate the token text (the old label is
   unknowable), so that token is left as ordinary prose. `xterm` cells report `no output yet` (the spec defines two
   availability strings; composition skips terminal content).
7. **Every Settings-dialog close with unsaved edits asks once** (§5.9) — Cancel, `Esc`, the X, and backdrop dismiss
   all route through the same in-dialog `Discard changes?` / `Keep editing` step. Save commits one patch; the
   engine default is a select over the server registry; appearance applies on Save and persists via `config.theme`.
8. **Skipped references are stated in the first record line** (§5.10). A run whose `@`-reference targets have no
   finalized output opens with a `> [note: @<cell> skipped — no finalized output yet]` line, which persists into the
   run's finalized markdown body.

