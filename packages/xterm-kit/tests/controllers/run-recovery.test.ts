/**
 * Task 8.3 tests — interrupted-run recovery on document open.
 *
 * Covers the lead's reconciled semantics: activeRunId binding present +
 * listRuns shows the run GONE → cell `interrupted` keeping sessionId, and a
 * re-run request carries that sessionId (resume flag path); run ALIVE →
 * attachExistingRun replays the persisted sidecar and reattaches at exactly
 * the persisted offset (reconnecting badge); run EXITED while away → replay
 * tail + exit frame finalizes (spec scenario "The run finished while
 * disconnected"); listRuns failure never marks interrupted.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { MockRunChannel } from "../../src/controllers/MockRunChannel";
import { NotebookController } from "../../src/controllers/NotebookController";
import { docFromSnapshot } from "../../src/controllers/notebookDocMapping";
import { NotebookPersistence } from "../../src/controllers/NotebookPersistence";
import { recoverRunsOnOpen } from "../../src/controllers/runRecovery";
import { NotebookModel } from "../../src/models/NotebookModel";
import { encodeNotebookDoc } from "../../src/persist/docCodec";
import { InMemoryFileStorage } from "../../src/persist/fileStorage";
import { RawByteSidecar } from "../../src/persist/sidecar";
import { fixtureLines } from "../helpers/fixtures";

const DOC_PATH = "nb/notebook.md";
const SESSION = "session-6e3f86b2-0301-45dc-8ac7-a73279d95738";

function utf8Length(text: string): number {
  return new TextEncoder().encode(text).length;
}

/** First N fixture lines as sidecar seed text (what a pre-reload flush left). */
function seedText(lines: number): string {
  return fixtureLines("successTools").slice(0, lines).join("\n") + "\n";
}

function tailBytes(fromLine: number): Uint8Array {
  return new TextEncoder().encode(fixtureLines("successTools").slice(fromLine).join("\n") + "\n");
}

interface Harness {
  model: NotebookModel;
  channel: MockRunChannel;
  controller: NotebookController;
  storage: InMemoryFileStorage;
  seeds: Map<string, string | undefined>;
}

/** Storage holds a doc with one agent cell (sessionId + activeRunId binding). */
async function setupRecovery(options: {
  runState: "gone" | "running" | "exited" | "list-fails";
  seedLines?: number;
  prompt?: string;
}): Promise<Harness> {
  const storage = new InMemoryFileStorage();
  const docText = encodeNotebookDoc({
    version: 0,
    config: { engine: "dsh-headless", cwd: "/ws/root" },
    cells: [
      { id: "cell-1", kind: "agent", text: options.prompt ?? "list files, then reply ok", sessionId: SESSION, activeRunId: "run-1" },
    ],
  });
  await storage.writeText(DOC_PATH, docText);
  if (options.seedLines !== undefined) {
    await storage.writeText("nb/runs/run-1.ndjson", seedText(options.seedLines));
  }

  const model = new NotebookModel();
  const channel = new MockRunChannel();
  if (options.runState === "running") channel.declareRun("run-1", { state: "running" });
  if (options.runState === "exited") channel.declareRun("run-1", { state: "exited", exitCode: 0 });
  if (options.runState === "list-fails") {
    channel.listRuns = async () => {
      throw new Error("server unreachable");
    };
  }
  const seeds = new Map<string, string | undefined>();
  const controller = new NotebookController({
    model,
    channel,
    createSidecar: (runId, seed) => {
      seeds.set(runId, seed?.text);
      return new RawByteSidecar({ sink: { write: () => undefined } });
    },
  });
  const persistence = new NotebookPersistence({ model, storage, docPath: DOC_PATH });
  const opened = await persistence.open();
  expect(opened.existed).toBe(true);
  return { model, channel, controller, storage, seeds };
}

function statusOf(model: NotebookModel, cellId: string): string {
  const cell = model.getSnapshot().cells[cellId];
  expect(cell?.kind).toBe("agent");
  return (cell as { status: string }).status;
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("recoverRunsOnOpen — gone runs (task 8.3)", () => {
  it("marks the cell interrupted, KEEPS the sessionId, and a re-run carries it", async () => {
    const { model, channel, controller } = await setupRecovery({ runState: "gone" });
    expect(statusOf(model, "cell-1")).toBe("idle"); // hydrated default

    const outcomes = await recoverRunsOnOpen({
      model,
      controller,
      channel,
      storage: new InMemoryFileStorage(), // sidecar irrelevant when the run is gone
      docPath: DOC_PATH,
      bindings: [{ cellId: "cell-1", runId: "run-1" }],
    });
    expect(outcomes).toEqual([{ binding: { cellId: "cell-1", runId: "run-1" }, result: "interrupted" }]);
    expect(statusOf(model, "cell-1")).toBe("interrupted");
    const cell = model.getSnapshot().cells["cell-1"] as { sessionId?: string };
    expect(cell.sessionId).toBe(SESSION); // kept for the resuming re-run

    // add-notebook-run-history (task 3.3): the stranded run's sidecar path
    // lands in the cell's persisted history so the partial file on disk
    // stays reachable from the document (replayable, deletable).
    const recorded = model.getSnapshot();
    const agentCell = recorded.cells["cell-1"]!;
    expect(agentCell.kind === "agent" && agentCell.runIds).toContain("run-1");
    expect(recorded.runs["run-1"]!.phase).toBe("interrupted");
    const persisted = docFromSnapshot(recorded).cells[0]!;
    expect(persisted.runs).toHaveLength(1);
    expect(persisted.runs![0]!.path).toBe("runs/run-1.ndjson");
    expect(persisted.runs![0]!.outcome).toBe("interrupted");
    // Idempotent: recording again (e.g. a second open) changes nothing.
    model.recordInterruptedRun("cell-1", "run-1");
    expect(docFromSnapshot(model.getSnapshot()).cells[0]!.runs).toHaveLength(1);

    // the resume flag path: runCell sends the recorded sessionId
    await controller.runCell("cell-1");
    expect(channel.starts).toHaveLength(1);
    expect(channel.starts[0]!.request.sessionId).toBe(SESSION);
  });

  it("a listRuns failure never marks interrupted (cells stay as hydrated)", async () => {
    const { model, channel, controller, storage } = await setupRecovery({ runState: "list-fails" });
    const outcomes = await recoverRunsOnOpen({
      model,
      controller,
      channel,
      storage,
      docPath: DOC_PATH,
      bindings: [{ cellId: "cell-1", runId: "run-1" }],
    });
    expect(outcomes[0]!.result).toBe("list-failed");
    expect(outcomes[0]!.error).toContain("server unreachable");
    expect(statusOf(model, "cell-1")).toBe("idle");
  });

  it("bindings naming unknown cells are reported, not fatal", async () => {
    const { model, channel, controller, storage } = await setupRecovery({ runState: "running" });
    const outcomes = await recoverRunsOnOpen({
      model,
      controller,
      channel,
      storage,
      docPath: DOC_PATH,
      bindings: [{ cellId: "ghost", runId: "run-1" }],
    });
    expect(outcomes).toEqual([{ binding: { cellId: "ghost", runId: "run-1" }, result: "cell-missing" }]);
  });
});

describe("recoverRunsOnOpen — live and exited runs (task 8.3)", () => {
  it("run EXITED while away: replay-from-sidecar + attach finalizes the output", async () => {
    const { model, channel, controller, storage } = await setupRecovery({ runState: "exited", seedLines: 6 });
    const outcomes = await recoverRunsOnOpen({
      model,
      controller,
      channel,
      storage,
      docPath: DOC_PATH,
      bindings: [{ cellId: "cell-1", runId: "run-1" }],
    });
    expect(outcomes[0]!.result).toBe("attaching");
    // attach offset == the persisted sidecar's byte length (design D5)
    expect(channel.attaches).toHaveLength(1);
    expect(channel.attaches[0]!.sinceBytes).toBe(utf8Length(seedText(6)));
    // the seeded sidecar continues the file, never rewrites the seed
    expect(controller.activeRunFor("cell-1")).toBeDefined();

    // server replays the remaining log, then the exit frame
    channel.pumpChunked("run-1", tailBytes(6), 40);
    channel.exit("run-1", 0);
    vi.advanceTimersByTime(20);
    await vi.advanceTimersByTimeAsync(0);

    const snapshot = model.getSnapshot();
    expect(snapshot.runs["run-1"]!.phase).toBe("completed");
    expect(statusOf(model, "cell-1")).toBe("done");
    const outputId = snapshot.runs["run-1"]!.finalizedCellId;
    expect(outputId).toBeDefined();
    const output = snapshot.cells[outputId!] as { text: string };
    expect(output.text).toContain("*run: completed ·");
    expect(output.text).toContain("> [tool: glob] call=toolu_069f7c5fd557438daeb40d55 status=completed");
    // exactly ONE finalized cell — no duplication from seed+replay overlap
    const finalized = Object.values(snapshot.cells).filter(
      (cell) => cell.kind === "markdown" && cell.finalizedFromRunId !== undefined,
    );
    expect(finalized).toHaveLength(1);
    expect(snapshot.runs["run-1"]!.blocks.filter((block) => block.kind === "tool")).toHaveLength(2);
  });

  it("run STILL ALIVE: reconnecting badge, attached → running, streams to completion", async () => {
    const { model, channel, controller, storage } = await setupRecovery({ runState: "running", seedLines: 6 });
    const outcomes = await recoverRunsOnOpen({
      model,
      controller,
      channel,
      storage,
      docPath: DOC_PATH,
      bindings: [{ cellId: "cell-1", runId: "run-1" }],
    });
    expect(outcomes[0]!.result).toBe("attaching");
    expect(statusOf(model, "cell-1")).toBe("reconnecting"); // badge during catch-up

    channel.connectionState("run-1", "attached");
    expect(statusOf(model, "cell-1")).toBe("running");

    channel.pumpChunked("run-1", tailBytes(6), 40);
    channel.exit("run-1", 0);
    vi.advanceTimersByTime(20);
    await vi.advanceTimersByTimeAsync(0);
    expect(statusOf(model, "cell-1")).toBe("done");
    expect(model.getSnapshot().runs["run-1"]!.finalizedCellId).toBeDefined();
  });

  it("the attach's getPersistedLength provider reports seed + persisted (flush-first)", async () => {
    const { model, channel, controller, storage } = await setupRecovery({ runState: "running", seedLines: 6 });
    await recoverRunsOnOpen({
      model,
      controller,
      channel,
      storage,
      docPath: DOC_PATH,
      bindings: [{ cellId: "cell-1", runId: "run-1" }],
    });
    channel.pumpChunked("run-1", tailBytes(6), 40);
    channel.exit("run-1", 0);
    await vi.advanceTimersByTimeAsync(20);
    const provider = channel.attaches[0]!.opts?.getPersistedLength;
    expect(provider).toBeDefined();
    const offset = await provider!();
    expect(offset).toBe(utf8Length(seedText(6)) + utf8Length(new TextDecoder().decode(tailBytes(6))));
  });

  it("a full-log seed (run finished entirely while away) finalizes without live bytes", async () => {
    const { model, channel, controller, storage } = await setupRecovery({ runState: "exited", seedLines: 18 });
    await recoverRunsOnOpen({
      model,
      controller,
      channel,
      storage,
      docPath: DOC_PATH,
      bindings: [{ cellId: "cell-1", runId: "run-1" }],
    });
    // seed contained the whole log incl. run-end → finalized during replay
    expect(model.getSnapshot().runs["run-1"]!.phase).toBe("completed");
    expect(statusOf(model, "cell-1")).toBe("done");
    channel.exit("run-1", 0); // the server's immediate exit frame is a no-op then
    await vi.advanceTimersByTimeAsync(0);
    const finalized = Object.values(model.getSnapshot().cells).filter(
      (cell) => cell.kind === "markdown" && cell.finalizedFromRunId === "run-1",
    );
    expect(finalized).toHaveLength(1);
  });
});

describe("recoverRunsOnOpen — binding sources (task 8.3)", () => {
  it("doc-recorded bindings flow through persistence.open()", async () => {
    const storage = new InMemoryFileStorage();
    const model = new NotebookModel();
    const persistence = new NotebookPersistence({ model, storage, docPath: DOC_PATH });
    model.insertAgentCell({ prompt: "p", sessionId: SESSION });
    const cellId = model.getSnapshot().cellIds[0]!;
    model.beginRun(cellId, "run-9");
    await persistence.save(); // activeRunId encoded (streaming)
    const stored = (await storage.readText(DOC_PATH))!.content;
    expect(stored).toContain('activeRunId: "run-9"');

    const model2 = new NotebookModel();
    const persistence2 = new NotebookPersistence({ model: model2, storage, docPath: DOC_PATH });
    const opened = await persistence2.open();
    expect(opened.bindings).toEqual([{ cellId, runId: "run-9" }]);
    expect(opened.existed).toBe(true);
  });

  it("an invalid document surfaces the typed codec state without hydrating", async () => {
    const storage = new InMemoryFileStorage();
    await storage.writeText(DOC_PATH, "this is not a notebook document");
    const model = new NotebookModel();
    model.insertAgentCell({ prompt: "kept" });
    const persistence = new NotebookPersistence({ model, storage, docPath: DOC_PATH });
    const opened = await persistence.open();
    expect("invalidDocument" in opened && opened.invalidDocument).toBeTruthy();
    if ("invalidDocument" in opened) {
      expect(opened.invalidDocument.code).toBe("missing_frontmatter");
    }
    expect(model.getSnapshot().cellIds).toHaveLength(1); // model untouched
    expect(model.getSnapshot().cells["cell-1"]).toMatchObject({ prompt: "kept" });
  });
});
