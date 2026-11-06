/**
 * NotebookController tests (task 4.3): composed prompt (context block +
 * resolved @-references + cell prompt), byte routing (sidecar VERBATIM
 * before normalize — D5), cancel semantics (kill + cancelled with partial
 * output), exit/error mapping, reconnecting seam, and cell passthroughs.
 * The run channel is the injected MockRunChannel (the real AgentChannel
 * arrives in task 7.1 against the same port).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { MockRunChannel } from "../../src/controllers/MockRunChannel";
import {
  NotebookController,
  type RunByteSink,
  type RunChannelPort,
  type RunHandle,
  refMarker,
} from "../../src/controllers/NotebookController";
import {
  type MarkdownCellState,
  NotebookModel,
} from "../../src/models/NotebookModel";
import { RawByteSidecar } from "../../src/persist/sidecar";
import {
  type FixtureKey,
  fixtureBytes,
  fixtureLines,
} from "../helpers/fixtures";

// ---------- helpers ----------

function concatBytes(chunks: Uint8Array[]): Uint8Array {
  let total = 0;
  for (const chunk of chunks) total += chunk.length;
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.length;
  }
  return merged;
}

/** ASCII-only byte builder (avoids the TextEncoder Node-realm gotcha). */
function asciiBytes(text: string): Uint8Array {
  const out = new Uint8Array(text.length);
  for (let index = 0; index < text.length; index += 1)
    out[index] = text.charCodeAt(index) & 0xff;
  return out;
}

function utf8(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

interface SidecarRecord {
  sidecar: RawByteSidecar;
  writes: Uint8Array[];
}

function setupHarness(config?: {
  contextBlock?: string;
  model?: string;
  keyRef?: string;
  skills?: () => readonly string[];
}) {
  const model = new NotebookModel({
    initialConfig: {
      cwd: "/ws/root",
      engine: "dsh-headless",
      contextBlock: config?.contextBlock ?? "",
      model: config?.model ?? "",
      keyRef: config?.keyRef ?? "",
    },
  });
  const channel = new MockRunChannel();
  const sidecars = new Map<string, SidecarRecord>();
  const createSidecar = (runId: string): RawByteSidecar => {
    const writes: Uint8Array[] = [];
    const sidecar = new RawByteSidecar({
      sink: {
        write: (chunk) => {
          writes.push(chunk);
        },
      },
      debounceMs: 1000,
      maxWaitMs: 60_000,
    });
    sidecars.set(runId, { sidecar, writes });
    return sidecar;
  };
  const controller = new NotebookController({
    model,
    channel,
    createSidecar,
    getEnabledSkills: config?.skills,
  });
  return { model, channel, controller, sidecars };
}

/** Drain pending microtasks (sidecar flush chains, kill exit frames). */
async function settle(): Promise<void> {
  await vi.advanceTimersByTimeAsync(0);
}

function advanceFrame(): void {
  vi.advanceTimersByTime(20);
}

function outputForRun(
  model: NotebookModel,
  runId: string,
): MarkdownCellState | undefined {
  const snapshot = model.getSnapshot();
  return Object.values(snapshot.cells).find(
    (cell): cell is MarkdownCellState =>
      cell.kind === "markdown" && cell.finalizedFromRunId === runId,
  );
}

function cellStatus(model: NotebookModel, cellId: string): string {
  const cell = model.getSnapshot().cells[cellId];
  expect(cell?.kind).toBe("agent");
  return (cell as { status: string }).status;
}

/** Run a full fixture through controller+channel to completion. */
async function runFixtureToCompletion(
  harness: ReturnType<typeof setupHarness>,
  cellId: string,
  key: FixtureKey,
): Promise<string> {
  const runId = await harness.controller.runCell(cellId);
  harness.channel.pumpChunked(runId, fixtureBytes(key), 64);
  advanceFrame();
  harness.channel.exit(runId, 0);
  await settle();
  return runId;
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

// ---------- prompt composition ----------

describe("NotebookController.composePrompt (task 4.3)", () => {
  it("composes context block + resolved @-references + cell prompt, in order", async () => {
    const harness = setupHarness({
      contextBlock: "CONTEXT: answer tersely.",
      model: "qwen3.8-max",
      keyRef: "deepseek",
    });
    const { model, controller, channel } = harness;
    const notesId = model.insertMarkdownCell({
      text: "PRIOR OUTPUT: alpha.txt beta.txt",
    });
    const cellId = model.insertAgentCell({
      prompt: "summarize the listing",
      refs: [notesId],
    });

    const composed = controller.composePrompt(cellId);
    const contextAt = composed.indexOf("CONTEXT: answer tersely.");
    const refAt = composed.indexOf(
      `${refMarker(notesId)}\nPRIOR OUTPUT: alpha.txt beta.txt`,
    );
    const promptAt = composed.indexOf("summarize the listing");
    expect(contextAt).toBe(0);
    expect(refAt).toBeGreaterThan(contextAt);
    expect(promptAt).toBeGreaterThan(refAt);

    // the run request carries exactly the composed prompt + config metadata
    await controller.runCell(cellId);
    const request = channel.lastRequest()!;
    expect(request).toStrictEqual({
      engine: "dsh-headless",
      cwd: "/ws/root",
      prompt: composed,
      model: "qwen3.8-max",
      keyRef: "deepseek",
    });
  });

  it("generates an isolated cell title using the configured engine", async () => {
    const harness = setupHarness({ model: "qwen3.8-max", keyRef: "deepseek" });
    const { model, controller, channel } = harness;
    const cellId = model.insertAgentCell({
      prompt: "Summarize the repository structure",
      sessionId: "existing-session",
    });

    const pendingTitle = controller.summarizeCellTitle(cellId);
    const start = channel.starts.at(-1)!;
    expect(start.request).toMatchObject({
      engine: "dsh-headless",
      model: "qwen3.8-max",
      keyRef: "deepseek",
      prompt: expect.stringContaining("Return only the title on one line"),
    });
    expect(start.request.sessionId).toBeUndefined();
    channel.pumpChunked(start.runId, fixtureBytes("successSimple"), 64);
    channel.exit(start.runId, 0);

    await expect(pendingTitle).resolves.toBe("ok");
    expect(model.getSnapshot().cells[cellId]).toMatchObject({
      kind: "agent",
      title: "ok",
      sessionId: "existing-session",
    });
  });

  it("resolves an agent-cell reference to its LATEST finalized output", async () => {
    const harness = setupHarness();
    const { model, controller } = harness;
    const producer = model.insertAgentCell({ prompt: "produce" });
    await runFixtureToCompletion(harness, producer, "successSimple");
    const consumer = model.insertAgentCell({
      prompt: "consume",
      refs: [producer],
    });
    const composed = controller.composePrompt(consumer);
    expect(composed).toContain(refMarker(producer));
    expect(composed).toContain("*run: completed ·"); // the finalized output, footer included
    expect(composed).toContain("ok"); // the fixture's answer text
  });

  it("skips unknown refs and refs without finalized output; empty context block is omitted", () => {
    const harness = setupHarness();
    const { model, controller } = harness;
    const barren = model.insertAgentCell({ prompt: "no output yet" });
    const cellId = model.insertAgentCell({
      prompt: "hello",
      refs: ["missing-cell", barren],
    });
    expect(controller.composePrompt(cellId)).toBe("hello");
    expect(() => controller.composePrompt("missing-cell")).toThrow(
      /unknown agent cell/,
    );
  });

  it("carries the cell's recorded sessionId for resume (design D6)", async () => {
    const harness = setupHarness();
    const { model, controller, channel } = harness;
    const preset = model.insertAgentCell({
      prompt: "p",
      sessionId: "session-preset",
    });
    await controller.runCell(preset);
    expect(channel.lastRequest()!.sessionId).toBe("session-preset");

    // after a completed run, the written-back session rides the next request
    const cellId = model.insertAgentCell({
      prompt: "list files, then reply ok",
    });
    await runFixtureToCompletion(harness, cellId, "successTools");
    const sessionFromRun = model.getSnapshot().cells[cellId] as {
      sessionId?: string;
    };
    expect(sessionFromRun.sessionId).toBe(
      "session-befa5847-6805-4458-97fd-1ca7bc337250",
    );
    await controller.runCell(cellId);
    expect(channel.lastRequest()!.sessionId).toBe(
      "session-befa5847-6805-4458-97fd-1ca7bc337250",
    );
  });
});

// ---------- byte routing / D5 discipline ----------

describe("NotebookController skills (change add-settings-dialog-sections, task 7.4)", () => {
  it("sends the device's enabled skill ids on the run request", async () => {
    const enabled: readonly string[] = ["project:.agents:alpha"];
    const harness = setupHarness({ skills: () => enabled });
    const cellId = harness.model.insertAgentCell({ prompt: "go" });

    await harness.controller.runCell(cellId);
    expect(harness.channel.lastRequest()!.skills).toEqual([
      "project:.agents:alpha",
    ]);
  });

  it("re-reads the ids per run, so a settings change applies to the next run", async () => {
    let enabled: readonly string[] = [];
    const harness = setupHarness({ skills: () => enabled });
    const first = harness.model.insertAgentCell({ prompt: "one" });
    const second = harness.model.insertAgentCell({ prompt: "two" });

    await harness.controller.runCell(first);
    expect(harness.channel.lastRequest()!.skills).toBeUndefined();

    enabled = ["user:.pi:beta", "project:.agents:alpha"];
    await harness.controller.runCell(second);
    expect(harness.channel.lastRequest()!.skills).toEqual([
      "user:.pi:beta",
      "project:.agents:alpha",
    ]);
  });

  it("omits the field entirely when no skills are enabled", async () => {
    const harness = setupHarness();
    const cellId = harness.model.insertAgentCell({ prompt: "go" });
    await harness.controller.runCell(cellId);
    expect("skills" in harness.channel.lastRequest()!).toBe(false);
  });
});

describe("NotebookController byte routing (task 4.3, D5 discipline)", () => {
  it("persists bytes VERBATIM (including malformed lines) before normalization", async () => {
    const harness = setupHarness();
    const { model, controller, channel, sidecars } = harness;
    const cellId = model.insertAgentCell({ prompt: "p" });
    const runId = await controller.runCell(cellId);

    const malformed = asciiBytes("{oops not json\n");
    const session = asciiBytes(
      '{"type":"session","sessionId":"s-1","cwd":"/w"}\n',
    );
    channel.pump(runId, malformed);
    channel.pump(runId, session);
    advanceFrame();

    // sidecar holds the received bytes exactly — malformed content included
    const record = sidecars.get(runId)!;
    expect(record.writes).toHaveLength(0); // debounce window: nothing persisted yet
    expect(record.sidecar.receivedLength).toBe(
      malformed.length + session.length,
    );
    expect(record.sidecar.persistedLength).toBeLessThanOrEqual(
      record.sidecar.receivedLength,
    );
    await record.sidecar.flush();
    expect(concatBytes(record.writes)).toEqual(
      concatBytes([malformed, session]),
    );

    // and the model saw the containment: raw-fallback block + run-start
    const run = model.getSnapshot().runs[runId]!;
    expect(run.blocks[0]).toMatchObject({
      kind: "raw",
      reason: "malformed-json",
    });
    expect(run.metadata?.sessionId).toBe("s-1");
  });

  it("full fixture run: sidecar byte-identical to the stream, run completes, output finalized", async () => {
    const harness = setupHarness();
    const { model, channel, sidecars } = harness;
    const cellId = model.insertAgentCell({
      prompt: "list files, then reply ok",
    });
    const bytes = fixtureBytes("successTools");
    const runId = await runFixtureToCompletion(harness, cellId, "successTools");

    expect(cellStatus(model, cellId)).toBe("done");
    const output = outputForRun(model, runId);
    expect(output?.text).toContain("*run: completed ·");
    const record = sidecars.get(runId)!;
    expect(concatBytes(record.writes)).toEqual(bytes);
    expect(record.sidecar.persistedLength).toBe(bytes.length);
    expect(record.sidecar.receivedLength).toBe(bytes.length);
    // the channel got the persisted-length provider (reconnect offset seam);
    // it is async (flush-first) per the runtime RunStreamOptions alignment
    const opts = channel.starts[0]!.opts;
    await expect(opts?.getPersistedLength?.()).resolves.toBe(bytes.length);
  });

  it("buffers bytes a misbehaving transport delivers before the handle resolves", async () => {
    const harness = setupHarness();
    const { model, controller } = harness;
    const eager: RunChannelPort = {
      startRun: async (_request, sink: RunByteSink): Promise<RunHandle> => {
        sink.onBytes(
          asciiBytes('{"type":"session","sessionId":"s-eager","cwd":"/w"}\n'),
        );
        return { runId: "eager-1", kill: async () => undefined };
      },
    };
    const eagerController = new NotebookController({ model, channel: eager });
    const cellId = model.insertAgentCell({ prompt: "p" });
    const runId = await eagerController.runCell(cellId);
    advanceFrame();
    expect(runId).toBe("eager-1");
    expect(model.getSnapshot().runs[runId]!.metadata?.sessionId).toBe(
      "s-eager",
    );
    void controller; // harness controller unused here but keeps setup symmetric
  });
});

// ---------- lifecycle: exit, cancel, errors, reconnecting ----------

describe("NotebookController run lifecycle (task 4.3)", () => {
  it("exit after turn_end but before final still completes via adapter.end()", async () => {
    const harness = setupHarness();
    const { model, controller, channel } = harness;
    const cellId = model.insertAgentCell({ prompt: "p" });
    const runId = await controller.runCell(cellId);
    // everything through turn_end, WITHOUT the final line
    const throughTurnEnd = utf8(
      fixtureLines("successTools").slice(0, 17).join("\n") + "\n",
    );
    channel.pumpChunked(runId, throughTurnEnd, 53);
    channel.exit(runId, 0);
    await settle();
    expect(cellStatus(model, cellId)).toBe("done");
    expect(outputForRun(model, runId)?.text).toContain("*run: completed ·");
  });

  it("exit without any terminal event: non-zero fails ENGINE_EXIT, zero completes", async () => {
    const harness = setupHarness();
    const { model, controller, channel } = harness;
    const cellA = model.insertAgentCell({ prompt: "p" });
    const runA = await controller.runCell(cellA);
    channel.pump(
      runA,
      asciiBytes('{"type":"session","sessionId":"sA","cwd":"/w"}\n'),
    );
    channel.exit(runA, 1);
    await settle();
    expect(cellStatus(model, cellA)).toBe("failed");
    expect(outputForRun(model, runA)?.text).toContain(
      "code: ENGINE_EXIT · message: engine exited with code 1",
    );

    const cellB = model.insertAgentCell({ prompt: "p" });
    const runB = await controller.runCell(cellB);
    channel.pump(
      runB,
      asciiBytes('{"type":"session","sessionId":"sB","cwd":"/w"}\n'),
    );
    channel.exit(runB, 0);
    await settle();
    expect(cellStatus(model, cellB)).toBe("done");
  });

  it("cancelRun kills, marks cancelled WITH streamed text, and finalizes partial output", async () => {
    const harness = setupHarness();
    const { model, controller, channel, sidecars } = harness;
    const cellId = model.insertAgentCell({ prompt: "p" });
    const runId = await controller.runCell(cellId);
    // stream through the first tool_result (first 6 lines of the tools fixture)
    const partial = utf8(
      fixtureLines("successTools").slice(0, 6).join("\n") + "\n",
    );
    channel.pumpChunked(runId, partial, 40);
    advanceFrame();

    await controller.cancelRun(cellId);
    expect(channel.wasKilled(runId)).toBe(true);
    expect(cellStatus(model, cellId)).toBe("cancelled");
    const output = outputForRun(model, runId);
    expect(output?.text).toContain("*run: cancelled");
    expect(output?.text).toContain(
      "> [tool: bash] call=toolu_e908160e1c4e46c2b09f77f2 status=error",
    );
    expect(output?.text).not.toContain("> [tool: glob]"); // never streamed
    // sidecar flushed on cancel: persisted === received === partial bytes
    // (expected rebuilt through the test-local concat: `partial` came from
    // TextEncoder = Node realm, writes are jsdom realm — the 3.3 gotcha)
    const record = sidecars.get(runId)!;
    expect(record.sidecar.persistedLength).toBe(partial.length);
    expect(concatBytes(record.writes)).toEqual(concatBytes([partial]));

    // the kill's async exit frame must NOT re-label the cancelled run
    await settle();
    expect(cellStatus(model, cellId)).toBe("cancelled");
    expect(outputForRun(model, runId)?.text).toContain("*run: cancelled");
    // late in-flight bytes still persist verbatim (offset validity) but stop normalizing
    const blocksBefore = model.getSnapshot().runs[runId]!.blocks.length;
    const late = asciiBytes('{"type":"text","text":"late"}\n');
    channel.pump(runId, late);
    await record.sidecar.flush();
    expect(record.sidecar.persistedLength).toBe(partial.length + late.length);
    expect(model.getSnapshot().runs[runId]!.blocks).toHaveLength(blocksBefore);
  });

  it("cancelRun on an idle cell is a no-op", async () => {
    const harness = setupHarness();
    const cellId = harness.model.insertAgentCell();
    await expect(harness.controller.cancelRun(cellId)).resolves.toBeUndefined();
    expect(cellStatus(harness.model, cellId)).toBe("idle");
  });

  it("maps typed unknown_run to interrupted, keeping the sessionId for resume", async () => {
    const harness = setupHarness();
    const { model, controller, channel } = harness;
    const cellId = model.insertAgentCell({ prompt: "p" });
    const runId = await controller.runCell(cellId);
    channel.pump(
      runId,
      asciiBytes('{"type":"session","sessionId":"s-keep","cwd":"/w"}\n'),
    );
    advanceFrame();
    channel.unknownRun(runId);
    await settle();
    expect(cellStatus(model, cellId)).toBe("interrupted");
    const cell = model.getSnapshot().cells[cellId] as { sessionId?: string };
    expect(cell.sessionId).toBe("s-keep"); // resume handle retained (task 8.3)
    expect(controller.activeRunFor(cellId)).toBeUndefined();
  });

  it("maps a generic channel error to failed with code CHANNEL", async () => {
    const harness = setupHarness();
    const { model, controller, channel } = harness;
    const cellId = model.insertAgentCell({ prompt: "p" });
    const runId = await controller.runCell(cellId);
    channel.fail(runId, new Error("ws dropped"));
    await settle();
    expect(cellStatus(model, cellId)).toBe("failed");
    expect(outputForRun(model, runId)?.text).toContain(
      "code: CHANNEL · message: ws dropped",
    );
  });

  it("maps connection state to reconnecting and back to running while streaming", async () => {
    const harness = setupHarness();
    const { model, controller, channel } = harness;
    const cellId = model.insertAgentCell({ prompt: "p" });
    const runId = await controller.runCell(cellId);
    channel.pump(
      runId,
      asciiBytes('{"type":"session","sessionId":"s-c","cwd":"/w"}\n'),
    );
    channel.connectionState(runId, "reconnecting");
    expect(cellStatus(model, cellId)).toBe("reconnecting");
    channel.connectionState(runId, "attached");
    expect(cellStatus(model, cellId)).toBe("running"); // run still streaming
    // after completion, a stale "attached" must not resurrect the status
    channel.pumpChunked(runId, fixtureBytes("successSimple"), 64);
    advanceFrame();
    channel.exit(runId, 0);
    await settle();
    expect(cellStatus(model, cellId)).toBe("done");
    channel.connectionState(runId, "attached"); // post-deactivation: ignored
    expect(cellStatus(model, cellId)).toBe("done");
  });

  it("startRun rejection leaves the cell idle with no run state", async () => {
    const harness = setupHarness();
    const { model } = harness;
    const refusing: RunChannelPort = {
      startRun: async () => {
        throw new Error("registry empty");
      },
    };
    const controller = new NotebookController({ model, channel: refusing });
    const cellId = model.insertAgentCell({ prompt: "p" });
    await expect(controller.runCell(cellId)).rejects.toThrow("registry empty");
    expect(cellStatus(model, cellId)).toBe("idle");
    expect(model.getSnapshot().cellIds).toEqual([cellId]); // no output cells materialized
  });

  it("rejects a second concurrent run on the same cell", async () => {
    const harness = setupHarness();
    const { model, controller } = harness;
    const cellId = model.insertAgentCell({ prompt: "p" });
    await controller.runCell(cellId);
    await expect(controller.runCell(cellId)).rejects.toThrow(
      /already has an active run/,
    );
  });
});

// ---------- cell management passthroughs ----------

describe("NotebookController cell management (task 4.3)", () => {
  it("insert/delete/move delegate to the model", () => {
    const harness = setupHarness();
    const { controller, model } = harness;
    const a = controller.insertCell("agent", { prompt: "A" });
    const m = controller.insertCell("markdown", { text: "M" });
    const b = controller.insertCell("agent", { prompt: "B" });
    expect(model.getSnapshot().cellIds).toEqual([a, m, b]);
    controller.moveCell(b, 0);
    expect(model.getSnapshot().cellIds).toEqual([b, a, m]);
    controller.deleteCell(m);
    expect(model.getSnapshot().cellIds).toEqual([b, a]);
  });
});
