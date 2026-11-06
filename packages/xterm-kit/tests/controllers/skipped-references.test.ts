/**
 * Skipped @-reference surfacing (UIUX.md §5.10 composition result): a
 * reference whose target has no finalized output is skipped for injection —
 * and the fact is stated in the run's FIRST record line instead of vanishing.
 */
import { describe, expect, it } from "vitest";

import { MockRunChannel } from "../../src/controllers/MockRunChannel";
import { NotebookController } from "../../src/controllers/NotebookController";
import { NotebookModel } from "../../src/models/NotebookModel";

function setup() {
  const model = new NotebookModel();
  const controller = new NotebookController({ model, channel: new MockRunChannel() });
  return { model, controller };
}

describe("skipped @-references", () => {
  it("opens the run with a note per skipped reference", async () => {
    const { model, controller } = setup();
    const source = model.insertAgentCell({ prompt: "source cell, not run yet" });
    const note = model.insertMarkdownCell({ text: "# durable note" });
    const target = model.insertAgentCell({ prompt: "use the above" });
    model.setCellRefs(target, [note, source]);

    const runId = await controller.runCell(target);
    const run = model.getSnapshot().runs[runId]!;

    // The resolvable reference injects silently; the empty one is recorded.
    expect(run.blocks).toHaveLength(1);
    expect(run.blocks[0]).toEqual({
      kind: "note",
      text: `@${source} skipped — no finalized output yet`,
    });
    expect(run.markdown).toContain("[note:");
  });

  it("persists the note in the finalized output body", async () => {
    const { model, controller } = setup();
    const source = model.insertAgentCell({ prompt: "no output" });
    const target = model.insertAgentCell({ prompt: "blocked ref" });
    model.setCellRefs(target, [source]);

    const runId = await controller.runCell(target);
    model.markRunEndedFromExit(runId, 0);
    const state = model.getSnapshot();
    const outputId = state.runs[runId]!.finalizedCellId!;
    const output = state.cells[outputId]!;
    expect(output.kind).toBe("markdown");
    if (output.kind !== "markdown") return;
    expect(output.text).toContain(`[note: @${source} skipped — no finalized output yet]`);
  });

  it("adds no note when every reference resolves", async () => {
    const { model, controller } = setup();
    const note = model.insertMarkdownCell({ text: "# durable note" });
    const target = model.insertAgentCell({ prompt: "use the note" });
    model.setCellRefs(target, [note]);

    const runId = await controller.runCell(target);
    expect(model.getSnapshot().runs[runId]!.blocks).toEqual([]);
  });
});
