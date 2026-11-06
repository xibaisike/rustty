/**
 * Run finalization tests (task 4.2): on run-end the header tree serializes
 * to finalized markdown appended as a NEW markdown cell after its agent
 * cell; re-runs append new output and never touch existing finalized cells;
 * a simulated hand edit survives a subsequent run.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { DshHeadlessAdapter } from "../../src/engines/dsh-headless";
import { NotebookModel, type MarkdownCellState } from "../../src/models/NotebookModel";
import { fixtureBytes, type FixtureKey } from "../helpers/fixtures";

function fixtureEvents(key: FixtureKey) {
  const adapter = new DshHeadlessAdapter();
  return [...adapter.normalize(fixtureBytes(key)), ...adapter.end()];
}

function advanceFrame(): void {
  vi.advanceTimersByTime(20);
}

/** beginRun + full fixture replay + the single coalesced frame. */
function replayFixture(model: NotebookModel, cellId: string, runId: string, key: FixtureKey): void {
  model.beginRun(cellId, runId);
  model.applyEvents(runId, fixtureEvents(key));
  advanceFrame(); // run-end finalization lands in the SAME frame (one bump)
}

function outputCells(model: NotebookModel): MarkdownCellState[] {
  const snapshot = model.getSnapshot();
  return snapshot.cellIds
    .map((id) => snapshot.cells[id]!)
    .filter((cell): cell is MarkdownCellState => cell.kind === "markdown" && cell.finalizedFromRunId !== undefined);
}

function outputOfRun(model: NotebookModel, runId: string): MarkdownCellState {
  const cell = outputCells(model).find((c) => c.finalizedFromRunId === runId);
  expect(cell, `finalized cell for ${runId}`).toBeDefined();
  return cell!;
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("run finalization (task 4.2)", () => {
  it("a completed run materializes an output cell right after its agent cell", () => {
    const model = new NotebookModel();
    const agentId = model.insertAgentCell({ prompt: "list files, then reply ok" });
    const versionAfterBegin = (() => {
      model.beginRun(agentId, "r1");
      return model.getSnapshot().version;
    })();
    model.applyEvents("r1", fixtureEvents("successTools"));
    advanceFrame();
    // ONE coalesced frame applied events AND finalized (single version bump)
    expect(model.getSnapshot().version).toBe(versionAfterBegin + 1);

    const snapshot = model.getSnapshot();
    expect(snapshot.cellIds).toHaveLength(2);
    expect(snapshot.cellIds[0]).toBe(agentId);
    const out = snapshot.cells[snapshot.cellIds[1]!] as MarkdownCellState;
    expect(out.kind).toBe("markdown");
    expect(out.finalizedFromRunId).toBe("r1");
    expect(out.handEdited).toBe(false);
    // finalized markdown = serialized header tree with status footer
    expect(out.text.startsWith("# dsh-headless\n")).toBe(true);
    expect(out.text).toContain("> [tool: bash] call=toolu_e908160e1c4e46c2b09f77f2 status=error");
    expect(out.text).toContain("> [tool: glob] call=toolu_069f7c5fd557438daeb40d55 status=completed");
    expect(out.text).toContain("alpha.txt");
    expect(out.text).toContain("> **[thinking]**");
    expect(out.text).toContain(
      "*run: completed · engine: dsh-headless 0.2.1-rc.2 · session: session-befa5847-6805-4458-97fd-1ca7bc337250 · tokens: 1841 in / 202 out, cache +18176*",
    );
    expect(model.getSnapshot().runs["r1"]!.finalizedCellId).toBe(out.id);
  });

  it("re-runs APPEND a new output cell and never touch the previous one", () => {
    const model = new NotebookModel();
    const agentId = model.insertAgentCell();
    replayFixture(model, agentId, "r1", "successTools");
    const out1 = outputOfRun(model, "r1");
    const out1Text = out1.text;

    replayFixture(model, agentId, "r2", "successTools");
    const snapshot = model.getSnapshot();
    const outputs = outputCells(model);
    expect(outputs).toHaveLength(2);
    expect(snapshot.cellIds).toEqual([agentId, out1.id, outputs[1]!.id]); // chronological append after the agent cell
    // the first finalized cell is byte-identical AND reference-identical
    // (never re-serialized, never overwritten)
    expect(snapshot.cells[out1.id]).toBe(out1);
    expect((snapshot.cells[out1.id] as MarkdownCellState).text).toBe(out1Text);
    // identical fixture → identical finalized text (deterministic serialization)
    expect(outputs[1]!.text).toBe(out1Text);
    expect(model.getSnapshot().runs["r2"]!.finalizedCellId).toBe(outputs[1]!.id);
  });

  it("a simulated hand edit to a finalized cell survives a subsequent run", () => {
    const model = new NotebookModel();
    const agentId = model.insertAgentCell();
    replayFixture(model, agentId, "r1", "successTools");
    const out1 = outputOfRun(model, "r1");

    model.editMarkdownCell(out1.id, "# my own notes\n\nhand written");
    expect((model.getSnapshot().cells[out1.id] as MarkdownCellState).handEdited).toBe(true);

    replayFixture(model, agentId, "r2", "successTools");
    replayFixture(model, agentId, "r3", "successSimple");
    const snapshot = model.getSnapshot();
    // edit intact, new outputs appended AFTER it, in run order
    expect((snapshot.cells[out1.id] as MarkdownCellState).text).toBe("# my own notes\n\nhand written");
    expect(snapshot.cellIds[0]).toBe(agentId);
    expect(snapshot.cellIds[1]).toBe(out1.id);
    expect(outputOfRun(model, "r2").id).toBe(snapshot.cellIds[2]);
    expect(outputOfRun(model, "r3").id).toBe(snapshot.cellIds[3]);
    expect(outputOfRun(model, "r3").text).toContain("*run: completed ·");
  });

  it("inserts the output after the agent cell even with unrelated neighbors", () => {
    const model = new NotebookModel();
    const agentA = model.insertAgentCell();
    const unrelated = model.insertMarkdownCell({ text: "shopping list" });
    const agentB = model.insertAgentCell();
    replayFixture(model, agentA, "r1", "successSimple");
    expect(model.getSnapshot().cellIds).toEqual([agentA, outputOfRun(model, "r1").id, unrelated, agentB]);
  });

  it("a failed run finalizes with the structured error footer", () => {
    const model = new NotebookModel();
    const agentId = model.insertAgentCell();
    replayFixture(model, agentId, "r1", "errorAuth");
    const out = outputOfRun(model, "r1");
    expect(out.text).toContain("*run: failed · code: AUTH · message: Authentication Fails");
    expect(out.text).toContain("· engine: dsh-headless 0.2.1-rc.2 ·");
    expect(model.getSnapshot().runs["r1"]!.error).toMatchObject({ code: "AUTH", status: 401 });
    // the error fixture's empty final produces no message blocks
    expect(out.text).not.toContain("> **[thinking]**");
  });

  it("a cancelled run finalizes with a cancelled footer keeping the streamed text", () => {
    const model = new NotebookModel();
    const agentId = model.insertAgentCell();
    model.beginRun(agentId, "r1");
    model.applyEvents("r1", fixtureEvents("successTools").slice(0, 6)); // through first tool_result
    advanceFrame();
    model.markRunCancelled("r1");

    const out = outputOfRun(model, "r1");
    expect(out.text).toContain("*run: cancelled");
    expect(out.text).toContain("> [tool: bash] call=toolu_e908160e1c4e46c2b09f77f2 status=error"); // partial output kept
    expect(out.text).not.toContain("> [tool: glob]"); // never streamed
    // cancel is idempotent and post-terminal cancel is a no-op
    const outputsBefore = outputCells(model).length;
    model.markRunCancelled("r1");
    expect(outputCells(model)).toHaveLength(outputsBefore);
  });

  it("engine exit without run-end finalizes: non-zero fails, zero completes", () => {
    const model = new NotebookModel();
    const cellA = model.insertAgentCell();
    model.beginRun(cellA, "rA");
    model.applyEvents("rA", fixtureEvents("successTools").slice(0, 4)); // session + statuses + thinking
    advanceFrame();
    model.markRunEndedFromExit("rA", 137); // killed, no run-end event
    const outA = outputOfRun(model, "rA");
    expect(outA.text).toContain("*run: failed · code: ENGINE_EXIT · message: engine exited with code 137");
    expect(model.getSnapshot().runs["rA"]!.phase).toBe("failed");

    const cellB = model.insertAgentCell();
    model.beginRun(cellB, "rB");
    model.applyEvents("rB", [
      { type: "run-start", engine: "e", engineVersion: "1", sessionId: "s", cwd: "/w" },
      { type: "message-chunk", kind: "text", text: "partial" },
    ]);
    advanceFrame();
    model.markRunEndedFromExit("rB", 0);
    expect(outputOfRun(model, "rB").text).toContain("*run: completed ·");
    // exit reporting after a clean run-end is a no-op (controller always calls it)
    const cellC = model.insertAgentCell();
    replayFixture(model, cellC, "rC", "successSimple");
    const outputsBefore = outputCells(model).length;
    model.markRunEndedFromExit("rC", 0);
    expect(outputCells(model)).toHaveLength(outputsBefore);
  });

  it("finalization never fires twice for one run", () => {
    const model = new NotebookModel();
    const agentId = model.insertAgentCell();
    replayFixture(model, agentId, "r1", "successSimple");
    const events = fixtureEvents("successSimple");
    // a duplicated run-end tail (e.g. replay overlap) must not create a second cell
    model.applyEvents("r1", events.slice(-2));
    advanceFrame();
    expect(outputCells(model)).toHaveLength(1);
  });
});
