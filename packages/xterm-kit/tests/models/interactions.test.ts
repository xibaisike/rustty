/**
 * Interactions + xterm cells (notebook redesign round): the contract's
 * question/permission events fold into pending blocks, model resolution
 * records the decision where it happened (and serializes it into the run
 * record), xterm cells insert/hydrate as title-only cells, and the per-cell
 * engine override reaches the spawn request.
 */
import { describe, expect, it } from "vitest";

import type { CellEvent } from "../../src/contract/events";
import { isCellEvent } from "../../src/contract/guards";
import { MockRunChannel } from "../../src/controllers/MockRunChannel";
import { NotebookController } from "../../src/controllers/NotebookController";
import { NotebookModel } from "../../src/models/NotebookModel";
import { hasPendingInteraction, serializeRunMarkdown } from "../../src/models/outputTree";

const QUESTION: CellEvent = { type: "question", questionId: "q1", text: "Which file should I edit?", options: ["a.ts", "b.ts"] };
const PERMISSION: CellEvent = { type: "permission-request", requestId: "p1", tool: "write_file", input: { path: "src/notes.md" } };

function runningNotebook() {
  const model = new NotebookModel();
  const cellId = model.insertAgentCell({ prompt: "do the thing" });
  model.beginRun(cellId, "run-1");
  return { model, cellId };
}

describe("question / permission contract events", () => {
  it("pass the union guard; malformed ones fall out", () => {
    expect(isCellEvent(QUESTION)).toBe(true);
    expect(isCellEvent(PERMISSION)).toBe(true);
    expect(isCellEvent({ type: "question", questionId: 1, text: "x" })).toBe(false);
    expect(isCellEvent({ type: "permission-request", requestId: "p" })).toBe(false);
  });

  it("fold into pending blocks; resolution records the answer inline", () => {
    const { model } = runningNotebook();
    model.applyEvent("run-1", QUESTION);
    model.applyEvent("run-1", PERMISSION);
    model.flushNow();

    let run = model.getSnapshot().runs["run-1"]!;
    expect(hasPendingInteraction(run.blocks)).toBe(true);

    model.resolveQuestion("run-1", "q1", "a.ts");
    model.resolvePermission("run-1", "p1", "allow-once");
    run = model.getSnapshot().runs["run-1"]!;
    expect(hasPendingInteraction(run.blocks)).toBe(false);

    const record = serializeRunMarkdown({
      title: "dsh-headless",
      blocks: run.blocks,
      phase: "streaming",
    });
    expect(record).toContain("[question: Which file should I edit?] id=q1");
    expect(record).toContain("answer: a.ts");
    expect(record).toContain("[permission: write_file] id=p1");
    expect(record).toContain("decision: allow-once");
  });

  it("re-resolving is a no-op (the first decision stands)", () => {
    const { model } = runningNotebook();
    model.applyEvent("run-1", PERMISSION);
    model.flushNow();
    model.resolvePermission("run-1", "p1", "deny");
    model.resolvePermission("run-1", "p1", "allow-always");
    const run = model.getSnapshot().runs["run-1"]!;
    const block = run.blocks.find((b) => b.kind === "permission");
    expect(block && block.kind === "permission" ? block.decision : undefined).toBe("deny");
  });
});

describe("xterm cells", () => {
  it("insert, retitle, reorder, and hydrate title-only", () => {
    const model = new NotebookModel();
    const chatId = model.insertAgentCell({ prompt: "hi" });
    const termId = model.insertXtermCell({ title: "zsh · pts/4" });
    model.moveCell(termId, 0);
    expect(model.getSnapshot().cellIds).toEqual([termId, chatId]);

    model.setXtermTitle(termId, "build watcher");
    const cell = model.getSnapshot().cells[termId]!;
    expect(cell.kind === "xterm" && cell.title).toBe("build watcher");

    const hydrated = new NotebookModel();
    hydrated.hydrate({ cells: [{ kind: "xterm", id: "cell-9", title: "server log" }] });
    const restored = hydrated.getSnapshot().cells["cell-9"]!;
    expect(restored.kind === "xterm" && restored.title).toBe("server log");
    // ids after hydration never collide with restored ones
    expect(hydrated.insertXtermCell()).not.toBe("cell-9");
  });
});

describe("per-cell engine override", () => {
  it("the selector's engine reaches the spawn request; default is the notebook's", async () => {
    const model = new NotebookModel({
      initialConfig: { engine: "dsh-headless", cwd: "/tmp/ws" },
      engines: ["dsh-headless", "codex-json"],
    });
    const cellId = model.insertAgentCell({ prompt: "hello" });
    const channel = new MockRunChannel({ idPrefix: "t" });
    const controller = new NotebookController({
      model,
      channel,
      createAdapter: (engine) => {
        // both engines share the mock adapter in this test; the request carries the name
        return new (class {
          readonly engine = engine;
          readonly engineVersion = "test";
          spawnRequest(config: { engine: string; cwd: string }, _cell: unknown, prompt: string) {
            return { engine: config.engine, cwd: config.cwd, prompt };
          }
          normalize() {
            return [];
          }
          end() {
            return [];
          }
          reset() {}
        })();
      },
    });

    await controller.runCell(cellId);
    expect(channel.starts[0]!.request.engine).toBe("dsh-headless");
    await controller.cancelRun(cellId);

    model.setCellEngine(cellId, "codex-json");
    await controller.runCell(cellId);
    expect(channel.starts[1]!.request.engine).toBe("codex-json");
    await controller.cancelRun(cellId);

    model.setCellEngine(cellId, undefined);
    // the override is REMOVED (not undefined-valued): default reads win
    expect("engine" in model.getSnapshot().cells[cellId]!).toBe(false);
  });
});
