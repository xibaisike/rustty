/**
 * Run deletion tests (change add-notebook-run-history, task 5.2, design D4):
 * file-first ordering (a failed delete leaves the document index untouched),
 * active-run protection, output-cell removal on delete (hand edits demoted,
 * never destroyed), replay eviction, and the truthfulness contract of the
 * persisted index.
 */
import { describe, expect, it } from "vitest";

import { MockRunChannel } from "../../src/controllers/MockRunChannel";
import { NotebookController } from "../../src/controllers/NotebookController";
import { docFromSnapshot } from "../../src/controllers/notebookDocMapping";
import { NotebookModel } from "../../src/models/NotebookModel";
import { DshHeadlessAdapter } from "../../src/engines/dsh-headless";
import { sidecarPathFor } from "../../src/persist/docCodec";
import { InMemoryFileStorage } from "../../src/persist/fileStorage";
import { fixtureBytes } from "../helpers/fixtures";

const DOC_PATH = "nb/notebook.md";

interface Harness {
  model: NotebookModel;
  controller: NotebookController;
  storage: InMemoryFileStorage;
  cellId: string;
  evicted: string[];
}

/** A model with one COMPLETED run (history entry + sidecar file on disk). */
async function harness(options: { wirePort?: boolean } = {}): Promise<Harness> {
  const storage = new InMemoryFileStorage();
  const model = new NotebookModel();
  const cellId = model.insertAgentCell({ prompt: "p" });
  model.beginRun(cellId, "run-1");
  const adapter = new DshHeadlessAdapter();
  model.applyEvents("run-1", [...adapter.normalize(fixtureBytes("successSimple")), ...adapter.end()]);
  model.flushNow();
  await storage.writeText(sidecarPathFor(DOC_PATH, "run-1"), "recorded bytes");

  const evicted: string[] = [];
  const controller = new NotebookController({
    model,
    channel: new MockRunChannel(),
    ...(options.wirePort === false
      ? {}
      : {
          deleteRunFile: (runId: string) => storage.deleteFile(sidecarPathFor(DOC_PATH, runId)),
          onRunDeleted: (runId: string) => {
            evicted.push(runId);
          },
        }),
  });
  return { model, controller, storage, cellId, evicted };
}

describe("NotebookController.deleteRun (task 5.2)", () => {
  it("deletes the file first, then the index entry (design D4 ordering)", async () => {
    const { model, controller, storage, cellId, evicted } = await harness();
    const finalizedCellId = model.getSnapshot().runs["run-1"]!.finalizedCellId!;
    const finalizedText = (model.getSnapshot().cells[finalizedCellId] as { text: string }).text;

    await controller.deleteRun(cellId, "run-1");

    // File gone, index entry gone, eviction hook fired.
    expect(await storage.readText("nb/runs/run-1.ndjson")).toBeNull();
    const state = model.getSnapshot();
    const cell = state.cells[cellId]!;
    expect(cell.kind === "agent" && cell.runIds).toEqual([]);
    expect(state.runs["run-1"]).toBeUndefined();
    expect(evicted).toEqual(["run-1"]);
    // The persisted document no longer lists the run.
    expect(docFromSnapshot(state).cells[0]!.runs).toBeUndefined();
    // The run's output cell IS the deleted tab's body: deleting the run removes
    // it from the document instead of leaving an unreachable orphan card
    // (UIUX.md §2.4/§5.7).
    expect(state.cells[finalizedCellId]).toBeUndefined();
    expect(state.cellIds).not.toContain(finalizedCellId);
    expect(finalizedText.length).toBeGreaterThan(0);
  });

  it("deleting a run with a HAND-EDITED output demotes it instead of destroying the edit", async () => {
    const { model, controller, cellId } = await harness();
    const finalizedCellId = model.getSnapshot().runs["run-1"]!.finalizedCellId!;
    model.editMarkdownCell(finalizedCellId, "# my own edit");

    await controller.deleteRun(cellId, "run-1");

    const state = model.getSnapshot();
    // The edit survives as a plain markdown cell, provenance cleared.
    expect(state.cells[finalizedCellId]).toMatchObject({
      kind: "markdown",
      text: "# my own edit",
      handEdited: true,
    });
    expect(state.cells[finalizedCellId]).not.toHaveProperty("finalizedFromRunId");
    expect(state.cellIds).toContain(finalizedCellId);
  });

  it("a failed file deletion leaves the index untouched and propagates", async () => {
    const { model, controller, cellId, evicted } = await harness();
    await controller.deleteRun(cellId, "run-1"); // baseline deletion works…
    // …now make the port fail for a second run
    const state = model.getSnapshot();
    expect(state.runHistoryVersion).toBeGreaterThan(0);

    // Rebuild with a failing port
    const storage = new InMemoryFileStorage();
    await storage.writeText("nb/runs/run-2.ndjson", "bytes");
    const model2 = new NotebookModel();
    const cell2 = model2.insertAgentCell({ prompt: "p" });
    model2.beginRun(cell2, "run-2");
    model2.markRunEndedFromExit("run-2", 0);
    const failing = new NotebookController({
      model: model2,
      channel: new MockRunChannel(),
      deleteRunFile: () => Promise.reject(new Error("permission denied")),
      onRunDeleted: () => {
        throw new Error("must not fire on failure");
      },
    });
    await expect(failing.deleteRun(cell2, "run-2")).rejects.toThrow("permission denied");
    const after = model2.getSnapshot();
    const cell = after.cells[cell2]!;
    expect(cell.kind === "agent" && cell.runIds).toEqual(["run-2"]); // entry kept
    expect(after.runs["run-2"]).toBeDefined();
    expect(docFromSnapshot(after).cells[0]!.runs).toHaveLength(1); // index truthful
    expect(evicted).toEqual(["run-1"]); // no eviction from the failing path
  });

  it("rejects deleting an ACTIVE run (cancel first)", async () => {
    const { model, controller, cellId } = await harness();
    await controller.runCell(cellId); // MockRunChannel: starts streaming
    const activeRunId = model.getSnapshot().latestRunByCell[cellId]!;
    await expect(controller.deleteRun(cellId, activeRunId)).rejects.toThrow(/active/);
    // and the history entry for the completed run is unaffected
    expect(docFromSnapshot(model.getSnapshot()).cells[0]!.runs).toHaveLength(1);
  });

  it("rejects unknown runs, replay ids, and an unwired port", async () => {
    const { model, controller, cellId } = await harness();
    await expect(controller.deleteRun(cellId, "run-nope")).rejects.toThrow(/no recorded run/);
    model.beginReplay(cellId, "replay:runs/run-1.ndjson");
    await expect(controller.deleteRun(cellId, "replay:runs/run-1.ndjson")).rejects.toThrow(
      /no recorded run/,
    );

    const unwired = await harness({ wirePort: false });
    await expect(unwired.controller.deleteRun(unwired.cellId, "run-1")).rejects.toThrow(
      /no deleteRunFile port/,
    );
  });

  it("deleting a run keeps the cell's OTHER history entries", async () => {
    const { model, controller, storage, cellId } = await harness();
    model.beginRun(cellId, "run-2");
    model.markRunCancelled("run-2");
    await storage.writeText(sidecarPathFor(DOC_PATH, "run-2"), "partial");

    await controller.deleteRun(cellId, "run-1");
    const doc = docFromSnapshot(model.getSnapshot());
    expect(doc.cells[0]!.runs).toHaveLength(1);
    expect(doc.cells[0]!.runs![0]!.path).toBe("runs/run-2.ndjson");
    expect(doc.cells[0]!.runs![0]!.outcome).toBe("cancelled");
    expect(await storage.readText("nb/runs/run-2.ndjson")).not.toBeNull();
  });
});
