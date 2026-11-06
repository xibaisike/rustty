/**
 * Run-output grouping + per-run meta in the model (UIUX.md §2.4/§2.3):
 *  - every terminal run still persists its finalized markdown cell (the
 *    durable markdown artifact), but the VIEW hides those cells and renders
 *    them as run tabs — so the model must keep them glued to their chat cell;
 *  - beginRun stamps a stable ordinal + captured engine/model/startedAt;
 *  - hydration restores that tab meta from the document index;
 *  - delete removes the tab's body (hand edits are demoted, never destroyed);
 *  - deleting a chat cell takes its hidden output cells with it.
 */
import { describe, expect, it } from "vitest";

import {
  DEFAULT_NOTEBOOK_CONFIG,
  NotebookModel,
  isRunOutputCell,
} from "../../src/models/NotebookModel";
import { docFromSnapshot, hydrationFromDoc } from "../../src/controllers/notebookDocMapping";
import { decodeNotebookDoc, encodeNotebookDoc } from "../../src/persist/docCodec";

function completedRun(model: NotebookModel, cellId: string, runId: string): void {
  model.beginRun(cellId, runId, { engine: "dsh-headless", model: "sonnet" });
  model.markRunEndedFromExit(runId, 0);
}

describe("per-run meta (UIUX.md §2.4 tab meta)", () => {
  it("stamps a stable ordinal, start time and captured engine/model", () => {
    const model = new NotebookModel();
    const cellId = model.insertAgentCell({ prompt: "p" });
    model.beginRun(cellId, "run-1", { engine: "dsh-headless", model: "sonnet" });
    model.markRunEndedFromExit("run-1", 0);
    model.beginRun(cellId, "run-2", { engine: "other", model: "opus" });

    const state = model.getSnapshot();
    expect(state.runs["run-1"]!.seq).toBe(1);
    expect(state.runs["run-2"]!.seq).toBe(2);
    expect(typeof state.runs["run-1"]!.startedAt).toBe("string");
    expect(state.runs["run-2"]!.engine).toBe("other");
    expect(state.runs["run-2"]!.model).toBe("opus");
  });

  it("persists the meta in the document index and restores it on open", () => {
    const model = new NotebookModel();
    const cellId = model.insertAgentCell({ prompt: "p" });
    completedRun(model, cellId, "run-1");
    const run = model.getSnapshot().runs["run-1"]!;
    const doc = docFromSnapshot(model.getSnapshot());
    expect(doc.cells[0]!.runs![0]).toMatchObject({
      path: "runs/run-1.ndjson",
      outcome: "done",
      seq: 1,
      engine: "dsh-headless",
      model: "sonnet",
    });

    const decoded = decodeNotebookDoc(encodeNotebookDoc(doc));
    const hydrated = hydrationFromDoc(decoded);
    expect(hydrated.runs![0]).toMatchObject({
      runId: "run-1",
      seq: 1,
      engine: "dsh-headless",
      model: "sonnet",
      startedAt: run.startedAt,
      endedAt: run.endedAt,
    });
    // Round-trip is byte-stable.
    const re = new NotebookModel();
    re.hydrate(hydrated);
    expect(encodeNotebookDoc(docFromSnapshot(re.getSnapshot()))).toBe(encodeNotebookDoc(doc));
  });
});

describe("hidden run-output cells stay attached to their chat cell", () => {
  it("finalizes a markdown cell per terminal run and hides it via isRunOutputCell", () => {
    const model = new NotebookModel();
    const cellId = model.insertAgentCell({ prompt: "p" });
    completedRun(model, cellId, "run-1");
    completedRun(model, cellId, "run-2");
    const state = model.getSnapshot();
    const outputIds = state.cellIds.filter((id) => isRunOutputCell(state.cells[id]));
    expect(outputIds).toHaveLength(2);
    expect(state.cellIds[0]).toBe(cellId);
    // Adjacency invariant the document codec's decode attribution relies on.
    expect(outputIds).toEqual([state.cellIds[1], state.cellIds[2]]);
  });

  it("dragging the chat cell keeps its output cells directly after it", () => {
    const model = new NotebookModel();
    const agent = model.insertAgentCell({ prompt: "p" });
    const other = model.insertMarkdownCell({ text: "note" });
    completedRun(model, agent, "run-1");
    // Move the chat cell past the note (model index 2 = the note's index as
    // the view maps a drop): its hidden output must follow it.
    model.moveCell(agent, 2);
    const state = model.getSnapshot();
    expect(state.cellIds).toEqual([other, agent, state.runs["run-1"]!.finalizedCellId]);
  });

  it("deleting a chat cell removes its output cells with it", () => {
    const model = new NotebookModel();
    const agent = model.insertAgentCell({ prompt: "p" });
    completedRun(model, agent, "run-1");
    const outputId = model.getSnapshot().runs["run-1"]!.finalizedCellId!;
    model.deleteCell(agent);
    const state = model.getSnapshot();
    expect(state.cells[agent]).toBeUndefined();
    expect(state.cells[outputId]).toBeUndefined();
    expect(state.cellIds).toEqual([]);
    expect(state.runs["run-1"]).toBeUndefined();
  });

  it("removeRun defaults to dropping the output cell, and keeps a hand edit", () => {
    const model = new NotebookModel();
    const cellId = model.insertAgentCell({ prompt: "p" });
    completedRun(model, cellId, "run-1");
    completedRun(model, cellId, "run-2");
    const state = model.getSnapshot();
    const firstOutput = state.runs["run-1"]!.finalizedCellId!;
    const secondOutput = state.runs["run-2"]!.finalizedCellId!;

    model.removeRun(cellId, "run-1");
    const afterFirst = model.getSnapshot();
    expect(afterFirst.cells[firstOutput]).toBeUndefined();
    expect(afterFirst.cellIds).not.toContain(firstOutput);
    // Sibling run untouched.
    expect(afterFirst.cells[secondOutput]).toBeDefined();

    model.editMarkdownCell(secondOutput, "# edited by hand");
    model.removeRun(cellId, "run-2");
    const afterSecond = model.getSnapshot();
    expect(afterSecond.cells[secondOutput]).toMatchObject({ kind: "markdown", text: "# edited by hand", handEdited: true });
    expect(afterSecond.cells[secondOutput]).not.toHaveProperty("finalizedFromRunId");
    expect(afterSecond.cellIds).toContain(secondOutput);
  });

  it("config.theme round-trips through the document", () => {
    const model = new NotebookModel({ initialConfig: { ...DEFAULT_NOTEBOOK_CONFIG, theme: "dark" } });
    model.insertAgentCell({ prompt: "p" });
    const doc = docFromSnapshot(model.getSnapshot());
    expect(doc.config.theme).toBe("dark");
    const decoded = decodeNotebookDoc(encodeNotebookDoc(doc));
    expect(decoded.config.theme).toBe("dark");
  });

  it("per-cell engine overrides persist", () => {
    const model = new NotebookModel();
    const cellId = model.insertAgentCell({ prompt: "p" });
    model.setCellEngine(cellId, "other-engine");
    const doc = docFromSnapshot(model.getSnapshot());
    expect(doc.cells[0]!.engine).toBe("other-engine");
    const re = new NotebookModel();
    re.hydrate(hydrationFromDoc(decodeNotebookDoc(encodeNotebookDoc(doc))));
    const cell = re.getSnapshot().cells[cellId]!;
    expect(cell.kind === "agent" && cell.engine).toBe("other-engine");
  });
});
