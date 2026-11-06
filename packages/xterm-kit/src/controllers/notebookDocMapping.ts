/**
 * NotebookDoc ↔ model mapping (change add-agent-notebook-mvp, task 8.1).
 *
 * Pure translation between the persisted document (persist/docCodec — the
 * codec owns the markdown format and the no-secrets structural guarantee)
 * and the model's hydration/snapshot shapes. Fidelity contract: cells keep
 * their ids, order, prompts/output text, refs, sessionIds, handEdited and
 * finalizedFromRunId; config round-trips with empty strings omitted (the
 * doc's optional fields) and restored via model defaults.
 *
 * Run-state reconciliation (design D7: run state doesn't live in the static
 * document, but provenance must):
 *  - ENCODE: an agent cell whose latest run is still streaming records
 *    `activeRunId` — the recovery hint task 8.3 reads on open (lead-approved
 *    optional frontmatter field; today's codec silently drops undeclared
 *    fields, so this is forward-compatible both ways). Terminal runs are
 *    represented by their finalized markdown cells (finalizedFromRunId) and
 *    the binding is cleared — clear-on-terminal-save.
 *  - DECODE: hydrated models get minimal TERMINAL run stubs so
 *    finalizedFromRunId provenance and @-ref resolution (which walks
 *    cell.runIds → runs[].finalizedCellId) keep working after reload. Stub
 *    attribution uses the insertion invariant "a finalized output cell sits
 *    in its agent cell's output group, directly after it" (model.finalizeRun
 *    guarantees this at save time; a user who drags an output away from its
 *    agent cell accepts ref-resolution degradation — documented MVP limit.
 *    Header trees/blocks are NOT re-derived from finalized markdown; the
 *    outline covers runs of the current session until a later re-derivation).
 */

import type {
  HydratedCell,
  HydratedRun,
  NotebookHydration,
  NotebookSnapshot,
} from "../models/NotebookModel";
import type { RunPhase } from "../models/outputTree";
import {
  NOTEBOOK_DOC_VERSION,
  type NotebookCellDoc,
  type NotebookConfigDoc,
  type NotebookDoc,
  type RunHistoryEntryDoc,
  type RunHistoryOutcome,
  runIdFromHistoryPath,
} from "../persist/docCodec";

/** A doc-recorded live-run binding (task 8.3 recovery input). */
export interface ActiveRunBinding {
  cellId: string;
  runId: string;
}

function nonEmpty(value: string | undefined): string | undefined {
  return value !== undefined && value.length > 0 ? value : undefined;
}

/** History outcome ↔ run phase (a bijection over terminal phases, D1). */
function phaseFromOutcome(outcome: RunHistoryOutcome | undefined): RunPhase {
  switch (outcome) {
    case "failed":
      return "failed";
    case "cancelled":
      return "cancelled";
    case "interrupted":
      return "interrupted";
    default:
      return "completed"; // "done" and hand-authored bare entries
  }
}

function outcomeFromPhase(phase: RunPhase): RunHistoryOutcome {
  switch (phase) {
    case "failed":
      return "failed";
    case "cancelled":
      return "cancelled";
    case "interrupted":
      return "interrupted";
    default:
      return "done";
  }
}

/** Snapshot (+ live bindings) → the document to encode. */
export function docFromSnapshot(snapshot: NotebookSnapshot): NotebookDoc {
  const config: NotebookConfigDoc = { engine: snapshot.config.engine };
  const model = nonEmpty(snapshot.config.model);
  const keyRef = nonEmpty(snapshot.config.keyRef);
  const contextBlock = nonEmpty(snapshot.config.contextBlock);
  const cwd = nonEmpty(snapshot.config.cwd);
  const theme = nonEmpty(snapshot.config.theme);
  if (model !== undefined) config.model = model;
  if (keyRef !== undefined) config.keyRef = keyRef;
  if (contextBlock !== undefined) config.contextBlock = contextBlock;
  if (cwd !== undefined) config.cwd = cwd;
  if (theme !== undefined) config.theme = theme;

  const cells: NotebookCellDoc[] = [];
  for (const cellId of snapshot.cellIds) {
    const cell = snapshot.cells[cellId];
    if (!cell) continue;
    if (cell.kind === "agent") {
      const docCell: NotebookCellDoc = {
        id: cell.id,
        kind: "agent",
        text: cell.prompt,
      };
      if (cell.title !== undefined) docCell.title = cell.title;
      if (cell.sessionId !== undefined) docCell.sessionId = cell.sessionId;
      if (cell.engine !== undefined) docCell.engine = cell.engine;
      if (cell.model !== undefined) docCell.model = cell.model;
      if (cell.cwd !== undefined) docCell.cwd = cell.cwd;
      if (cell.refs.length > 0) docCell.refs = [...cell.refs];
      // Live-run binding: only a STILL-STREAMING latest run is recorded
      // (clear-on-terminal-save: completed/failed/cancelled runs are
      // represented by their finalized markdown cells instead). Codec guard:
      // activeRunId is agent-cells-only in BOTH directions.
      const latestRunId = snapshot.latestRunByCell[cell.id];
      if (
        latestRunId !== undefined &&
        snapshot.runs[latestRunId]?.phase === "streaming"
      ) {
        docCell.activeRunId = latestRunId;
      }
      // Persisted run history (change add-notebook-run-history, design D1):
      // every terminal run in the cell's chronology records its sidecar
      // path + summary; streaming runs are excluded (the activeRunId binding
      // covers them) and replay runs never enter the document.
      const entries: RunHistoryEntryDoc[] = [];
      for (const runId of cell.runIds) {
        const run = snapshot.runs[runId];
        if (!run || run.replay === true || run.phase === "streaming") continue;
        const entry: RunHistoryEntryDoc = { path: `runs/${runId}.ndjson` };
        if (run.endedAt !== undefined) entry.endedAt = run.endedAt;
        entry.outcome = outcomeFromPhase(run.phase);
        // Tab meta (UIUX.md §2.4) rides the index: ordinal, start time,
        // engine/model captured at run start — so a restored tab strip renders
        // without touching a single sidecar.
        if (run.seq >= 1) entry.seq = run.seq;
        if (run.startedAt !== undefined) entry.startedAt = run.startedAt;
        const engine = run.metadata?.engine ?? run.engine;
        if (engine !== undefined) entry.engine = engine;
        if (run.model !== undefined) entry.model = run.model;
        entries.push(entry);
      }
      if (entries.length > 0) docCell.runs = entries;
      cells.push(docCell);
    } else if (cell.kind === "xterm") {
      // Terminal cells persist kind + display title only; scrollback is live
      // session state and NEVER enters the document (PRODUCT.md constraint).
      cells.push({ id: cell.id, kind: "xterm", text: cell.title });
    } else {
      const docCell: NotebookCellDoc = {
        id: cell.id,
        kind: "markdown",
        text: cell.text,
      };
      if (cell.handEdited) docCell.handEdited = true;
      if (cell.finalizedFromRunId !== undefined)
        docCell.finalizedFromRunId = cell.finalizedFromRunId;
      cells.push(docCell);
    }
  }
  return { version: NOTEBOOK_DOC_VERSION, config, cells };
}

/** Decoded document → model hydration (ids preserved, terminal run stubs). */
export function hydrationFromDoc(doc: NotebookDoc): NotebookHydration {
  const cells: HydratedCell[] = [];
  const runs: HydratedRun[] = [];
  let currentAgentId: string | undefined;
  const runIdsByAgent = new Map<string, string[]>();
  const stubsByRunId = new Map<string, HydratedRun>();

  for (const docCell of doc.cells) {
    if (docCell.kind === "agent") {
      const cell: HydratedCell = {
        kind: "agent",
        id: docCell.id,
        prompt: docCell.text,
        title: docCell.title,
        sessionId: docCell.sessionId,
        engine: docCell.engine,
        model: docCell.model,
        cwd: docCell.cwd,
        refs: docCell.refs ? [...docCell.refs] : [],
        runIds: [],
      };
      cells.push(cell);
      currentAgentId = docCell.id;
      runIdsByAgent.set(docCell.id, (cell as { runIds: string[] }).runIds);
      // Persisted run history (change add-notebook-run-history, task 3.1):
      // each entry becomes a minimal terminal stub — phase from outcome, no
      // blocks (content lazy-loads on demand, never at open) — so the cell's
      // run list, the finalized-output provenance merge below, and @-ref
      // resolution all work uniformly over historical and live runs.
      if (docCell.runs !== undefined) {
        for (const entry of docCell.runs) {
          const runId = runIdFromHistoryPath(entry.path);
          if (stubsByRunId.has(runId)) continue; // duplicate entry: first wins
          const stub: HydratedRun = {
            runId,
            cellId: docCell.id,
            phase: phaseFromOutcome(entry.outcome),
          };
          if (entry.endedAt !== undefined) stub.endedAt = entry.endedAt;
          if (entry.seq !== undefined) stub.seq = entry.seq;
          if (entry.startedAt !== undefined) stub.startedAt = entry.startedAt;
          if (entry.engine !== undefined) stub.engine = entry.engine;
          if (entry.model !== undefined) stub.model = entry.model;
          runs.push(stub);
          stubsByRunId.set(runId, stub);
          runIdsByAgent.get(docCell.id)!.push(runId);
        }
      }
    } else if (docCell.kind === "xterm") {
      // Kind + title only; a terminal cell does not break output-group
      // attribution (currentAgentId carries past it).
      const cell: HydratedCell = { kind: "xterm", id: docCell.id };
      if (docCell.text.length > 0)
        (cell as { title: string }).title = docCell.text;
      cells.push(cell);
    } else {
      cells.push({
        kind: "markdown",
        id: docCell.id,
        text: docCell.text,
        handEdited: docCell.handEdited ?? false,
        finalizedFromRunId: docCell.finalizedFromRunId,
      });
      // Output-group attribution: a finalized output directly following its
      // agent cell (possibly via that agent's earlier outputs) belongs to it.
      // A run already stubbed from the history index MERGES (the history
      // entry is authoritative for cell attribution); only pre-history
      // documents take the legacy create-and-append path.
      if (
        docCell.finalizedFromRunId !== undefined &&
        currentAgentId !== undefined
      ) {
        const runId = docCell.finalizedFromRunId;
        const existing = stubsByRunId.get(runId);
        if (existing) {
          existing.finalizedCellId = docCell.id;
        } else {
          const stub: HydratedRun = {
            runId,
            cellId: currentAgentId,
            phase: "completed",
            finalizedCellId: docCell.id,
          };
          runs.push(stub);
          stubsByRunId.set(runId, stub);
          runIdsByAgent.get(currentAgentId)?.push(runId);
        }
      }
    }
  }

  const config: NotebookHydration["config"] = { engine: doc.config.engine };
  if (doc.config.model !== undefined) config!.model = doc.config.model;
  if (doc.config.keyRef !== undefined) config!.keyRef = doc.config.keyRef;
  if (doc.config.contextBlock !== undefined)
    config!.contextBlock = doc.config.contextBlock;
  if (doc.config.cwd !== undefined) config!.cwd = doc.config.cwd;
  if (doc.config.theme !== undefined) config!.theme = doc.config.theme;

  return { config, cells, runs };
}

/**
 * Active-run bindings recorded in a decoded document (the codec's optional
 * agent-cell `activeRunId` field; a decode failure on that field is a
 * corrupt-doc path handled by decodeNotebookDoc itself — never silently
 * dropped here).
 */
export function activeBindingsFromDoc(doc: NotebookDoc): ActiveRunBinding[] {
  const bindings: ActiveRunBinding[] = [];
  for (const cell of doc.cells) {
    if (cell.kind !== "agent") continue;
    if (typeof cell.activeRunId === "string" && cell.activeRunId.length > 0) {
      bindings.push({ cellId: cell.id, runId: cell.activeRunId });
    }
  }
  return bindings;
}
