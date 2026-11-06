/**
 * OutlinePanel + cell reordering RTL tests (UIUX.md §5.6): the rail renders the
 * cell → run → header-tree hierarchy in document order (one entry per run tab),
 * empty before any run, every visible cell exposes a drag handle, and a
 * reorder updates the model order (and the rendered order) through the view's
 * exact drag-end translation.
 */

import type { DragEndEvent } from "@dnd-kit/core";
import { act, render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { MockRunChannel } from "../../src/controllers/MockRunChannel";
import { NotebookController } from "../../src/controllers/NotebookController";
import { NotebookContextProvider } from "../../src/controllers/NotebookProvider";
import { DshHeadlessAdapter } from "../../src/engines/dsh-headless";
import { NotebookModel } from "../../src/models/NotebookModel";
import { dragEndToMove } from "../../src/views/cellDnd";
import { NotebookDocument } from "../../src/views/NotebookView";
import { fixtureBytes } from "../helpers/fixtures";

function replayFixture(
  model: NotebookModel,
  cellId: string,
  runId: string,
): void {
  model.beginRun(cellId, runId);
  const adapter = new DshHeadlessAdapter();
  model.applyEvents(runId, [
    ...adapter.normalize(fixtureBytes("successTools")),
    ...adapter.end(),
  ]);
  model.flushNow();
}

function renderHarness() {
  const model = new NotebookModel({ initialConfig: { cwd: "/ws/root" } });
  const agentA = model.insertAgentCell({ prompt: "list files, then reply ok" });
  replayFixture(model, agentA, "r1"); // finalized output cell materializes between A and the rest
  const plain = model.insertMarkdownCell({ text: "plain note" });
  const agentB = model.insertAgentCell({ prompt: "second" });
  const channel = new MockRunChannel();
  const controller = new NotebookController({ model, channel });
  const utils = render(
    <NotebookContextProvider controller={controller}>
      <NotebookDocument />
    </NotebookContextProvider>,
  );
  const outputCellId = model.getSnapshot().cellIds.find((id) => {
    const cell = model.getSnapshot().cells[id];
    return cell?.kind === "markdown" && cell.finalizedFromRunId === "r1";
  });
  if (outputCellId === undefined) {
    throw new Error(
      "renderHarness: finalized run-output cell was not materialized",
    );
  }
  return {
    model,
    controller,
    channel,
    agentA,
    plain,
    agentB,
    outputCellId,
    ...utils,
  };
}

describe("OutlinePanel — the document map (§5.6)", () => {
  it("renders the cell → run → header-tree hierarchy from the fixture", () => {
    renderHarness();
    const nav = screen.getByRole("navigation", { name: "Output outline" });
    const items = within(nav).getAllByRole("listitem");
    expect(items).toHaveLength(5);
    expect(items.map((item) => item.getAttribute("data-outline-kind"))).toEqual(
      ["cell", "run", "agent", "tool", "tool"],
    );
    expect(
      items.map((item) => item.getAttribute("data-outline-level")),
    ).toEqual(["1", "2", "3", "4", "4"]);
    expect(
      within(nav).getByRole("button", {
        name: "Go to list files, then reply ok",
      }),
    ).toBeInTheDocument();
    expect(
      within(nav).getByRole("button", { name: "Go to run 1, done" }),
    ).toBeInTheDocument();
    expect(
      within(nav).getByRole("button", { name: "Go to dsh-headless" }),
    ).toBeInTheDocument();
    const bash = within(nav).getByRole("button", { name: "Go to tool: bash" });
    const glob = within(nav).getByRole("button", { name: "Go to tool: glob" });
    expect(bash.textContent).toContain("error");
    expect(glob.textContent).toContain("completed");
  });

  it("shows an empty-state before any run", () => {
    const model = new NotebookModel();
    model.insertAgentCell();
    const controller = new NotebookController({
      model,
      channel: new MockRunChannel(),
    });
    render(
      <NotebookContextProvider controller={controller}>
        <NotebookDocument />
      </NotebookContextProvider>,
    );
    expect(screen.getByText("No output yet")).toBeInTheDocument();
  });
});

describe("cell drag reordering", () => {
  it("every VISIBLE cell renders a drag handle in cell order (run outputs live in tabs)", () => {
    const { agentA, plain, agentB } = renderHarness();
    const handles = screen.getAllByRole("button", { name: /Reorder cell/ });
    expect(handles).toHaveLength(3);
    const sortables = Array.from(
      document.querySelectorAll<HTMLElement>("[data-sortable-id]"),
    );
    expect(sortables.map((element) => element.dataset.sortableId)).toEqual([
      agentA,
      plain,
      agentB,
    ]);
  });

  it("dragEndToMove translates drops into model moves (arrayMove semantics)", () => {
    const cellIds = ["a", "m", "b"];
    const event = (active: string, over: string | null): DragEndEvent =>
      ({
        active: { id: active },
        over: over === null ? null : { id: over },
      }) as unknown as DragEndEvent;
    expect(dragEndToMove(cellIds, event("b", "a"))).toEqual({
      cellId: "b",
      toIndex: 0,
    });
    expect(dragEndToMove(cellIds, event("a", "b"))).toEqual({
      cellId: "a",
      toIndex: 2,
    });
    expect(dragEndToMove(cellIds, event("a", "a"))).toBeNull();
    expect(dragEndToMove(cellIds, event("a", null))).toBeNull();
    expect(dragEndToMove(cellIds, event("ghost", "a"))).toBeNull();
    expect(dragEndToMove(cellIds, event("a", "ghost"))).toBeNull();
  });

  it("reordering updates the model order and the rendered order", () => {
    const { model, controller, agentA, plain, agentB, outputCellId } =
      renderHarness();
    // the view's exact translation: move the last agent cell to the top
    const move = dragEndToMove(model.getSnapshot().cellIds, {
      active: { id: agentB },
      over: { id: agentA },
    } as unknown as DragEndEvent);
    expect(move).toEqual({ cellId: agentB, toIndex: 0 });
    if (move === null) throw new Error("reorder translation returned null");
    act(() => controller.moveCell(move.cellId, move.toIndex));
    // model order keeps the hidden run-output cell glued after its chat cell
    expect(model.getSnapshot().cellIds).toEqual([
      agentB,
      agentA,
      outputCellId,
      plain,
    ]);
    const sortables = Array.from(
      document.querySelectorAll<HTMLElement>("[data-sortable-id]"),
    );
    expect(sortables.map((element) => element.dataset.sortableId)).toEqual([
      agentB,
      agentA,
      plain,
    ]);
  });
});
