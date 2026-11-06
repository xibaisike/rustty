/**
 * Run history state (change add-notebook-run-history, tasks 3.1/3.2):
 *  - hydration: document `runs` entries become per-cell terminal stubs
 *    (phase from outcome, endedAt summary), ordered before live runs, merged
 *    with legacy finalizedFromRunId attribution; resolveRefOutput resolves
 *    over the stubs;
 *  - terminal transitions: markRunEndedFromExit / markRunCancelled /
 *    markRunFailed and the run-end event path all append the entry (path +
 *    outcome + endedAt) visible through docFromSnapshot, and bump
 *    runHistoryVersion so persistence force-saves immediately;
 *  - recording is terminal-only: streaming runs never enter the index (the
 *    activeRunId binding covers them), and replay runs never do either.
 */
import { describe, expect, it, vi } from "vitest";

import { docFromSnapshot, hydrationFromDoc } from "../../src/controllers/notebookDocMapping";
import { NotebookPersistence } from "../../src/controllers/NotebookPersistence";
import { resolveRefOutput } from "../../src/controllers/NotebookController";
import { NotebookModel } from "../../src/models/NotebookModel";
import { DshHeadlessAdapter } from "../../src/engines/dsh-headless";
import {
  decodeNotebookDoc,
  encodeNotebookDoc,
  type NotebookDoc,
} from "../../src/persist/docCodec";
import { InMemoryFileStorage } from "../../src/persist/fileStorage";
import { fixtureBytes } from "../helpers/fixtures";

const DOC_PATH = "nb/notebook.md";

function docWithHistory(): NotebookDoc {
  return {
    version: 0,
    config: { engine: "dsh-headless" },
    cells: [
      {
        id: "cell-1",
        kind: "agent",
        text: "p",
        sessionId: "s-1",
        runs: [
          { path: "runs/run-1.ndjson", endedAt: "2026-10-26T07:12:03Z", outcome: "done" },
          { path: "runs/run-2.ndjson", outcome: "failed" },
          { path: "runs/hand.ndjson" }, // bare summary: defaults apply
        ],
      },
      { id: "cell-2", kind: "markdown", text: "# out one", finalizedFromRunId: "run-1" },
      { id: "cell-3", kind: "markdown", text: "# out legacy", finalizedFromRunId: "run-legacy" },
    ],
  };
}

describe("history hydration (task 3.1)", () => {
  it("hydrates document entries into ordered terminal stubs with summaries", () => {
    const model = new NotebookModel();
    model.hydrate(hydrationFromDoc(docWithHistory()));
    const state = model.getSnapshot();
    const cell = state.cells["cell-1"]!;
    expect(cell.kind).toBe("agent");
    if (cell.kind !== "agent") return;
    // Order: history entries in document order, then legacy attribution.
    expect(cell.runIds).toEqual(["run-1", "run-2", "hand", "run-legacy"]);

    const run1 = state.runs["run-1"]!;
    expect(run1.phase).toBe("completed");
    expect(run1.endedAt).toBe("2026-10-26T07:12:03Z");
    expect(run1.blocks).toEqual([]); // no content at open — lazy loading
    // finalizedFromRunId MERGED into the history stub (entry is authoritative).
    expect(run1.finalizedCellId).toBe("cell-2");

    expect(state.runs["run-2"]!.phase).toBe("failed");
    expect(state.runs["run-2"]!.endedAt).toBeUndefined();
    expect(state.runs["hand"]!.phase).toBe("completed"); // bare entry default
    // Legacy attribution (pre-history document shape) still creates stubs.
    expect(state.runs["run-legacy"]!.finalizedCellId).toBe("cell-3");
  });

  it("resolveRefOutput resolves over hydrated stubs", () => {
    const model = new NotebookModel();
    model.hydrate(hydrationFromDoc(docWithHistory()));
    // The walk scans cell-1's runIds LATEST-first: run-legacy (legacy
    // attribution) carries the most recent finalized output; run-1's
    // history-merged stub resolves too when it is the latest finalized one.
    expect(resolveRefOutput(model.getSnapshot(), "cell-1")).toBe("# out legacy");
    const withoutLegacy = docWithHistory();
    withoutLegacy.cells.pop();
    const fresh = new NotebookModel();
    fresh.hydrate(hydrationFromDoc(withoutLegacy));
    expect(resolveRefOutput(fresh.getSnapshot(), "cell-1")).toBe("# out one");
  });

  it("round-trips the history through the document (outcome/endedAt preserved)", () => {
    const model = new NotebookModel();
    model.hydrate(hydrationFromDoc(docWithHistory()));
    const encoded = encodeNotebookDoc(docFromSnapshot(model.getSnapshot()));
    const decoded = decodeNotebookDoc(encoded);
    const cell = decoded.cells[0]!;
    // Entries now carry the tab-strip meta (UIUX.md §2.4): the ordinal is
    // restored from chronology when the document did not record one.
    expect(cell.runs).toEqual([
      { path: "runs/run-1.ndjson", endedAt: "2026-10-26T07:12:03Z", outcome: "done", seq: 1 },
      { path: "runs/run-2.ndjson", outcome: "failed", seq: 2 },
      { path: "runs/hand.ndjson", outcome: "done", seq: 3 }, // bare entry normalized
      { path: "runs/run-legacy.ndjson", outcome: "done", seq: 4 }, // legacy stub indexed
    ]);
  });

  it("hydration does NOT bump runHistoryVersion (a restored index is not a mutation)", () => {
    const model = new NotebookModel();
    model.hydrate(hydrationFromDoc(docWithHistory()));
    expect(model.getSnapshot().runHistoryVersion).toBe(0);
  });
});

describe("terminal-state recording (task 3.2)", () => {
  it("run-end events append a done entry with endedAt and bump the history version", () => {
    const model = new NotebookModel();
    const cell = model.insertAgentCell({ prompt: "p" });
    model.beginRun(cell, "run-a");
    expect(model.getSnapshot().runHistoryVersion).toBe(0); // streaming: no entry

    const adapter = new DshHeadlessAdapter();
    const events = [...adapter.normalize(fixtureBytes("successSimple")), ...adapter.end()];
    model.applyEvents("run-a", events);
    model.flushNow();

    const state = model.getSnapshot();
    expect(state.runHistoryVersion).toBe(1);
    const run = state.runs["run-a"]!;
    expect(run.phase).toBe("completed");
    expect(typeof run.endedAt).toBe("string");

    const doc = docFromSnapshot(state);
    expect(doc.cells[0]!.runs).toEqual([
      expect.objectContaining({
        path: "runs/run-a.ndjson",
        endedAt: run.endedAt!,
        outcome: "done",
        seq: 1,
        engine: "dsh-headless",
      }),
    ]);
    expect(typeof doc.cells[0]!.runs![0]!.startedAt).toBe("string");
    // The streaming binding cleared (clear-on-terminal-save) in favor of the entry.
    expect(doc.cells[0]!.activeRunId).toBeUndefined();
  });

  it("cancel and fail record their own outcomes", () => {
    const model = new NotebookModel();
    const cell = model.insertAgentCell({ prompt: "p" });
    model.beginRun(cell, "run-c");
    model.markRunCancelled("run-c");
    model.beginRun(cell, "run-f");
    model.markRunFailed("run-f", { code: "ENGINE_EXIT", message: "engine exited with code 2" });

    const state = model.getSnapshot();
    expect(state.runHistoryVersion).toBe(2);
    const doc = docFromSnapshot(state);
    expect(doc.cells[0]!.runs).toEqual([
      expect.objectContaining({ path: "runs/run-c.ndjson", endedAt: state.runs["run-c"]!.endedAt!, outcome: "cancelled", seq: 1 }),
      expect.objectContaining({ path: "runs/run-f.ndjson", endedAt: state.runs["run-f"]!.endedAt!, outcome: "failed", seq: 2 }),
    ]);
  });

  it("history entries force an IMMEDIATE save on terminal transition", async () => {
    vi.useFakeTimers();
    try {
      const storage = new InMemoryFileStorage();
      const model = new NotebookModel();
      const persistence = new NotebookPersistence({
        model,
        storage,
        docPath: DOC_PATH,
        autoSaveDebounceMs: 10_000, // deliberately long: only the force path lands in time
        autoSaveMaxWaitMs: 20_000,
      });
      const cell = model.insertAgentCell({ prompt: "p" });
      await persistence.save(); // baseline
      persistence.startAutoSave();

      model.beginRun(cell, "run-h");
      const adapter = new DshHeadlessAdapter();
      model.applyEvents("run-h", [...adapter.normalize(fixtureBytes("successSimple")), ...adapter.end()]);
      model.flushNow();
      await vi.advanceTimersByTimeAsync(0); // the forced flush, not the debounce

      const text = (await storage.readText(DOC_PATH))!.content;
      expect(text).toContain('"path":"runs/run-h.ndjson"');
      expect(text).toContain('"outcome":"done"');
      persistence.dispose();
    } finally {
      vi.useRealTimers();
    }
  });

  it("replay runs never enter the document history", () => {
    const model = new NotebookModel();
    const cell = model.insertAgentCell({ prompt: "p" });
    model.beginReplay(cell, "replay:runs/run-a.ndjson");
    const adapter = new DshHeadlessAdapter();
    model.applyEvents("replay:runs/run-a.ndjson", [
      ...adapter.normalize(fixtureBytes("successSimple")),
      ...adapter.end(),
    ]);
    model.flushNow();

    const state = model.getSnapshot();
    expect(state.runHistoryVersion).toBe(0);
    const doc = docFromSnapshot(state);
    expect(doc.cells[0]!.runs).toBeUndefined();
    expect(doc.cells[0]!.activeRunId).toBeUndefined();
    const agentCell = state.cells[cell]!;
    if (agentCellKind(agentCell)) expect(agentCell.runIds).toEqual([]);
  });
});

function agentCellKind(cell: { kind: string }): cell is { kind: "agent"; runIds: string[] } {
  return cell.kind === "agent";
}
