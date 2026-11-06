# Proposal

## Why

`add-agent-notebook-mvp` shipped the notebook's contract, channel, and MVP cells. Using it surfaced the next gap set, and a full design round (impeccable, canon direction — the Jupyter-class notebook at Deepnote/Hex craft) closed them in `packages/xterm-kit`:

1. **Agents block on the user mid-run** — permission requests and questions had no contract vocabulary, no UI, and no place in the persisted record.
2. **One engine per notebook** was the only configuration granularity; the real workflow picks the CLI per cell.
3. **Terminal work lived outside the document** — there was no way to keep a live shell beside the agent record that produced its context.
4. The MVP's functional look predated any visual direction.

## What Changes

- **Contract v0 extension**: `question` and `permission-request` events (guards, totality rule unchanged), folded into run blocks with pending/resolved states. Resolutions serialize into the run record as quote markers (`[question: …] answer: …`, `[permission: …] decision: …`) — the document shows the decision where it happened. Answers forward to the engine through a new optional `RunChannelPort.postRunMessage` seam; channels without it resolve locally.
- **Cell kinds**: `xterm` joins `agent` | `markdown` — a full interactive terminal (xterm.js + FitAddon) bound to a new `PtyTransport` seam; the model stores identity + title only (scrollback never persists). `LocalEchoPty` is the development transport.
- **Per-cell engine override**: `AgentCellState.engine?` with the top-right selector; notebook config gains the registry-driven `engines` list.
- **Canon redesign** of the whole surface: white document cards on the theme ground (dark-correct via per-element token resolution), slim config bar with a collapsed context block, left-gutter drag grip + delete, hover insert-zones between cells (chat/text/terminal at exact index), status pills across the full status machine, inline approval/question cards, a floating attention badge for blocked cells scrolled off-screen, waiting dots in the outline, and a streaming caret.
- **Dark-mode correctness fix**: the incumbent `--xk-*` aliases were declared on `:root`, which freezes light token values (custom properties substitute at declaration); they now resolve per-element on `.xk-notebook`.

## Capabilities

### Modified Capabilities

- `agent-notebook`: interaction blocks (question/permission), xterm cell kind, per-cell engine override, canon visual system, attention badge.
- `agent-engine-adapters`: contract extension (two new events); adapters unchanged otherwise — engines that never emit them degrade to raw-fallback-free normal operation.

## Impact

- `packages/xterm-kit`: contract/, models/, controllers/, views/, style/, terminal/ (new), stories/, tests/ — 254 tests green, storybook showcase story (`Notebook redesign`) drives every state.
- **Follow-up slices (not in this change)**: the Rust `POST` endpoint behind `postRunMessage` (answers reaching a live engine), and the app-side `PtyTransport` binding to the ttyx session channel (dock-integration).
- Design record: `packages/xterm-kit/DESIGN.md` + `.impeccable/design.json`; review evidence in `.impeccable/review/`.
