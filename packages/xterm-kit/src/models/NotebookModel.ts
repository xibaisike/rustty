/**
 * NotebookModel (change add-agent-notebook-mvp, tasks 4.1 + 4.2).
 *
 * House MVC (skill react-mvc-component) on a zustand vanilla store (design
 * D8): all notebook state lives OUTSIDE React in this class; views subscribe
 * through the controller's useSyncExternalStore bridge. The store gives the
 * skill's load-bearing guarantees natively: `subscribe` identity is stable,
 * `getSnapshot` (= store.getState) returns a CACHED reference that only
 * changes when state actually changes, and every mutation produces a new
 * state object.
 *
 * Streaming pipeline (design D8): adapter events arrive via
 * applyEvent/applyEvents and land in a per-run pending buffer; ONE animation
 * frame folds everything queued for every run, re-derives header trees and
 * markdown drafts, applies cell-status transitions + sessionId write-back,
 * materializes finalized markdown cells on run-end (task 4.2), and emits a
 * SINGLE snapshot (one `version` bump) — no matter how many chunks arrived
 * inside the frame.
 *
 * Cell statuses cover the whole MVP state machine now: idle/running are
 * driven by runs, done/failed by run-end, cancelled by cancelRun; the model
 * EXPOSES reconnecting/interrupted transitions for the runtime (task 7.x)
 * and recovery (task 8.3) to drive later.
 */
import { createStore, type StoreApi } from "zustand/vanilla";

import {
  type CellEvent,
  type EngineErrorDetail,
  type PermissionDecision,
  type RunMetadata,
  runMetadataOf,
} from "../contract/index";
import {
  applyEventToBlocks,
  deriveHeaderTree,
  draftBlocks,
  type HeaderNode,
  type RunOutputBlock,
  type RunPhase,
  resolvePermissionBlock,
  resolveQuestionBlock,
  runAgentTitle,
  serializeRunMarkdown,
  type TokenTotals,
} from "./outputTree";

/** Full MVP cell status machine (tasks.md 4.1). */
export type CellStatus =
  | "idle"
  | "running"
  | "reconnecting"
  | "cancelled"
  | "interrupted"
  | "failed"
  | "done";

export interface AgentCellState {
  kind: "agent";
  id: string;
  prompt: string;
  title?: string;
  status: CellStatus;
  /** Per-cell engine override (top-right selector); undefined = notebook default. */
  engine?: string;
  /** Per-cell model override (cell settings); undefined = notebook default. */
  model?: string;
  /** Per-cell workspace override (cell settings); undefined = notebook default. */
  cwd?: string;
  /** Cell ids whose finalized outputs composePrompt injects (task 9.2 UI). */
  refs: string[];
  /** Chronological run history for this cell. */
  runIds: string[];
  /** Engine session written back on run-start; resume handle for re-runs (D6). */
  sessionId?: string;
}

export interface MarkdownCellState {
  kind: "markdown";
  id: string;
  text: string;
  /** True once the user edited a finalized output; runs never touch it (D7). */
  handEdited: boolean;
  /** Set when this cell materialized a run's finalized output. */
  finalizedFromRunId?: string;
}

/**
 * A live terminal cell: a full xterm attached to a PTY session. The model
 * stores ONLY identity + display title — scrollback is terminal state, never
 * document state (PRODUCT.md: scrollback stays out of the persisted
 * document; the doc persists the cell's kind and title so order survives).
 */
export interface XtermCellState {
  kind: "xterm";
  id: string;
  title: string;
}

export type CellState = AgentCellState | MarkdownCellState | XtermCellState;
export type CellKind = CellState["kind"];

/** Notebook-level engine configuration (specs/agent-notebook). keyRef is a REFERENCE, never a secret. */
export interface NotebookConfigState {
  engine: string;
  model: string;
  keyRef: string;
  contextBlock: string;
  /** Workspace root every run is pinned to (D6). */
  cwd: string;
  /** Appearance preference (`""` follow host, or `light` / `dark`; UIUX.md §5.9). */
  theme: string;
}

export interface RunState {
  runId: string;
  cellId: string;
  phase: RunPhase;
  /**
   * Stable per-cell ordinal (1-based, oldest run = 1) — the `run <n>` label
   * on the run tab (UIUX.md §2.4). Assigned once at run start and never
   * renumbered, so deleting a middle run leaves the survivors' labels
   * stable; restored runs hydrate it from the document index.
   */
  seq: number;
  /** Run start time (ISO 8601) — a streaming tab's relative time. */
  startedAt?: string;
  /**
   * Engine/model captured AT RUN START (UIUX.md §2.4 tab meta). Reading the
   * live config instead would relabel old runs whenever a default changes,
   * which §5.9 forbids. `metadata.engine` (run-start event) wins when known.
   */
  engine?: string;
  model?: string;
  /** Ordered output blocks — the materialized per-run streaming buffer. */
  blocks: RunOutputBlock[];
  /** Derived per coalesced frame (agent # / optional subagent ## / tool blocks). */
  headerTree: HeaderNode[];
  /** Derived streaming markdown draft (no status footer until finalized). */
  markdown: string;
  metadata?: RunMetadata;
  finalText?: string;
  error?: EngineErrorDetail;
  usage: TokenTotals;
  eventCount: number;
  /** Markdown cell materialized from this run (task 4.2). */
  finalizedCellId?: string;
  /**
   * Terminal transition time (ISO 8601) — the run-history summary's
   * `endedAt` (change add-notebook-run-history). Absent while streaming.
   */
  endedAt?: string;
  /**
   * Replay runs (change add-notebook-run-history, design D3): view-only
   * reconstructions from stored run files under `replay:`-namespaced ids.
   * They never touch cell.runIds/latestRunByCell/cell status, never
   * materialize a finalized cell, and never enter the persisted document.
   */
  replay?: boolean;
}

export interface NotebookSnapshot {
  /** Bumped once per emitted snapshot; coalescing tests assert one bump per frame. */
  version: number;
  config: NotebookConfigState;
  /** Engine names the per-cell selector offers (the server's registry names). */
  engines: string[];
  cellIds: string[];
  cells: Record<string, CellState>;
  runs: Record<string, RunState>;
  /** Latest run per agent cell (streaming view + resume bookkeeping). */
  latestRunByCell: Record<string, string>;
  /**
   * Bumped on every LOCAL run-history mutation (terminal transitions,
   * interruption recording, deletion — never hydration, never replays).
   * NotebookPersistence force-saves on change so a recorded entry survives
   * an immediate reload (change add-notebook-run-history, task 3.2).
   */
  runHistoryVersion: number;
  /**
   * History entries whose files failed to load this session (document-relative
   * path → reason), e.g. a file deleted by another tab (change
   * add-notebook-run-history, "Missing file degrades gracefully"). The entry
   * renders an unavailable state; the rest of the history stays usable.
   */
  unavailableRuns: Record<string, string>;
}

export const DEFAULT_NOTEBOOK_CONFIG: NotebookConfigState = {
  engine: "dsh-headless",
  model: "",
  keyRef: "",
  contextBlock: "",
  cwd: "",
  theme: "",
};

/**
 * Merge a config patch, ignoring explicit `undefined` values. TS permits
 * `{ cwd: undefined }` in a `Partial<NotebookConfigState>`, and a bare object
 * spread would let it clobber the default — leaving `config.cwd` undefined
 * despite the all-strings invariant. Every field is required here, so an
 * omitted/undefined key always means "leave the current value alone".
 */
function patchConfig(
  base: NotebookConfigState,
  patch: Partial<NotebookConfigState> | undefined,
): NotebookConfigState {
  if (patch === undefined) return base;
  const next = { ...base };
  let changed = false;
  if (patch.engine !== undefined && patch.engine !== base.engine) {
    next.engine = patch.engine;
    changed = true;
  }
  if (patch.model !== undefined && patch.model !== base.model) {
    next.model = patch.model;
    changed = true;
  }
  if (patch.keyRef !== undefined && patch.keyRef !== base.keyRef) {
    next.keyRef = patch.keyRef;
    changed = true;
  }
  if (
    patch.contextBlock !== undefined &&
    patch.contextBlock !== base.contextBlock
  ) {
    next.contextBlock = patch.contextBlock;
    changed = true;
  }
  if (patch.cwd !== undefined && patch.cwd !== base.cwd) {
    next.cwd = patch.cwd;
    changed = true;
  }
  if (patch.theme !== undefined && patch.theme !== base.theme) {
    next.theme = patch.theme;
    changed = true;
  }
  return changed ? next : base;
}

const FRAME_FALLBACK_MS = 16;

function insertAt<T>(items: readonly T[], item: T, atIndex?: number): T[] {
  const next = [...items];
  const index =
    atIndex === undefined
      ? next.length
      : Math.max(0, Math.min(atIndex, next.length));
  next.splice(index, 0, item);
  return next;
}

/** Fold one contract event into run state (pure; blocks via applyEventToBlocks). */
function applyRunEvent(run: RunState, event: CellEvent): RunState {
  const counted: RunState = { ...run, eventCount: run.eventCount + 1 };
  switch (event.type) {
    case "run-start":
      return { ...counted, metadata: runMetadataOf(event) };
    case "status": {
      if (event.phase === "step_end" && event.usage) {
        return {
          ...counted,
          usage: {
            inputTokens: run.usage.inputTokens + (event.usage.inputTokens ?? 0),
            outputTokens:
              run.usage.outputTokens + (event.usage.outputTokens ?? 0),
            cacheReadTokens:
              run.usage.cacheReadTokens + (event.usage.cacheReadTokens ?? 0),
            cacheWriteTokens:
              run.usage.cacheWriteTokens + (event.usage.cacheWriteTokens ?? 0),
          },
        };
      }
      return counted;
    }
    case "final":
      return { ...counted, finalText: event.text };
    case "run-end": {
      const phase: RunPhase =
        event.status === "completed" ? "completed" : "failed";
      const next: RunState = { ...counted, phase };
      if (event.status === "error" && event.error) next.error = event.error;
      return next;
    }
    default: {
      const blocks = applyEventToBlocks(run.blocks, event);
      if (blocks === run.blocks) return counted;
      return { ...counted, blocks };
    }
  }
}

/** Recompute the derived views (header tree + markdown draft) of a run. */
function withDerivation(run: RunState): RunState {
  const title = runAgentTitle(run.metadata);
  return {
    ...run,
    headerTree: deriveHeaderTree(run.runId, title, run.blocks),
    markdown: serializeRunMarkdown({
      title,
      // The draft skips pending interactions (they render as cards); the
      // finalized record (finalizeRun) serializes the full block list.
      blocks: draftBlocks(run.blocks),
      phase: run.phase,
      metadata: run.metadata,
      error: run.error,
      usage: run.usage,
      final: false,
    }),
  };
}

/** Stamp the terminal transition time exactly once (history `endedAt`). */
function stampTerminal(run: RunState): RunState {
  return run.endedAt === undefined
    ? { ...run, endedAt: new Date().toISOString() }
    : run;
}

/**
 * Replay terminal derivation (change add-notebook-run-history, design D3):
 * unlike a live run's DRAFT, a terminal replay carries the FINAL serialization
 * (status footer, full interaction record lines) — replay never materializes
 * a markdown cell, so its `markdown` field is the whole rendering.
 */
function withReplayFinal(run: RunState): RunState {
  const stamped = stampTerminal(run);
  const title = runAgentTitle(stamped.metadata);
  return {
    ...stamped,
    headerTree: deriveHeaderTree(stamped.runId, title, stamped.blocks),
    markdown: serializeRunMarkdown({
      title,
      blocks: stamped.blocks,
      phase: stamped.phase,
      metadata: stamped.metadata,
      error: stamped.error,
      usage: stamped.usage,
      final: true,
    }),
  };
}

interface FinalizeTargets {
  runs: Record<string, RunState>;
  cells: Record<string, CellState>;
  cellIds: string[];
}

/**
 * Materialize a terminal run's finalized markdown cell (task 4.2): appended
 * AFTER the agent cell's existing output group, so re-runs append new output
 * cells chronologically and never touch existing (possibly hand-edited) ones.
 * Mutates the working copies in place; returns the new cell's id.
 */
function finalizeRun(
  targets: FinalizeTargets,
  run: RunState,
  newCellId: () => string,
): string {
  const text = serializeRunMarkdown({
    title: runAgentTitle(run.metadata),
    blocks: run.blocks,
    phase: run.phase,
    metadata: run.metadata,
    error: run.error,
    usage: run.usage,
    final: true,
  });
  const cellId = newCellId();
  const cell: MarkdownCellState = {
    kind: "markdown",
    id: cellId,
    text,
    handEdited: false,
    finalizedFromRunId: run.runId,
  };
  targets.cells[cellId] = cell;
  targets.runs[run.runId] = { ...run, finalizedCellId: cellId };

  const agentIndex = targets.cellIds.indexOf(run.cellId);
  let at = agentIndex < 0 ? targets.cellIds.length : agentIndex + 1;
  // Walk past this agent cell's previously finalized outputs (chronological append).
  while (at < targets.cellIds.length) {
    const neighbor = targets.cells[targets.cellIds[at]!];
    const isOwnOutput =
      neighbor !== undefined &&
      neighbor.kind === "markdown" &&
      neighbor.finalizedFromRunId !== undefined &&
      targets.runs[neighbor.finalizedFromRunId]?.cellId === run.cellId;
    if (!isOwnOutput) break;
    at += 1;
  }
  targets.cellIds.splice(at, 0, cellId);
  return cellId;
}

export interface NotebookModelOptions {
  initialConfig?: Partial<NotebookConfigState>;
  /** Engine names for the per-cell selector (default ["dsh-headless"]). */
  engines?: string[];
  /** Deterministic ids for tests/persistence hydration; default `cell-N`. */
  idFactory?: () => string;
}

/** Options captured when a run starts (tab meta, UIUX.md §2.4). */
export interface BeginRunMeta {
  /** Effective engine for THIS run (per-cell override or notebook default). */
  engine?: string;
  /** Notebook model default at THIS run's start. */
  model?: string;
  /** Pre-stamped start time (reconnect/attach paths); defaults to now. */
  startedAt?: string;
  /** Explicit ordinal (hydration/attach); defaults to max(existing)+1. */
  seq?: number;
  /**
   * Synthetic record lines that open the run (e.g. a skipped @-reference,
   * UIUX.md §5.10). They are document content, not engine output.
   */
  notes?: string[];
}

/** Next stable ordinal for a cell's run: max known seq + 1, oldest = 1. */
function nextRunSeq(
  cell: AgentCellState,
  runs: Record<string, RunState>,
): number {
  let max = 0;
  for (const runId of cell.runIds) {
    const seq = runs[runId]?.seq ?? 0;
    if (seq > max) max = seq;
  }
  return max > 0 ? max + 1 : cell.runIds.length + 1;
}

/**
 * True for the markdown cells that materialize one run's finalized output.
 * Views group these INSIDE their chat cell's output block (UIUX.md §2.4:
 * "runs are never siblings of the cell in the document flow") instead of
 * rendering them as top-level document cards.
 */
export function isRunOutputCell(
  cell: CellState | undefined,
): cell is MarkdownCellState {
  return (
    cell !== undefined &&
    cell.kind === "markdown" &&
    cell.finalizedFromRunId !== undefined
  );
}

/**
 * Keep every agent cell's output cells glued directly after it, in run
 * chronology. Drag reorder moves visible cells; output cells are hidden from
 * the flow, so a move must not orphan them (the document codec's decode
 * attribution relies on the adjacency invariant).
 */
function regroupRunOutputs(
  cellIds: string[],
  cells: Record<string, CellState>,
  runs: Record<string, RunState>,
): string[] {
  const placed = new Set<string>();
  const grouped: string[] = [];
  const push = (id: string): void => {
    if (placed.has(id) || cells[id] === undefined) return;
    placed.add(id);
    grouped.push(id);
  };
  for (const id of cellIds) {
    const cell = cells[id];
    if (!cell) continue;
    if (isRunOutputCell(cell)) continue; // re-inserted after its owner below
    push(id);
    if (cell.kind === "agent") {
      for (const runId of cell.runIds) {
        const outputId = runs[runId]?.finalizedCellId;
        if (outputId !== undefined) push(outputId);
      }
    }
  }
  for (const id of cellIds) push(id); // defensive: never drop an unplaced cell
  return grouped;
}

/**
 * Hydration input (task 8.1): restoring a decoded NotebookDoc into a model.
 * Cell ids are preserved EXACTLY (the doc is the id authority across
 * reloads); `runs` carries minimal TERMINAL run records so finalized-output
 * provenance (finalizedFromRunId) and @-ref resolution keep working after a
 * reload — live streaming state is never hydrated, it is re-attached
 * (task 8.3 / controller.attachExistingRun).
 */
export interface HydratedAgentCell {
  kind: "agent";
  id: string;
  prompt: string;
  title?: string;
  status?: CellStatus;
  sessionId?: string;
  /** Per-cell engine override restored from the document (UIUX.md §5.2). */
  engine?: string;
  /** Per-cell model override restored from the document (cell settings). */
  model?: string;
  /** Per-cell workspace override restored from the document (cell settings). */
  cwd?: string;
  refs?: string[];
  runIds?: string[];
}

export interface HydratedMarkdownCell {
  kind: "markdown";
  id: string;
  text: string;
  handEdited?: boolean;
  finalizedFromRunId?: string;
}

/** Xterm cells hydrate with identity + title only (scrollback is never persisted). */
export interface HydratedXtermCell {
  kind: "xterm";
  id: string;
  title?: string;
}

export type HydratedCell =
  | HydratedAgentCell
  | HydratedMarkdownCell
  | HydratedXtermCell;

export interface HydratedRun {
  runId: string;
  cellId: string;
  phase: RunPhase;
  /** Document-index ordinal (`run <n>`); falls back to chronology order. */
  seq?: number;
  /** Document-index run start time (tab meta); optional in older documents. */
  startedAt?: string;
  /** Engine/model recorded with the run entry (tab meta, no file fetch). */
  engine?: string;
  model?: string;
  finalizedCellId?: string;
  /** Recorded terminal time from the document history entry (design D1). */
  endedAt?: string;
}

export interface NotebookHydration {
  /** Merged OVER the current config (absent fields keep constructor defaults). */
  config?: Partial<NotebookConfigState>;
  cells: HydratedCell[];
  runs?: HydratedRun[];
}

export class NotebookModel {
  readonly #store: StoreApi<NotebookSnapshot>;
  /** Per-run pending event buffers, folded on the next animation frame. */
  #pending = new Map<string, CellEvent[]>();
  #frameHandle: { cancel: () => void } | null = null;
  #idCounter = 0;
  readonly #idFactory: () => string;

  constructor(options: NotebookModelOptions = {}) {
    const config: NotebookConfigState = {
      ...patchConfig(DEFAULT_NOTEBOOK_CONFIG, options.initialConfig),
    };
    this.#store = createStore<NotebookSnapshot>()(() => ({
      version: 0,
      config,
      engines:
        options.engines && options.engines.length > 0
          ? [...options.engines]
          : ["dsh-headless"],
      cellIds: [],
      cells: {},
      runs: {},
      latestRunByCell: {},
      runHistoryVersion: 0,
      unavailableRuns: {},
    }));
    this.#idFactory =
      options.idFactory ??
      (() => {
        this.#idCounter += 1;
        return `cell-${this.#idCounter}`;
      });
  }

  // Arrow class properties (skill): stable identity, bound `this`.
  subscribe = (listener: () => void): (() => void) =>
    this.#store.subscribe(listener);

  /** Cached reference — changes identity only when state changes (skill rule). */
  getSnapshot = (): NotebookSnapshot => this.#store.getState();

  dispose(): void {
    this.#frameHandle?.cancel();
    this.#frameHandle = null;
    this.#pending.clear();
  }

  /**
   * Replace cells/order/config with a decoded document's state (task 8.1
   * document open). Ids are preserved; the default id counter advances past
   * every restored `cell-N` id so later inserts never collide. Queued frames
   * are dropped (a fresh document has no live runs); hydrated runs are
   * terminal records only.
   */
  hydrate(hydration: NotebookHydration): void {
    this.#frameHandle?.cancel();
    this.#frameHandle = null;
    this.#pending.clear();
    this.#emit((state) => {
      const cells: Record<string, CellState> = {};
      const cellIds: string[] = [];
      for (const hydrated of hydration.cells) {
        if (cells[hydrated.id] !== undefined) continue; // defensive: doc decode already rejects duplicates
        cellIds.push(hydrated.id);
        if (hydrated.kind === "agent") {
          const cell: AgentCellState = {
            kind: "agent",
            id: hydrated.id,
            prompt: hydrated.prompt,
            status: hydrated.status ?? "idle",
            refs: hydrated.refs ? [...hydrated.refs] : [],
            runIds: hydrated.runIds ? [...hydrated.runIds] : [],
          };
          if (hydrated.title !== undefined) cell.title = hydrated.title;
          if (hydrated.sessionId !== undefined)
            cell.sessionId = hydrated.sessionId;
          if (hydrated.engine !== undefined) cell.engine = hydrated.engine;
          if (hydrated.model !== undefined) cell.model = hydrated.model;
          if (hydrated.cwd !== undefined) cell.cwd = hydrated.cwd;
          cells[hydrated.id] = cell;
        } else if (hydrated.kind === "xterm") {
          const cell: XtermCellState = {
            kind: "xterm",
            id: hydrated.id,
            title: hydrated.title ?? "terminal",
          };
          cells[hydrated.id] = cell;
        } else {
          const cell: MarkdownCellState = {
            kind: "markdown",
            id: hydrated.id,
            text: hydrated.text,
            handEdited: hydrated.handEdited ?? false,
          };
          if (hydrated.finalizedFromRunId !== undefined)
            cell.finalizedFromRunId = hydrated.finalizedFromRunId;
          cells[hydrated.id] = cell;
        }
        // Advance the default id generator past EVERY restored cell-N id —
        // finalized markdown outputs share the same cell-N factory, so a
        // markdown-only tail must move the counter too (else the next insert
        // reuses that id and the encode throws duplicate_cell_id).
        const match = /^cell-(\d+)$/.exec(hydrated.id);
        if (match)
          this.#idCounter = Math.max(this.#idCounter, Number(match[1]));
      }
      const runs: Record<string, RunState> = {};
      const rankByCell = new Map<string, number>();
      for (const run of hydration.runs ?? []) {
        const rank = (rankByCell.get(run.cellId) ?? 0) + 1;
        rankByCell.set(run.cellId, rank);
        const stub: RunState = {
          runId: run.runId,
          cellId: run.cellId,
          phase: run.phase,
          seq: run.seq ?? rank,
          blocks: [],
          headerTree: [],
          markdown: "",
          usage: {
            inputTokens: 0,
            outputTokens: 0,
            cacheReadTokens: 0,
            cacheWriteTokens: 0,
          },
          eventCount: 0,
        };
        if (run.startedAt !== undefined) stub.startedAt = run.startedAt;
        if (run.engine !== undefined) stub.engine = run.engine;
        if (run.model !== undefined) stub.model = run.model;
        if (run.finalizedCellId !== undefined)
          stub.finalizedCellId = run.finalizedCellId;
        if (run.endedAt !== undefined) stub.endedAt = run.endedAt;
        runs[run.runId] = stub;
      }
      return {
        config: patchConfig(state.config, hydration.config),
        cells,
        cellIds: regroupRunOutputs(cellIds, cells, runs),
        runs,
        latestRunByCell: {},
        // A fresh document re-derives availability: stale unavailable marks
        // from the previous document must not leak into this one.
        unavailableRuns: {},
      };
    });
  }

  // ---------- cells ----------

  insertAgentCell(
    options: {
      prompt?: string;
      atIndex?: number;
      sessionId?: string;
      refs?: string[];
    } = {},
  ): string {
    const id = this.#idFactory();
    this.#emit((state) => {
      const cell: AgentCellState = {
        kind: "agent",
        id,
        prompt: options.prompt ?? "",
        status: "idle",
        refs: options.refs ? [...options.refs] : [],
        runIds: [],
      };
      if (options.sessionId !== undefined) cell.sessionId = options.sessionId;
      return {
        cells: { ...state.cells, [id]: cell },
        cellIds: insertAt(state.cellIds, id, options.atIndex),
      };
    });
    return id;
  }

  insertMarkdownCell(
    options: { text?: string; atIndex?: number } = {},
  ): string {
    const id = this.#idFactory();
    this.#emit((state) => {
      const cell: MarkdownCellState = {
        kind: "markdown",
        id,
        text: options.text ?? "",
        handEdited: false,
      };
      return {
        cells: { ...state.cells, [id]: cell },
        cellIds: insertAt(state.cellIds, id, options.atIndex),
      };
    });
    return id;
  }

  /** A terminal cell: identity + title only; the live PTY state never enters the model. */
  insertXtermCell(options: { title?: string; atIndex?: number } = {}): string {
    const id = this.#idFactory();
    this.#emit((state) => {
      const cell: XtermCellState = {
        kind: "xterm",
        id,
        title: options.title ?? "terminal",
      };
      return {
        cells: { ...state.cells, [id]: cell },
        cellIds: insertAt(state.cellIds, id, options.atIndex),
      };
    });
    return id;
  }

  setXtermTitle(cellId: string, title: string): void {
    this.#emit((state) => {
      const cell = state.cells[cellId];
      if (!cell || cell.kind !== "xterm" || cell.title === title) return {};
      return { cells: { ...state.cells, [cellId]: { ...cell, title } } };
    });
  }

  /** Per-cell engine override; undefined restores the notebook default. */
  setCellEngine(cellId: string, engine: string | undefined): void {
    this.#updateAgentCell(cellId, (cell) => {
      if (cell.engine === engine) return cell;
      const next = { ...cell };
      if (engine === undefined) delete next.engine;
      else next.engine = engine;
      return next;
    });
  }

  /** Per-cell model override; undefined restores the notebook default. */
  setCellModel(cellId: string, model: string | undefined): void {
    this.#updateAgentCell(cellId, (cell) => {
      if (cell.model === model) return cell;
      const next = { ...cell };
      if (model === undefined) delete next.model;
      else next.model = model;
      return next;
    });
  }

  /** Per-cell workspace override; undefined restores the notebook default. */
  setCellCwd(cellId: string, cwd: string | undefined): void {
    this.#updateAgentCell(cellId, (cell) => {
      if (cell.cwd === cwd) return cell;
      const next = { ...cell };
      if (cwd === undefined) delete next.cwd;
      else next.cwd = cwd;
      return next;
    });
  }

  setCellTitle(cellId: string, title: string | undefined): void {
    this.#updateAgentCell(cellId, (cell) => {
      if (cell.title === title) return cell;
      const next = { ...cell };
      if (title === undefined) delete next.title;
      else next.title = title;
      return next;
    });
  }

  /** Replace the engine names the per-cell selector offers (server registry refresh). */
  setEngines(engines: string[]): void {
    this.#emit(() => ({ engines: [...engines] }));
  }

  /**
   * Record the user's answer to a pending question block. Local-first: the
   * document records the decision where it happened; the controller forwards
   * it to the engine over the run channel seam.
   */
  resolveQuestion(runId: string, questionId: string, answer: string): void {
    this.#resolveInteraction(runId, (blocks) =>
      resolveQuestionBlock(blocks, questionId, answer),
    );
  }

  /** Record the user's decision on a pending permission request. */
  resolvePermission(
    runId: string,
    requestId: string,
    decision: PermissionDecision,
  ): void {
    this.#resolveInteraction(runId, (blocks) =>
      resolvePermissionBlock(blocks, requestId, decision),
    );
  }

  #resolveInteraction(
    runId: string,
    resolve: (blocks: RunOutputBlock[]) => RunOutputBlock[],
  ): void {
    this.#emit((state) => {
      const run = state.runs[runId];
      if (!run) return {};
      const blocks = resolve(run.blocks);
      if (blocks === run.blocks) return {};
      return {
        runs: { ...state.runs, [runId]: withDerivation({ ...run, blocks }) },
      };
    });
  }

  deleteCell(cellId: string): void {
    this.#emit((state) => {
      const target = state.cells[cellId];
      if (!target) return {};
      const cells = { ...state.cells };
      const removedIds = new Set<string>([cellId]);
      // A chat cell owns its run-output cells (hidden from the flow): deleting
      // the cell must take them with it, or they become unreachable orphans in
      // the document body.
      if (target.kind === "agent") {
        for (const runId of target.runIds) {
          const outputId = state.runs[runId]?.finalizedCellId;
          if (outputId !== undefined) removedIds.add(outputId);
        }
        const runs = { ...state.runs };
        for (const runId of target.runIds) delete runs[runId];
        const latestRunByCell = { ...state.latestRunByCell };
        delete latestRunByCell[cellId];
        for (const id of removedIds) delete cells[id];
        return {
          runs,
          cells,
          cellIds: state.cellIds.filter((id) => !removedIds.has(id)),
          latestRunByCell,
        };
      }
      delete cells[cellId];
      const latestRunByCell = { ...state.latestRunByCell };
      delete latestRunByCell[cellId];
      return {
        cells,
        cellIds: state.cellIds.filter((id) => id !== cellId),
        latestRunByCell,
      };
    });
  }

  /** Reorder for drag-and-drop (task 5.3): move `cellId` to `toIndex`. */
  moveCell(cellId: string, toIndex: number): void {
    this.#emit((state) => {
      const from = state.cellIds.indexOf(cellId);
      if (from < 0) return {};
      const cellIds = [...state.cellIds];
      cellIds.splice(from, 1);
      const clamped = Math.max(0, Math.min(toIndex, cellIds.length));
      cellIds.splice(clamped, 0, cellId);
      // Run-output cells are hidden from the visible flow (UIUX.md §2.4), so
      // they must follow their chat cell after every reorder — otherwise the
      // codec's decode-attribution invariant silently breaks.
      return { cellIds: regroupRunOutputs(cellIds, state.cells, state.runs) };
    });
  }

  setCellPrompt(cellId: string, prompt: string): void {
    this.#updateAgentCell(cellId, (cell) => ({ ...cell, prompt }));
  }

  setCellRefs(cellId: string, refs: string[]): void {
    this.#updateAgentCell(cellId, (cell) => ({ ...cell, refs: [...refs] }));
  }

  /**
   * Public status transition — the runtime drives `reconnecting` (task 7.x)
   * and recovery drives `interrupted` (task 8.3) through this seam.
   */
  setCellStatus(cellId: string, status: CellStatus): void {
    this.#emit((state) => {
      const cell = state.cells[cellId];
      if (!cell || cell.kind !== "agent" || cell.status === status) return {};
      return { cells: { ...state.cells, [cellId]: { ...cell, status } } };
    });
  }

  /** Hand edit of a markdown cell; finalized outputs become plain editable text (D7). */
  editMarkdownCell(cellId: string, text: string): void {
    this.#emit((state) => {
      const cell = state.cells[cellId];
      if (!cell || cell.kind !== "markdown" || cell.text === text) return {};
      return {
        cells: {
          ...state.cells,
          [cellId]: { ...cell, text, handEdited: true },
        },
      };
    });
  }

  setConfig(patch: Partial<NotebookConfigState>): void {
    this.#emit((state) => {
      const config = patchConfig(state.config, patch);
      return config === state.config ? {} : { config };
    });
  }

  // ---------- runs ----------

  /** A run starts: cell goes `running`, a fresh streaming buffer opens. */
  beginRun(cellId: string, runId: string, meta: BeginRunMeta = {}): void {
    const snapshot = this.getSnapshot();
    const existing = snapshot.cells[cellId];
    if (!existing || existing.kind !== "agent") {
      throw new Error(`NotebookModel.beginRun: unknown agent cell "${cellId}"`);
    }
    const title = runAgentTitle(undefined);
    const blocks: RunOutputBlock[] = (meta.notes ?? []).map((text) => ({
      kind: "note" as const,
      text,
    }));
    const run: RunState = {
      runId,
      cellId,
      phase: "streaming",
      seq: meta.seq ?? nextRunSeq(existing, snapshot.runs),
      startedAt: meta.startedAt ?? new Date().toISOString(),
      blocks,
      headerTree: deriveHeaderTree(runId, title, blocks),
      markdown: serializeRunMarkdown({
        title,
        blocks: draftBlocks(blocks),
        phase: "streaming",
      }),
      usage: {
        inputTokens: 0,
        outputTokens: 0,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
      },
      eventCount: 0,
    };
    if (meta.engine !== undefined) run.engine = meta.engine;
    if (meta.model !== undefined) run.model = meta.model;
    this.#emit((state) => {
      const cell = state.cells[cellId];
      if (!cell || cell.kind !== "agent") return {};
      return {
        runs: { ...state.runs, [runId]: run },
        cells: {
          ...state.cells,
          [cellId]: {
            ...cell,
            status: "running" as const,
            runIds: [...cell.runIds, runId],
          },
        },
        latestRunByCell: { ...state.latestRunByCell, [cellId]: runId },
      };
    });
  }

  /** Queue one contract event into the run's per-frame buffer. */
  applyEvent(runId: string, event: CellEvent): void {
    this.applyEvents(runId, [event]);
  }

  /** Queue contract events; applied together on the next animation frame. */
  applyEvents(runId: string, events: CellEvent[]): void {
    if (events.length === 0) return;
    const queue = this.#pending.get(runId);
    if (queue) queue.push(...events);
    else this.#pending.set(runId, [...events]);
    this.#scheduleFrame();
  }

  /** Apply all queued events NOW (one snapshot); used by cancel/exit paths and tests. */
  flushNow(): void {
    this.#frameHandle?.cancel();
    this.#frameHandle = null;
    this.#flushPending();
  }

  /**
   * Cancel a streaming run (task 4.3 drives it): queued events are applied
   * first so the partial output is complete, then the run finalizes with a
   * `cancelled` footer and the cell shows cancelled WITH its streamed text.
   */
  markRunCancelled(runId: string): void {
    this.flushNow();
    this.#emit((state) => {
      const run = state.runs[runId];
      if (!run || run.phase !== "streaming") return {};
      const cancelled = withDerivation(
        stampTerminal({ ...run, phase: "cancelled" as const }),
      );
      const targets: FinalizeTargets = {
        runs: { ...state.runs, [runId]: cancelled },
        cells: { ...state.cells },
        cellIds: [...state.cellIds],
      };
      finalizeRun(targets, cancelled, this.#idFactory);
      this.#applyTerminalCellStatus(targets, runId, "cancelled");
      return { ...targets, runHistoryVersion: state.runHistoryVersion + 1 };
    });
  }

  /**
   * The engine process exited without a contract run-end (kill, crash,
   * server restart): exit 0 completes the run, anything else fails it with a
   * structured ENGINE_EXIT error. Call AFTER feeding adapter.end() events.
   */
  markRunEndedFromExit(runId: string, code: number | null): void {
    if (code !== 0) {
      this.markRunFailed(runId, {
        code: "ENGINE_EXIT",
        message: `engine exited with code ${code ?? "null"}`,
      });
      return;
    }
    this.flushNow();
    this.#emit((state) => {
      const run = state.runs[runId];
      if (!run || run.phase !== "streaming") return {};
      const completed = withDerivation(
        stampTerminal({ ...run, phase: "completed" as const }),
      );
      const targets: FinalizeTargets = {
        runs: { ...state.runs, [runId]: completed },
        cells: { ...state.cells },
        cellIds: [...state.cellIds],
      };
      finalizeRun(targets, completed, this.#idFactory);
      this.#applyTerminalCellStatus(targets, runId, "done");
      return { ...targets, runHistoryVersion: state.runHistoryVersion + 1 };
    });
  }

  /**
   * Transport-level failure without an engine exit (channel error, dropped
   * connection that never reattached): fail the run with a structured error.
   * The `unknown_run` case is NOT this — the controller maps that to
   * setCellStatus("interrupted") keeping the sessionId (task 8.3).
   */
  markRunFailed(runId: string, error: EngineErrorDetail): void {
    this.flushNow();
    this.#emit((state) => {
      const run = state.runs[runId];
      if (!run || run.phase !== "streaming") return {};
      const failed = withDerivation(
        stampTerminal({ ...run, phase: "failed" as const, error }),
      );
      const targets: FinalizeTargets = {
        runs: { ...state.runs, [runId]: failed },
        cells: { ...state.cells },
        cellIds: [...state.cellIds],
      };
      finalizeRun(targets, failed, this.#idFactory);
      this.#applyTerminalCellStatus(targets, runId, "failed");
      return { ...targets, runHistoryVersion: state.runHistoryVersion + 1 };
    });
  }

  /**
   * Record a stranded run as interrupted (change add-notebook-run-history,
   * task 3.3): recovery found the document's live-run binding GONE
   * server-side, so the run's sidecar file joins the cell's persisted
   * history with outcome `interrupted` — closing the invariant that every
   * sidecar on disk is reachable from the document. Idempotent per run id
   * (a second open of an already-recorded document changes nothing).
   */
  recordInterruptedRun(cellId: string, runId: string): void {
    this.flushNow();
    this.#emit((state) => {
      const cell = state.cells[cellId];
      if (!cell || cell.kind !== "agent" || cell.runIds.includes(runId))
        return {};
      const existing = state.runs[runId];
      const run: RunState = existing
        ? stampTerminal({ ...existing, phase: "interrupted" as const })
        : {
            runId,
            cellId,
            phase: "interrupted" as const,
            seq: nextRunSeq(cell, state.runs),
            blocks: [],
            headerTree: [],
            markdown: "",
            usage: {
              inputTokens: 0,
              outputTokens: 0,
              cacheReadTokens: 0,
              cacheWriteTokens: 0,
            },
            eventCount: 0,
            endedAt: new Date().toISOString(),
          };
      return {
        runs: { ...state.runs, [runId]: run },
        cells: {
          ...state.cells,
          [cellId]: { ...cell, runIds: [...cell.runIds, runId] },
        },
        runHistoryVersion: state.runHistoryVersion + 1,
      };
    });
  }

  /**
   * Remove a recorded run (change add-notebook-run-history, task 5.2; UIUX.md
   * §2.4/§5.7 delete): drops the run state, the cell history entry, and the
   * materialized output cell that WAS this run's tab — the tab and its content
   * are the same record, so leaving the card behind would create an orphan the
   * UI can no longer reach.
   *
   * A hand-edited output is never destroyed (design D7): it is demoted to an
   * ordinary markdown cell (provenance cleared), so deleting a run keeps the
   * user's edit visible in the document. `dropOutputCell: false` keeps the
   * output cell as-is (used by importers/tests that own the grouping).
   */
  removeRun(
    cellId: string,
    runId: string,
    options: { dropOutputCell?: boolean } = {},
  ): void {
    this.#emit((state) => {
      const cell = state.cells[cellId];
      if (!cell || cell.kind !== "agent" || !cell.runIds.includes(runId))
        return {};
      const runs = { ...state.runs };
      const removed = runs[runId];
      delete runs[runId];
      const latestRunByCell = { ...state.latestRunByCell };
      if (latestRunByCell[cellId] === runId) delete latestRunByCell[cellId];

      const cells = { ...state.cells };
      let cellIds = state.cellIds;
      const outputId = removed?.finalizedCellId;
      if (options.dropOutputCell !== false && outputId !== undefined) {
        const output = cells[outputId];
        if (output !== undefined && output.kind === "markdown") {
          if (output.handEdited) {
            // Keep the edit: it is now a plain markdown cell in the document.
            const demoted: MarkdownCellState = {
              kind: "markdown",
              id: output.id,
              text: output.text,
              handEdited: true,
            };
            cells[outputId] = demoted;
          } else {
            delete cells[outputId];
            cellIds = cellIds.filter((id) => id !== outputId);
          }
        }
      }

      return {
        runs,
        cells: {
          ...cells,
          [cellId]: {
            ...cell,
            runIds: cell.runIds.filter((id) => id !== runId),
          },
        },
        cellIds: [...cellIds],
        latestRunByCell,
        runHistoryVersion: state.runHistoryVersion + 1,
      };
    });
  }

  /**
   * Mark (or clear, with `message` undefined) a history entry's file as
   * unavailable — set when lazy loading finds it gone (change
   * add-notebook-run-history, "Missing file degrades gracefully").
   */
  setRunUnavailable(entryPath: string, message?: string): void {
    this.#emit((state) => {
      const has = state.unavailableRuns[entryPath] !== undefined;
      if (message === undefined && !has) return {};
      if (message !== undefined && state.unavailableRuns[entryPath] === message)
        return {};
      const unavailableRuns = { ...state.unavailableRuns };
      if (message === undefined) delete unavailableRuns[entryPath];
      else unavailableRuns[entryPath] = message;
      return { unavailableRuns };
    });
  }

  // ---------- replay (change add-notebook-run-history, design D3) ----------

  /**
   * Open a view-only replay run from stored bytes (the RunReplayController
   * drives it). Replay runs are namespaced (`replay:` ids by the caller),
   * never touch cell.runIds / latestRunByCell / cell status, never finalize
   * a markdown cell, and never enter the persisted document.
   */
  beginReplay(cellId: string, replayId: string): void {
    const existing = this.getSnapshot().cells[cellId];
    if (!existing || existing.kind !== "agent") {
      throw new Error(
        `NotebookModel.beginReplay: unknown agent cell "${cellId}"`,
      );
    }
    this.#pending.delete(replayId);
    const title = runAgentTitle(undefined);
    const run: RunState = {
      runId: replayId,
      cellId,
      phase: "streaming",
      seq: 0,
      replay: true,
      blocks: [],
      headerTree: deriveHeaderTree(replayId, title, []),
      markdown: serializeRunMarkdown({ title, blocks: [], phase: "streaming" }),
      usage: {
        inputTokens: 0,
        outputTokens: 0,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
      },
      eventCount: 0,
    };
    this.#emit((state) => ({ runs: { ...state.runs, [replayId]: run } }));
  }

  /**
   * End a replay at end-of-bytes. A replay whose stream contained a run-end
   * event is already terminal and stays as recorded. Otherwise the run
   * settles into `settlePhase` — the RunReplayController passes the history
   * entry's RECORDED outcome (the truthful terminal state; real engines may
   * never emit a byte-level terminal event — the live run completed via the
   * process-exit path). Default `interrupted`: nothing records what happened.
   */
  endReplay(replayId: string, settlePhase: RunPhase = "interrupted"): void {
    this.flushNow();
    this.#emit((state) => {
      const run = state.runs[replayId];
      if (!run || run.replay !== true) return {};
      if (run.phase !== "streaming") return {}; // terminal via run-end event
      const phase =
        settlePhase === "streaming" ? ("interrupted" as const) : settlePhase;
      return {
        runs: { ...state.runs, [replayId]: withReplayFinal({ ...run, phase }) },
      };
    });
  }

  /** Drop a replay run's view state (close/delete); live runs are untouched. */
  removeReplay(replayId: string): void {
    this.#pending.delete(replayId);
    this.#emit((state) => {
      const run = state.runs[replayId];
      if (!run || run.replay !== true) return {};
      const runs = { ...state.runs };
      delete runs[replayId];
      return { runs };
    });
  }

  // ---------- internals ----------

  #emit(mutator: (state: NotebookSnapshot) => Partial<NotebookSnapshot>): void {
    this.#store.setState((state) => {
      const patch = mutator(state);
      // A no-op patch must not bump `version`: subscribers would re-render
      // for nothing (skill: no-op avoids a pointless render).
      if (Object.keys(patch).length === 0) return state;
      return { ...patch, version: state.version + 1 };
    });
  }

  #updateAgentCell(
    cellId: string,
    update: (cell: AgentCellState) => AgentCellState,
  ): void {
    this.#emit((state) => {
      const cell = state.cells[cellId];
      if (!cell || cell.kind !== "agent") return {};
      return { cells: { ...state.cells, [cellId]: update(cell) } };
    });
  }

  #applyTerminalCellStatus(
    targets: FinalizeTargets,
    runId: string,
    status: CellStatus,
  ): void {
    const run = targets.runs[runId];
    if (!run) return;
    const cell = targets.cells[run.cellId];
    if (cell && cell.kind === "agent")
      targets.cells[run.cellId] = { ...cell, status };
  }

  #scheduleFrame(): void {
    if (this.#frameHandle !== null) return;
    const callback = (): void => {
      this.#frameHandle = null;
      this.#flushPending();
    };
    const raf = globalThis.requestAnimationFrame;
    if (typeof raf === "function") {
      const id = raf(callback);
      this.#frameHandle = { cancel: () => globalThis.cancelAnimationFrame(id) };
    } else {
      const id = setTimeout(callback, FRAME_FALLBACK_MS);
      this.#frameHandle = { cancel: () => clearTimeout(id) };
    }
  }

  /** Fold queued events for the given runs (or all) into ONE snapshot. */
  #flushPending(runIds?: string[]): void {
    const entries: [string, CellEvent[]][] = [];
    if (runIds === undefined) {
      for (const entry of this.#pending) entries.push(entry);
      this.#pending.clear();
    } else {
      for (const runId of runIds) {
        const queued = this.#pending.get(runId);
        if (queued) {
          entries.push([runId, queued]);
          this.#pending.delete(runId);
        }
      }
    }
    if (entries.length === 0) return;

    this.#emit((state) => {
      const targets: FinalizeTargets = {
        runs: { ...state.runs },
        cells: { ...state.cells },
        cellIds: [...state.cellIds],
      };
      let changed = false;
      let historyChanged = false;
      for (const [runId, events] of entries) {
        const run = targets.runs[runId];
        if (!run) continue; // events for an unknown run: dropped defensively
        const wasStreaming = run.phase === "streaming";
        let next = run;
        for (const event of events) next = applyRunEvent(next, event);
        const reachedTerminal = wasStreaming && next.phase !== "streaming";
        if (reachedTerminal) next = stampTerminal(next);
        if (
          next.blocks !== run.blocks ||
          next.phase !== run.phase ||
          next.metadata !== run.metadata ||
          next.error !== run.error ||
          next.endedAt !== run.endedAt
        ) {
          // A replay reaching its terminal state derives the FINAL
          // serialization (footer + full record); it has no finalized cell.
          next =
            next.replay === true && next.phase !== "streaming"
              ? withReplayFinal(next)
              : withDerivation(next);
        }
        if (next !== run) {
          targets.runs[runId] = next;
          changed = true;
        }
        // Replay runs are view-only: no sessionId write-back, no cell status
        // transitions, no finalized-cell materialization, no history entry.
        if (next.replay === true) continue;
        if (reachedTerminal) historyChanged = true;
        // sessionId write-back + terminal cell status (coalesced frame)
        const cell = targets.cells[next.cellId];
        if (cell && cell.kind === "agent") {
          let updated = cell;
          if (next.metadata && cell.sessionId !== next.metadata.sessionId) {
            updated = { ...updated, sessionId: next.metadata.sessionId };
          }
          if (wasStreaming && next.phase === "completed")
            updated = { ...updated, status: "done" };
          else if (wasStreaming && next.phase === "failed")
            updated = { ...updated, status: "failed" };
          if (updated !== cell) {
            targets.cells[next.cellId] = updated;
            changed = true;
          }
        }
        // Task 4.2: run-end materializes the finalized markdown cell.
        if (
          wasStreaming &&
          next.phase !== "streaming" &&
          next.finalizedCellId === undefined
        ) {
          finalizeRun(targets, next, this.#idFactory);
          changed = true;
        }
      }
      if (!changed) return {};
      return historyChanged
        ? { ...targets, runHistoryVersion: state.runHistoryVersion + 1 }
        : targets;
    });
  }
}
