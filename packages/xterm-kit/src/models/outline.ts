/**
 * Outline derivation (UIUX.md §5.6 outline rail, §5.1 status pills in the
 * rail, §2.3/§5.4 attention badge).
 *
 * The rail is "a map of the finished document, not a file tree": runs of one
 * chat cell nest under that cell's entry (matching the tab strip's order,
 * oldest → newest), and each run's existing header tree (agent / subagent /
 * tool sections) nests under its run entry. Document order is the snapshot's
 * cell order; a run's header tree only exists for runs derived in THIS
 * session — a hydrated/historical run keeps its run entry and shows no tree
 * (its body is not re-derived from bytes until the tab is replayed).
 *
 * PURE snapshot → entries. The view adds only view state (relative time,
 * waiting dots, active-run marking); all hierarchy data lives here so the
 * model is testable without a DOM.
 */
import type { ToolCallStatus } from "../contract/index";
import type { CellState, NotebookSnapshot } from "./NotebookModel";
import type { HeaderNode } from "./outputTree";
import { buildRunTabs, type RunOutcome } from "./runTabs";

/** Every node kind the rail can render — the view keys weight/mono on this. */
export type OutlineKind = "cell" | "run" | "agent" | "subagent" | "tool";

export interface OutlineEntry {
  /** DOM anchor id to scroll to (`cell-<cellId>`, `cell-output-<cellId>`, header ids). */
  id: string;
  label: string;
  /** 1 = cell, 2 = run tab, 3+ = the run's header tree. */
  level: number;
  kind: OutlineKind;
  cellId: string;
  /** Absent on the cell entry (a cell is not a run). */
  runId?: string;
  /** Run entries: stable per-cell ordinal (`run <n>`, oldest = 1). */
  ordinal?: number;
  /** Run entries: the tab strip's outcome word. */
  outcome?: RunOutcome;
  /** Run entries: tab meta for the hover title (the view formats it). */
  startedAt?: string;
  endedAt?: string;
  /** Run entries: true when the sidecar is gone (provisional/dashed, §5.7). */
  unavailable?: boolean;
  /** Tool entries carry the latest known status for the outline pill. */
  status?: ToolCallStatus;
}

/** Label shown for a chat cell with no meaningful prompt text. */
export const UNTITLED_CELL_LABEL = "Untitled chat cell";

/** The rail's cell label budget: a map caption, not the prompt. */
export const CELL_LABEL_MAX_CHARS = 32;

/** DOM anchor of a chat cell's prompt card (UIUX.md §2.3). */
export function cellAnchorId(cellId: string): string {
  return `cell-${cellId}`;
}

/** DOM anchor of a chat cell's single output block (contract with the tab strip). */
export function runBlockAnchorId(cellId: string): string {
  return `cell-output-${cellId}`;
}

/**
 * The cell's first meaningful line, `#` stripped, shortened to the rail's
 * budget. Prompt text is user prose: whitespace collapses so a pasted block
 * still reads as one caption.
 */
function firstMeaningfulLine(text: string): string {
  for (const rawLine of text.split(/\r?\n/)) {
    const stripped = rawLine
      .trim()
      .replace(/^#{1,6}(?:\s+|$)/, "") // a markdown heading written into a prompt
      .replace(/^>\s?/, "") // a quoted line
      .trim();
    if (stripped !== "") return stripped.replace(/\s+/g, " ");
  }
  return "";
}

/** Shorten to the rail budget, counting code points (never split a surrogate pair). */
function shortenLabel(label: string): string {
  const codePoints = Array.from(label);
  if (codePoints.length <= CELL_LABEL_MAX_CHARS) return label;
  return `${codePoints.slice(0, CELL_LABEL_MAX_CHARS - 1).join("")}…`;
}

/**
 * The rail's label for a cell: its first meaningful line, or the untitled
 * fallback. Chat prompts and hand-authored markdown both route through here
 * (only chat cells contribute entries today; keeping it general makes the
 * helper usable by the `@` menu's cell labels too).
 */
export function cellLabelOf(cell: CellState | undefined): string {
  if (cell === undefined) return UNTITLED_CELL_LABEL;
  const source =
    cell.kind === "agent"
      ? (cell.title ?? cell.prompt)
      : cell.kind === "markdown"
        ? cell.text
        : cell.title;
  const line = firstMeaningfulLine(source);
  return line === "" ? UNTITLED_CELL_LABEL : shortenLabel(line);
}

/** Flatten a run's header tree into the rail, offset below the run entry. */
function pushHeaderNode(
  node: HeaderNode,
  cellId: string,
  runId: string,
  level: number,
  entries: OutlineEntry[],
): void {
  if (node.kind === "agent") {
    entries.push({
      id: node.id,
      label: node.title,
      level,
      kind: "agent",
      cellId,
      runId,
    });
  } else if (node.kind === "subagent") {
    entries.push({
      id: node.id,
      label: node.title,
      level,
      kind: "subagent",
      cellId,
      runId,
    });
  } else {
    const entry: OutlineEntry = {
      id: node.id,
      label: node.title,
      level,
      kind: "tool",
      cellId,
      runId,
    };
    if (node.status !== undefined) entry.status = node.status;
    entries.push(entry);
  }
  if (node.kind !== "tool") {
    for (const child of node.children)
      pushHeaderNode(child, cellId, runId, level + 1, entries);
  }
}

/** `run <n> · <outcome>` — the one label the run entry carries. */
export function runEntryLabel(ordinal: number, outcome: RunOutcome): string {
  return `run ${ordinal} · ${outcome}`;
}

/**
 * The rail's full hierarchy in document order:
 *   cell entry (level 1) → one run entry per tab (level 2) → that run's
 *   header tree (agent at level 3, subagent/tool below).
 *
 * Chat cells with no runs contribute nothing: the rail maps the runs that
 * exist, not the cells that might run later (hence the one-sentence empty
 * state). Markdown/terminal cells contribute nothing (no run tabs today).
 */
export function deriveOutline(snapshot: NotebookSnapshot): OutlineEntry[] {
  const entries: OutlineEntry[] = [];
  for (const cellId of snapshot.cellIds) {
    const cell = snapshot.cells[cellId];
    if (cell?.kind !== "agent") continue;
    const tabs = buildRunTabs(snapshot, cellId);
    if (tabs.length === 0) continue;
    entries.push({
      id: cellAnchorId(cellId),
      label: cellLabelOf(cell),
      level: 1,
      kind: "cell",
      cellId,
    });
    for (const tab of tabs) {
      const entry: OutlineEntry = {
        id: runBlockAnchorId(cellId),
        label: runEntryLabel(tab.ordinal, tab.outcome),
        level: 2,
        kind: "run",
        cellId,
        runId: tab.runId,
        ordinal: tab.ordinal,
        outcome: tab.outcome,
      };
      if (tab.startedAt !== undefined) entry.startedAt = tab.startedAt;
      if (tab.endedAt !== undefined) entry.endedAt = tab.endedAt;
      if (tab.unavailable !== undefined) entry.unavailable = true;
      entries.push(entry);
      // Hydrated/historical runs have no re-derived header tree: the run entry
      // is the whole record until the tab is replayed (§5.6/§5.7).
      const run = snapshot.runs[tab.runId];
      if (run === undefined) continue;
      for (const node of run.headerTree)
        pushHeaderNode(node, cellId, tab.runId, 3, entries);
    }
  }
  return entries;
}
