/**
 * Run replay tests (change add-notebook-run-history, tasks 4.2/4.3):
 *  - GOLDEN equivalence: a replayed fixture renders byte-identical finalized
 *    markdown to the live-capture path (same adapter, same pipeline);
 *  - progressive replay: slices land across pacing ticks (the "visually
 *    running" effect), skip-to-end settles immediately;
 *  - corrupt stored lines render as raw-fallback without aborting;
 *  - session cache: one fetch across repeated opens; evictions behave;
 *  - missing files mark the entry unavailable instead of throwing.
 */
import { describe, expect, it } from "vitest";

import { RunReplayController, replayIdFor } from "../../src/controllers/runReplay";
import { NotebookModel } from "../../src/models/NotebookModel";
import { DshHeadlessAdapter } from "../../src/engines/dsh-headless";
import { InMemoryFileStorage } from "../../src/persist/fileStorage";
import { fixtureBytes, fixtureText } from "../helpers/fixtures";

const DOC_PATH = "nb/notebook.md";
const ENTRY = "runs/run-1.ndjson";

/** Manual pacing gate: each returned promise blocks until drain() releases it. */
function manualClock() {
  const gates: Array<() => void> = [];
  return {
    gates,
    nextSlice: () =>
      new Promise<void>((resolve) => {
        gates.push(resolve);
      }),
    async drain(settled: () => boolean): Promise<void> {
      for (let guard = 0; guard < 10_000 && !settled(); guard += 1) {
        while (gates.length > 0) gates.shift()!();
        await Promise.resolve();
      }
    },
  };
}

async function storageWith(content: string | Uint8Array, path = `nb/${ENTRY}`): Promise<InMemoryFileStorage> {
  const storage = new InMemoryFileStorage();
  await storage.writeText(path, typeof content === "string" ? content : new TextDecoder().decode(content));
  return storage;
}

describe("RunReplayController", () => {
  it("GOLDEN: replayed finalized markdown equals the live-capture rendering", async () => {
    // Live path: run the fixture through the model as a real run.
    const live = new NotebookModel();
    const liveCell = live.insertAgentCell({ prompt: "p" });
    live.beginRun(liveCell, "run-1");
    const liveAdapter = new DshHeadlessAdapter();
    live.applyEvents("run-1", [...liveAdapter.normalize(fixtureBytes("successTools")), ...liveAdapter.end()]);
    live.flushNow();
    const liveRun = live.getSnapshot().runs["run-1"]!;
    const finalizedCellId = liveRun.finalizedCellId!;
    const liveText = (live.getSnapshot().cells[finalizedCellId] as { text: string }).text;

    // Replay path: same bytes from storage through the replay controller.
    const model = new NotebookModel();
    const cell = model.insertAgentCell({ prompt: "p" });
    const storage = await storageWith(fixtureText("successTools"));
    const replay = new RunReplayController({
      model,
      storage,
      docPath: DOC_PATH,
      nextSlice: () => Promise.resolve(),
    });
    const replayId = await replay.openReplay(cell, ENTRY);
    expect(replayId).toBe(replayIdFor(ENTRY));
    model.flushNow();

    const replayed = model.getSnapshot().runs[replayId!]!;
    expect(replayed.phase).toBe("completed");
    expect(replayed.markdown).toBe(liveText); // byte-identical, footer included
    // Replay isolation: no finalized cell, no history entry, no cell flip.
    expect(replayed.replay).toBe(true);
    expect(replayed.finalizedCellId).toBeUndefined();
    expect(model.getSnapshot().cellIds).toEqual([cell]);
    expect(model.getSnapshot().runHistoryVersion).toBe(0);
    const agent = model.getSnapshot().cells[cell]!;
    expect(agent.kind === "agent" && agent.runIds).toEqual([]);
    expect(agent.kind === "agent" && agent.status).toBe("idle");
    expect(agent.kind === "agent" && agent.sessionId).toBeUndefined(); // no write-back
  });

  it("replays progressively across pacing ticks, then settles", async () => {
    const model = new NotebookModel();
    const cell = model.insertAgentCell({ prompt: "p" });
    const storage = await storageWith(fixtureText("successTools"));
    const clock = manualClock();
    const replay = new RunReplayController({
      model,
      storage,
      docPath: DOC_PATH,
      sliceBytes: 64, // force many slices
      nextSlice: clock.nextSlice,
    });

    let settled = false;
    const opening = replay.openReplay(cell, ENTRY).then((id) => {
      settled = true;
      return id;
    });
    // Let the first slice land, then observe a mid-replay streaming state.
    while (clock.gates.length === 0) await Promise.resolve();
    model.flushNow();
    const mid = model.getSnapshot().runs[replayIdFor(ENTRY)]!;
    expect(mid.phase).toBe("streaming");
    expect(mid.markdown.length).toBeGreaterThan(0);

    await clock.drain(() => settled);
    await opening;
    model.flushNow();
    const done = model.getSnapshot().runs[replayIdFor(ENTRY)]!;
    expect(done.phase).toBe("completed");
    expect(done.markdown.length).toBeGreaterThan(mid.markdown.length);
  });

  it("skipReplay feeds the remainder in one pass (skip-to-end)", async () => {
    const model = new NotebookModel();
    const cell = model.insertAgentCell({ prompt: "p" });
    const storage = await storageWith(fixtureText("successSimple"));
    const clock = manualClock();
    const replay = new RunReplayController({
      model,
      storage,
      docPath: DOC_PATH,
      sliceBytes: 32,
      nextSlice: clock.nextSlice,
    });

    let settled = false;
    const opening = replay.openReplay(cell, ENTRY).then(() => {
      settled = true;
    });
    while (clock.gates.length === 0) await Promise.resolve();
    replay.skipReplay(replayIdFor(ENTRY));
    // No more pacing waits: a microtask drain settles the whole drive.
    for (let i = 0; i < 10 && !settled; i += 1) await Promise.resolve();
    expect(settled).toBe(true);
    await opening;
    model.flushNow();
    expect(model.getSnapshot().runs[replayIdFor(ENTRY)]!.phase).toBe("completed");
  });

  it("renders corrupt stored lines as raw-fallback and keeps going", async () => {
    const corrupted = `${fixtureText("successSimple")}{not json at all\n`;
    const model = new NotebookModel();
    const cell = model.insertAgentCell({ prompt: "p" });
    const storage = await storageWith(corrupted);
    const replay = new RunReplayController({
      model,
      storage,
      docPath: DOC_PATH,
      nextSlice: () => Promise.resolve(),
    });
    const replayId = await replay.openReplay(cell, ENTRY);
    model.flushNow();
    const run = model.getSnapshot().runs[replayId!]!;
    expect(run.phase).toBe("completed"); // the fixture's own run-end still lands
    const raw = run.blocks.find((block) => block.kind === "raw");
    expect(raw).toBeDefined();
    expect(run.markdown).toContain("[raw: malformed-json]");
  });

  it("caches loaded bytes: re-opening never refetches (one fetch per session)", async () => {
    const model = new NotebookModel();
    const cell = model.insertAgentCell({ prompt: "p" });
    const inner = await storageWith(fixtureText("successSimple"));
    let reads = 0;
    const storage: InMemoryFileStorage = new Proxy(inner, {
      get(target, prop, receiver) {
        const value = Reflect.get(target, prop, receiver) as unknown;
        if (prop === "readText") {
          return async (path: string) => {
            reads += 1;
            return (value as InMemoryFileStorage["readText"]).call(target, path);
          };
        }
        return typeof value === "function" ? (value as CallableFunction).bind(target) : value;
      },
    });
    const replay = new RunReplayController({
      model,
      storage,
      docPath: DOC_PATH,
      nextSlice: () => Promise.resolve(),
    });

    await replay.openReplay(cell, ENTRY);
    expect(reads).toBe(1);
    replay.closeReplay(replayIdFor(ENTRY));
    expect(model.getSnapshot().runs[replayIdFor(ENTRY)]).toBeUndefined();
    await replay.openReplay(cell, ENTRY);
    expect(reads).toBe(1); // cache hit — no refetch
    model.flushNow();
    expect(model.getSnapshot().runs[replayIdFor(ENTRY)]!.phase).toBe("completed");
  });

  it("marks a missing file's entry unavailable and stays usable", async () => {
    const model = new NotebookModel();
    const cell = model.insertAgentCell({ prompt: "p" });
    const storage = new InMemoryFileStorage(); // nothing on disk
    const replay = new RunReplayController({
      model,
      storage,
      docPath: DOC_PATH,
      nextSlice: () => Promise.resolve(),
    });
    const result = await replay.openReplay(cell, "runs/gone.ndjson");
    expect(result).toBeUndefined();
    expect(model.getSnapshot().unavailableRuns["runs/gone.ndjson"]).toBeDefined();
    expect(model.getSnapshot().runs[replayIdFor("runs/gone.ndjson")]).toBeUndefined();
    // The rest of the history stays usable: another entry replays fine.
    await storage.writeText(`nb/${ENTRY}`, fixtureText("successSimple"));
    const ok = await replay.openReplay(cell, ENTRY);
    expect(ok).toBe(replayIdFor(ENTRY));
  });

  it("settles at the history entry's RECORDED outcome when the bytes lack a terminal event", async () => {
    // Real engines may never emit a byte-level run-end (the live run
    // completes via the process-exit path); the doc-recorded outcome is the
    // truth. Simulate: a file with only run-start + a message, and a
    // recorded history entry with outcome "done".
    const model = new NotebookModel();
    const cell = model.insertAgentCell({ prompt: "p" });
    const partial = '{"type":"session","sessionId":"s-1","cwd":"/ws"}\n{"type":"text","text":"partial answer"}\n';
    const storage = await storageWith(partial, "nb/runs/run-partial.ndjson");
    // The recorded history entry (terminal stub) for the same run id.
    model.recordInterruptedRun(cell, "run-partial"); // phase interrupted…
    const replay = new RunReplayController({
      model,
      storage,
      docPath: DOC_PATH,
      nextSlice: () => Promise.resolve(),
    });
    const replayId = await replay.openReplay(cell, "runs/run-partial.ndjson");
    model.flushNow();
    // …settles at the recorded phase (interrupted), NOT a guessed completion.
    expect(model.getSnapshot().runs[replayId!]!.phase).toBe("interrupted");
    expect(model.getSnapshot().runs[replayId!]!.markdown).toContain("run: interrupted");

    // A completed entry settles its replay as completed.
    const model2 = new NotebookModel();
    const cell2 = model2.insertAgentCell({ prompt: "p" });
    model2.beginRun(cell2, "run-done");
    model2.markRunEndedFromExit("run-done", 0); // history entry: outcome done
    const storage2 = await storageWith(partial, "nb/runs/run-done.ndjson");
    const replay2 = new RunReplayController({
      model: model2,
      storage: storage2,
      docPath: DOC_PATH,
      nextSlice: () => Promise.resolve(),
    });
    const replayId2 = await replay2.openReplay(cell2, "runs/run-done.ndjson");
    model2.flushNow();
    expect(model2.getSnapshot().runs[replayId2!]!.phase).toBe("completed");
    expect(model2.getSnapshot().runs[replayId2!]!.markdown).toContain("run: completed");
  });

  it("evictRun drops the cache (re-open refetches) and evictAll clears everything", async () => {
    const model = new NotebookModel();
    const cell = model.insertAgentCell({ prompt: "p" });
    const inner = await storageWith(fixtureText("successSimple"));
    let reads = 0;
    const original = inner.readText.bind(inner);
    inner.readText = async (path: string) => {
      reads += 1;
      return original(path);
    };
    const replay = new RunReplayController({
      model,
      storage: inner,
      docPath: DOC_PATH,
      nextSlice: () => Promise.resolve(),
    });

    await replay.openReplay(cell, ENTRY);
    expect(reads).toBe(1);
    replay.evictRun("run-1"); // deletion path: cache + replay state gone
    expect(model.getSnapshot().runs[replayIdFor(ENTRY)]).toBeUndefined();
    await replay.openReplay(cell, ENTRY);
    expect(reads).toBe(2); // refetched after eviction

    await replay.openReplay(cell, "runs/run-2.ndjson").catch(() => undefined);
    replay.evictAll();
    const state = model.getSnapshot();
    expect(Object.keys(state.runs).filter((id) => id.startsWith("replay:"))).toEqual([]);
  });
});
