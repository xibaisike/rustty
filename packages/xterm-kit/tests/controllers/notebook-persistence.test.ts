/**
 * Task 8.1 unit tests: model ↔ NotebookDoc mapping fidelity through the real
 * codec, open/save over the FileStorage port (InMemory binding), optimistic
 * concurrency with the approved last-writer-wins policy, and bounded-
 * debounce auto-save (including the activeRunId binding lifecycle).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resolveRefOutput } from "../../src/controllers/NotebookController";
import { NotebookPersistence } from "../../src/controllers/NotebookPersistence";
import {
  activeBindingsFromDoc,
  docFromSnapshot,
  hydrationFromDoc,
} from "../../src/controllers/notebookDocMapping";
import { DshHeadlessAdapter } from "../../src/engines/dsh-headless";
import {
  type MarkdownCellState,
  NotebookModel,
} from "../../src/models/NotebookModel";
import {
  decodeNotebookDoc,
  encodeNotebookDoc,
  type NotebookDoc,
} from "../../src/persist/docCodec";
import { InMemoryFileStorage } from "../../src/persist/fileStorage";
import { fixtureBytes } from "../helpers/fixtures";

const DOC_PATH = "nb/notebook.md";

function replayFixture(
  model: NotebookModel,
  cellId: string,
  runId: string,
): void {
  model.beginRun(cellId, runId);
  const adapter = new DshHeadlessAdapter();
  model.applyEvents(runId, [
    ...adapter.normalize(fixtureBytes("successSimple")),
    ...adapter.end(),
  ]);
  model.flushNow();
}

function outputCellOf(model: NotebookModel, runId: string): MarkdownCellState {
  const snapshot = model.getSnapshot();
  const cell = Object.values(snapshot.cells).find(
    (c): c is MarkdownCellState =>
      c.kind === "markdown" && c.finalizedFromRunId === runId,
  );
  expect(cell, `finalized cell for ${runId}`).toBeDefined();
  return cell!;
}

/** A rich, reload-relevant model state: config, refs, session, hand edit. */
function buildPopulatedModel(): {
  model: NotebookModel;
  ids: Record<string, string>;
} {
  const model = new NotebookModel({ initialConfig: { cwd: "/ws/root" } });
  model.setConfig({
    model: "qwen3.8-max",
    keyRef: "deepseek",
    contextBlock: "CONTEXT: terse.",
  });
  const notes = model.insertMarkdownCell({
    text: "# hand notes\n\n<!-- ttyx: not a marker -->",
  });
  const agent = model.insertAgentCell({ prompt: "list files, then reply ok" });
  model.setCellTitle(agent, "Repository overview");
  model.setCellRefs(agent, [notes]);
  replayFixture(model, agent, "r1");
  const output = outputCellOf(model, "r1");
  model.editMarkdownCell(output.id, "# edited output\n\n(hand edit survives)");
  model.insertAgentCell({ prompt: "follow-up", atIndex: undefined });
  model.moveCell(notes, 3); // exercise ordering
  return { model, ids: { notes, agent, output: output.id } };
}

describe("doc mapping fidelity (task 8.1)", () => {
  it("round-trips cells, order, sessionIds, refs, handEdited, finalized outputs, and config", () => {
    const { model, ids } = buildPopulatedModel();
    model.setCellModel(ids.agent, "sonnet-4.5");
    model.setCellCwd(ids.agent, "/ws/sub");
    const before = model.getSnapshot();

    const doc = docFromSnapshot(before);
    const text = encodeNotebookDoc(doc);
    const decoded = decodeNotebookDoc(text);
    const fresh = new NotebookModel();
    fresh.hydrate(hydrationFromDoc(decoded));
    const after = fresh.getSnapshot();

    expect(after.cellIds).toEqual(before.cellIds); // order preserved exactly
    expect(after.config).toEqual({
      engine: "dsh-headless",
      model: "qwen3.8-max",
      keyRef: "deepseek",
      contextBlock: "CONTEXT: terse.",
      cwd: "/ws/root",
      theme: "",
    });
    const agentBefore = before.cells[ids.agent]!;
    const agentAfter = after.cells[ids.agent]!;
    expect(agentAfter).toMatchObject({
      kind: "agent",
      prompt: "list files, then reply ok",
      title: "Repository overview",
      refs: [ids.notes],
      sessionId: "session-6e3f86b2-0301-45dc-8ac7-a73279d95738", // fixture write-back
      model: "sonnet-4.5",
      cwd: "/ws/sub",
      status: "idle", // run state is not doc state; recovery reconciles (8.3)
    });
    expect(agentBefore.kind).toBe("agent");
    const outputAfter = after.cells[ids.output] as MarkdownCellState;
    expect(outputAfter.text).toBe("# edited output\n\n(hand edit survives)");
    expect(outputAfter.handEdited).toBe(true);
    expect(outputAfter.finalizedFromRunId).toBe("r1");
    const notesAfter = after.cells[ids.notes] as MarkdownCellState;
    expect(notesAfter.text).toBe("# hand notes\n\n<!-- ttyx: not a marker -->");
    expect(notesAfter.handEdited).toBe(false);
  });

  it("hydrated run stubs keep @-ref resolution working after reload", () => {
    const { model, ids } = buildPopulatedModel();
    // second agent cell references the FIRST agent cell → resolves to its latest finalized output
    const snapshot = model.getSnapshot();
    const follower = snapshot.cellIds.find(
      (id) => id !== ids.agent && snapshot.cells[id]?.kind === "agent",
    )!;
    model.setCellRefs(follower, [ids.agent]);
    const doc = docFromSnapshot(model.getSnapshot());
    const fresh = new NotebookModel();
    fresh.hydrate(hydrationFromDoc(decodeNotebookDoc(encodeNotebookDoc(doc))));
    const freshSnapshot = fresh.getSnapshot();
    const agentAfter = freshSnapshot.cells[ids.agent]!;
    expect(agentAfter.kind === "agent" && agentAfter.runIds).toEqual(["r1"]); // stub attribution
    expect(freshSnapshot.runs["r1"]).toMatchObject({
      phase: "completed",
      finalizedCellId: ids.output,
      cellId: ids.agent,
    });
    // the follower's ref resolves through the stub to the hand-edited output
    expect(resolveRefOutput(freshSnapshot, ids.agent)).toBe(
      "# edited output\n\n(hand edit survives)",
    );
  });

  it("records activeRunId only for streaming runs and clears it on terminal save", () => {
    const model = new NotebookModel();
    const agent = model.insertAgentCell({ prompt: "p" });
    model.beginRun(agent, "run-live");
    const doc = docFromSnapshot(model.getSnapshot());
    const decoded = decodeNotebookDoc(encodeNotebookDoc(doc));
    expect(activeBindingsFromDoc(decoded)).toEqual([
      { cellId: agent, runId: "run-live" },
    ]);

    // terminal: binding cleared, finalized cell carries the provenance instead
    model.markRunEndedFromExit("run-live", 0);
    const after = decodeNotebookDoc(
      encodeNotebookDoc(docFromSnapshot(model.getSnapshot())),
    );
    expect(activeBindingsFromDoc(after)).toEqual([]);
    expect(
      after.cells.some(
        (c) => c.kind === "markdown" && c.finalizedFromRunId === "run-live",
      ),
    ).toBe(true);
  });

  it("mapping feeds the codec only declared fields (no smuggling surface)", () => {
    const { model } = buildPopulatedModel();
    const doc = docFromSnapshot(model.getSnapshot());
    for (const cell of doc.cells) {
      const allowed = [
        "id",
        "kind",
        "text",
        "title",
        "sessionId",
        "refs",
        "handEdited",
        "finalizedFromRunId",
        "activeRunId",
        "runs",
      ];
      for (const key of Object.keys(cell)) expect(allowed).toContain(key);
    }
    const allowedConfig = ["engine", "model", "keyRef", "contextBlock", "cwd"];
    for (const key of Object.keys(doc.config))
      expect(allowedConfig).toContain(key);
    expect(doc.version).toBe(0);
    const roundTripped: NotebookDoc = decodeNotebookDoc(encodeNotebookDoc(doc));
    expect(roundTripped).toEqual(doc);
  });
});

describe("NotebookPersistence open/save (task 8.1)", () => {
  it("open on a missing document leaves the model untouched", async () => {
    const storage = new InMemoryFileStorage();
    const model = new NotebookModel({ initialConfig: { cwd: "/ws" } });
    model.insertAgentCell({ prompt: "kept" });
    const persistence = new NotebookPersistence({
      model,
      storage,
      docPath: DOC_PATH,
    });
    const result = await persistence.open();
    expect(result).toEqual({ existed: false, bindings: [] });
    expect(model.getSnapshot().cellIds).toHaveLength(1);
    expect(persistence.version).toBeUndefined();
  });

  it("save → open round-trips through storage with version tracking", async () => {
    const storage = new InMemoryFileStorage();
    const { model } = buildPopulatedModel();
    const persistence = new NotebookPersistence({
      model,
      storage,
      docPath: DOC_PATH,
    });
    const first = await persistence.save();
    expect(first).toMatchObject({
      written: true,
      conflict: false,
      version: "1",
    });
    expect(storage.has(DOC_PATH)).toBe(true);

    // unchanged → no-op skip
    const second = await persistence.save();
    expect(second.written).toBe(false);

    // fresh stack opens the stored document
    const model2 = new NotebookModel();
    const persistence2 = new NotebookPersistence({
      model: model2,
      storage,
      docPath: DOC_PATH,
    });
    const opened = await persistence2.open();
    expect(opened.existed).toBe(true);
    expect(persistence2.version).toBe("1");
    expect(model2.getSnapshot().cellIds).toEqual(model.getSnapshot().cellIds);
  });

  it("409 file_changed → approved last-writer-wins republish + conflict accounting", async () => {
    const storage = new InMemoryFileStorage();
    const model = new NotebookModel();
    model.insertAgentCell({ prompt: "mine" });
    const conflicts: number[] = [];
    const persistence = new NotebookPersistence({
      model,
      storage,
      docPath: DOC_PATH,
      onConflict: (info) => conflicts.push(info.conflicts),
    });
    await persistence.save(); // version "1"
    // another tab moves the document on
    await storage.writeText(
      DOC_PATH,
      encodeNotebookDoc({ version: 0, config: { engine: "other" }, cells: [] }),
      "1",
    );
    model.insertMarkdownCell({ text: "tab-A change" });
    const result = await persistence.save();
    expect(result).toMatchObject({ written: true, conflict: true });
    expect(conflicts).toEqual([1]);
    expect(persistence.conflicts).toBe(1);
    // LWW: our content won, version refreshed for the next optimistic write
    const stored = await storage.readText(DOC_PATH);
    expect(stored!.content).toContain("tab-A change");
    const next = await persistence.save();
    expect(next.written).toBe(false); // lastSavedText in sync again
  });
});

describe("NotebookPersistence auto-save (task 8.1/8.2 policy)", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("saves doc-relevant changes on the debounce and skips streaming-only frames", async () => {
    const storage = new InMemoryFileStorage();
    const model = new NotebookModel();
    const persistence = new NotebookPersistence({
      model,
      storage,
      docPath: DOC_PATH,
      autoSaveDebounceMs: 100,
      autoSaveMaxWaitMs: 500,
    });
    await persistence.save(); // baseline (empty doc)
    persistence.startAutoSave();

    // doc-relevant: a new cell → debounced write
    const cell = model.insertAgentCell({ prompt: "hello" });
    await vi.advanceTimersByTimeAsync(50);
    expect((await storage.readText(DOC_PATH))!.content).not.toContain("hello");
    await vi.advanceTimersByTimeAsync(60);
    expect((await storage.readText(DOC_PATH))!.content).toContain("hello");

    // run start: binding (activeRunId) + sessionId write-back are doc-relevant
    model.beginRun(cell, "r1");
    const adapter = new DshHeadlessAdapter();
    const events = [
      ...adapter.normalize(fixtureBytes("successSimple")),
      ...adapter.end(),
    ];
    model.applyEvents("r1", events.slice(0, 1)); // run-start only
    model.flushNow();
    await vi.advanceTimersByTimeAsync(300); // binding + sessionId saves land
    const withBinding = (await storage.readText(DOC_PATH))!.content;
    expect(withBinding).toContain('"r1"');
    expect(withBinding).toContain("session-6e3f86b2");

    // streaming-only frames (status/message chunks): doc unchanged → the
    // encode-diff skips every write
    model.applyEvents("r1", events.slice(1, 5));
    for (let frame = 0; frame < 5; frame += 1) {
      await vi.advanceTimersByTimeAsync(50); // frames fire; doc unchanged
    }
    expect((await storage.readText(DOC_PATH))!.content).toBe(withBinding);

    // run-end finalization → doc changes (output cell + binding cleared) → saved
    model.applyEvents("r1", events.slice(5));
    model.flushNow();
    await vi.advanceTimersByTimeAsync(200);
    const finalText = (await storage.readText(DOC_PATH))!.content;
    expect(finalText).toContain("run: completed");
    expect(finalText).not.toContain("activeRunId");
    persistence.dispose();
  });

  it("the maxWait bound forces a save under continuous change", async () => {
    const storage = new InMemoryFileStorage();
    const model = new NotebookModel();
    const persistence = new NotebookPersistence({
      model,
      storage,
      docPath: DOC_PATH,
      autoSaveDebounceMs: 100,
      autoSaveMaxWaitMs: 250,
    });
    await persistence.save();
    persistence.startAutoSave();
    // dirty the doc, then keep resetting the debounce with further changes
    model.insertAgentCell({ prompt: "bound-check" });
    for (let tick = 0; tick < 7; tick += 1) {
      await vi.advanceTimersByTimeAsync(40); // < debounce: timer keeps resetting
      model.insertMarkdownCell({ text: `noise ${tick}` });
    }
    // the insert at t=280 (>= maxWait 250) must have forced a mid-stream write
    expect((await storage.readText(DOC_PATH))!.content).toContain(
      "bound-check",
    );
    persistence.dispose();
  });

  it("a new run forces an IMMEDIATE binding save (no debounce wait)", async () => {
    const storage = new InMemoryFileStorage();
    const model = new NotebookModel();
    const persistence = new NotebookPersistence({
      model,
      storage,
      docPath: DOC_PATH,
      autoSaveDebounceMs: 10_000, // deliberately long: only the force path can save in time
      autoSaveMaxWaitMs: 20_000,
    });
    await persistence.save(); // baseline doc
    persistence.startAutoSave();
    const cell = model.insertAgentCell({ prompt: "p" });
    await vi.advanceTimersByTimeAsync(0); // cell-insert autosave is debounce-bound...
    model.beginRun(cell, "run-force");
    await vi.advanceTimersByTimeAsync(0); // ...but the NEW RUN forces an immediate flush
    const text = (await storage.readText(DOC_PATH))!.content;
    expect(text).toContain('activeRunId: "run-force"');
    persistence.dispose();
  });

  it("flushAutoSave persists immediately (pagehide path)", async () => {
    const storage = new InMemoryFileStorage();
    const model = new NotebookModel();
    const persistence = new NotebookPersistence({
      model,
      storage,
      docPath: DOC_PATH,
    });
    persistence.startAutoSave();
    model.insertAgentCell({ prompt: "flush me" });
    await persistence.flushAutoSave();
    expect((await storage.readText(DOC_PATH))!.content).toContain("flush me");
    persistence.dispose();
  });
});
