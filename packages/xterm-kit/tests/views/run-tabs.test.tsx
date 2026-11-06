/**
 * RunOutputBlock RTL tests (UIUX.md §2.4/§5.7): the chat cell's ONE tabbed
 * output block.
 *
 * Covers the tab strip contract — chronological order, always-present meta
 * (ordinal / outcome / relative time / engine-or-model), newest-tab default,
 * roving-tabindex keyboard selection, explicit older selection surviving a
 * live stream with the live tab's pulsing dot, collapse to strip-only,
 * confirm-armed delete (never on the active or live tab) with selection
 * falling to a neighbour, the unavailable dashed state, and the streaming
 * output rendering inside the ACTIVE TAB (never beside the prompt card).
 */
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { MockRunChannel } from "../../src/controllers/MockRunChannel";
import { NotebookController } from "../../src/controllers/NotebookController";
import { NotebookContextProvider } from "../../src/controllers/NotebookProvider";
import { RunReplayController } from "../../src/controllers/runReplay";
import {
  type HydratedCell,
  NotebookModel,
} from "../../src/models/NotebookModel";
import type { RunOutcome } from "../../src/models/runTabs";
import { sidecarPathFor } from "../../src/persist/docCodec";
import { InMemoryFileStorage } from "../../src/persist/fileStorage";
import { AgentCell } from "../../src/views/AgentCell";
import { fixtureText } from "../helpers/fixtures";

const DOC_PATH = "nb/notebook.md";
const CELL_ID = "chat";
const HOUR_MS = 60 * 60 * 1000;

interface RunSpec {
  runId: string;
  outcome: Exclude<RunOutcome, "running" | "reconnecting">;
  seq?: number;
  /** Relative age of startedAt/endedAt (deterministic tab meta). */
  agoMs?: number;
  engine?: string;
  model?: string;
  /** Present → the run has a persisted finalized markdown body (the normal case). */
  body?: string;
  unavailable?: string;
}

interface Setup {
  model: NotebookModel;
  controller: NotebookController;
  channel: MockRunChannel;
  storage: InMemoryFileStorage;
  replay: RunReplayController;
  readCount: () => number;
  /** Releases parked replay pacing ticks (slow replay mode). */
  gates: Array<() => void>;
}

function phaseOf(
  outcome: RunSpec["outcome"],
): "completed" | "failed" | "cancelled" | "interrupted" {
  return outcome === "done" ? "completed" : outcome;
}

async function setup(
  runs: RunSpec[],
  options: { slowReplay?: boolean } = {},
): Promise<Setup> {
  const model = new NotebookModel({
    initialConfig: { cwd: "/ws/root", engine: "dsh-headless" },
  });
  const cells: HydratedCell[] = [
    {
      kind: "agent",
      id: CELL_ID,
      prompt: "compare candidate designs",
      runIds: runs.map((run) => run.runId),
    },
  ];
  for (const run of runs) {
    if (run.body !== undefined) {
      cells.push({
        kind: "markdown",
        id: `out-${run.runId}`,
        text: run.body,
        finalizedFromRunId: run.runId,
      });
    }
  }
  const now = Date.now();
  model.hydrate({
    cells,
    runs: runs.map((run) => {
      const age = run.agoMs;
      return {
        runId: run.runId,
        cellId: CELL_ID,
        phase: phaseOf(run.outcome),
        ...(run.seq !== undefined ? { seq: run.seq } : {}),
        ...(age !== undefined
          ? {
              startedAt: new Date(now - age).toISOString(),
              endedAt: new Date(now - age).toISOString(),
            }
          : {}),
        ...(run.engine !== undefined ? { engine: run.engine } : {}),
        ...(run.model !== undefined ? { model: run.model } : {}),
        ...(run.body !== undefined
          ? { finalizedCellId: `out-${run.runId}` }
          : {}),
      };
    }),
  });
  for (const run of runs) {
    if (run.unavailable !== undefined) {
      model.setRunUnavailable(`runs/${run.runId}.ndjson`, run.unavailable);
    }
  }

  const storage = new InMemoryFileStorage();
  for (const run of runs) {
    await storage.writeText(
      sidecarPathFor(DOC_PATH, run.runId),
      fixtureText("successSimple"),
    );
  }
  const readSpy = vi.spyOn(storage, "readText");

  const gates: Array<() => void> = [];
  const replay = new RunReplayController({
    model,
    storage,
    docPath: DOC_PATH,
    nextSlice:
      options.slowReplay === true
        ? () =>
            new Promise<void>((resolve) => {
              gates.push(resolve);
            })
        : () => Promise.resolve(),
  });
  const channel = new MockRunChannel({ idPrefix: "test-run" });
  const controller = new NotebookController({
    model,
    channel,
    deleteRunFile: (runId) =>
      storage.deleteFile(sidecarPathFor(DOC_PATH, runId)),
    onRunDeleted: (runId) => replay.evictRun(runId),
  });
  return {
    model,
    controller,
    channel,
    storage,
    replay,
    readCount: () => readSpy.mock.calls.length,
    gates,
  };
}

function renderCell(ctx: Setup): void {
  render(
    <NotebookContextProvider controller={ctx.controller} replay={ctx.replay}>
      <AgentCell cellId={CELL_ID} />
    </NotebookContextProvider>,
  );
}

/** The tab with the given per-cell ordinal ("run <n>" prefix). */
function tab(ordinal: number): HTMLElement {
  return screen.getByRole("tab", {
    name: new RegExp(`^run ${ordinal}(?!\\d)`),
  });
}

/** Three runs: done (2h ago, sonnet), failed (1d ago, codex-json), done (5m ago, haiku). */
function threeRuns(): RunSpec[] {
  return [
    {
      runId: "run-1",
      outcome: "done",
      seq: 1,
      agoMs: 2 * HOUR_MS,
      engine: "dsh-headless",
      model: "sonnet",
      body: "# first\n\nfirst body",
    },
    {
      runId: "run-2",
      outcome: "failed",
      seq: 2,
      agoMs: 24 * HOUR_MS,
      engine: "codex-json",
      body: "# second\n\nsecond body",
    },
    {
      runId: "run-3",
      outcome: "done",
      seq: 3,
      agoMs: 5 * 60 * 1000,
      engine: "dsh-headless",
      model: "haiku",
      body: "# third\n\nthird body",
    },
  ];
}

describe("RunOutputBlock — tab strip (§2.4)", () => {
  it("renders tabs chronologically with ordinal, outcome, relative time and engine/model meta", async () => {
    const ctx = await setup(threeRuns());
    renderCell(ctx);

    const tabs = screen.getAllByRole("tab");
    expect(tabs).toHaveLength(3);
    // Exact order: oldest → newest.
    expect(tabs.map((element) => element.dataset.runId)).toEqual([
      "run-1",
      "run-2",
      "run-3",
    ]);

    const first = tabs[0]!;
    expect(first).toHaveTextContent("run 1");
    expect(first).toHaveTextContent("done");
    expect(first).toHaveTextContent("2h ago");
    expect(first).toHaveTextContent("sonnet"); // model wins over the engine label

    const second = tabs[1]!;
    expect(second).toHaveTextContent("run 2");
    expect(second).toHaveTextContent("failed");
    expect(second).toHaveTextContent("1d ago");
    expect(second).toHaveTextContent("codex-json");

    const third = tabs[2]!;
    expect(third).toHaveTextContent("run 3");
    expect(third).toHaveTextContent("done");
    expect(third).toHaveTextContent("haiku");

    // The whole strip is one tablist with a label.
    expect(
      screen.getByRole("tablist", { name: "Run history" }),
    ).toBeInTheDocument();
    // Meta renders from the document index alone: no sidecar was read.
    expect(ctx.readCount()).toBe(0);
  });

  it("selects the newest tab by default and shows its persisted body instantly", async () => {
    const ctx = await setup(threeRuns());
    renderCell(ctx);

    const newest = tab(3);
    expect(newest).toHaveAttribute("aria-selected", "true");
    expect(newest).toHaveAttribute("tabindex", "0");
    expect(tab(1)).toHaveAttribute("aria-selected", "false");
    expect(tab(1)).toHaveAttribute("tabindex", "-1");

    const panel = screen.getByRole("tabpanel");
    expect(panel).toHaveTextContent("third body");
    expect(panel).not.toHaveAttribute("data-streaming");
    expect(ctx.readCount()).toBe(0); // persisted body: no fetch, no replay
  });

  it("moves selection with ArrowLeft/ArrowRight/Home/End and roving tabindex", async () => {
    const ctx = await setup(threeRuns());
    const user = userEvent.setup();
    renderCell(ctx);

    const newest = tab(3);
    newest.focus();
    await user.keyboard("{ArrowLeft}");
    expect(tab(2)).toHaveAttribute("aria-selected", "true");
    expect(document.activeElement).toBe(tab(2));
    expect(tab(2)).toHaveAttribute("tabindex", "0");
    expect(tab(3)).toHaveAttribute("tabindex", "-1");

    await user.keyboard("{ArrowLeft}");
    expect(tab(1)).toHaveAttribute("aria-selected", "true");
    expect(document.activeElement).toBe(tab(1));

    await user.keyboard("{End}");
    expect(tab(3)).toHaveAttribute("aria-selected", "true");
    expect(document.activeElement).toBe(tab(3));

    await user.keyboard("{Home}");
    expect(tab(1)).toHaveAttribute("aria-selected", "true");
    expect(document.activeElement).toBe(tab(1));

    await user.keyboard("{ArrowRight}");
    expect(tab(2)).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tabpanel")).toHaveTextContent("second body");
  });

  it("collapses to just the tab strip and expands back", async () => {
    const ctx = await setup(threeRuns());
    const user = userEvent.setup();
    renderCell(ctx);

    expect(screen.getByRole("tabpanel")).toBeInTheDocument();
    await user.click(
      screen.getByRole("button", { name: "Collapse run output" }),
    );

    expect(screen.queryByRole("tabpanel")).toBeNull();
    expect(screen.getAllByRole("tab")).toHaveLength(3); // strip stays
    expect(
      screen.getByRole("tablist", { name: "Run history" }),
    ).toBeInTheDocument();
    const block = document.getElementById(`cell-output-${CELL_ID}`);
    expect(block).toHaveAttribute("data-collapsed", "true");

    await user.click(screen.getByRole("button", { name: "Expand run output" }));
    expect(screen.getByRole("tabpanel")).toBeInTheDocument();
    expect(block).not.toHaveAttribute("data-collapsed");
  });

  it("the head's max action widens the block and Escape restores it", async () => {
    const ctx = await setup(threeRuns());
    const user = userEvent.setup();
    renderCell(ctx);

    const block = document.getElementById(`cell-output-${CELL_ID}`);
    expect(block).not.toHaveAttribute("data-maxed");

    await user.click(
      screen.getByRole("button", { name: "Maximize run output" }),
    );
    expect(block).toHaveAttribute("data-maxed", "true");
    expect(
      screen.getByRole("button", { name: "Restore run output width" }),
    ).toHaveAttribute("aria-pressed", "true");

    // Escape exits max mode; the toggle does too.
    await user.keyboard("{Escape}");
    expect(block).not.toHaveAttribute("data-maxed");
    await user.click(
      screen.getByRole("button", { name: "Maximize run output" }),
    );
    expect(block).toHaveAttribute("data-maxed", "true");
    await user.click(
      screen.getByRole("button", { name: "Restore run output width" }),
    );
    expect(block).not.toHaveAttribute("data-maxed");
  });
});

describe("RunOutputBlock — selection rules (§2.4)", () => {
  it("an explicitly selected older tab survives streaming; the live tab shows its dot", async () => {
    const ctx = await setup([
      {
        runId: "run-old",
        outcome: "done",
        seq: 1,
        agoMs: HOUR_MS,
        engine: "dsh-headless",
        body: "# old\n\nold body",
      },
    ]);
    const user = userEvent.setup();
    renderCell(ctx);
    expect(ctx.readCount()).toBe(0);

    // Pressing Run appends a tab and selects it.
    await act(async () => {
      await ctx.controller.runCell(CELL_ID);
    });
    const runId = ctx.channel.starts[0]!.runId;
    await waitFor(() => expect(screen.getAllByRole("tab")).toHaveLength(2));
    await waitFor(() =>
      expect(tab(2)).toHaveAttribute("aria-selected", "true"),
    );

    // Stream a little so the live tab is unmistakably live.
    const lines = fixtureText("successTools").split("\n");
    act(() => {
      ctx.channel.pump(
        runId,
        new TextEncoder().encode(`${lines.slice(0, 6).join("\n")}\n`),
      );
      ctx.model.flushNow();
    });

    // The user explicitly selects the older tab while the run still streams.
    await user.click(tab(1));
    expect(tab(1)).toHaveAttribute("aria-selected", "true");

    // More stream bytes must NOT steal the selection back.
    act(() => {
      ctx.channel.pump(
        runId,
        new TextEncoder().encode(`${lines.slice(6, 9).join("\n")}\n`),
      );
      ctx.model.flushNow();
    });
    await waitFor(() =>
      expect(tab(1)).toHaveAttribute("aria-selected", "true"),
    );
    expect(tab(2)).toHaveAttribute("aria-selected", "false");

    // The live tab instead carries its pulsing dot in the strip.
    const liveWrapper = tab(2).closest(".xk-run-tab");
    expect(liveWrapper).not.toBeNull();
    expect(liveWrapper).toHaveAttribute("data-live", "true");
    expect(liveWrapper!.querySelector(".xk-live-dot")).not.toBeNull();

    // The panel keeps showing the older run's persisted body.
    expect(screen.getByRole("tabpanel")).toHaveTextContent("old body");

    await act(async () => {
      await ctx.controller.cancelRun(CELL_ID);
    });
  });

  it("streams the live run inside the ACTIVE TAB, with interaction cards there", async () => {
    const ctx = await setup([]);
    renderCell(ctx);
    expect(screen.queryByRole("tabpanel")).toBeNull(); // no runs → no block content

    await act(async () => {
      await ctx.controller.runCell(CELL_ID);
    });
    const runId = ctx.channel.starts[0]!.runId;
    await waitFor(() => expect(screen.getAllByRole("tab")).toHaveLength(1));
    await waitFor(() =>
      expect(tab(1)).toHaveAttribute("aria-selected", "true"),
    );

    const lines = fixtureText("successTools").split("\n");
    act(() => {
      ctx.channel.pump(
        runId,
        new TextEncoder().encode(`${lines.slice(0, 6).join("\n")}\n`),
      );
      ctx.model.flushNow();
    });

    const panel = screen.getByRole("tabpanel");
    expect(panel).toHaveAttribute("data-streaming", "true");
    const streaming = await screen.findByRole("region", {
      name: "streaming run output",
    });
    expect(panel).toContainElement(streaming);
    expect(streaming.closest(".xk-output-block")).not.toBeNull();
    // The prompt card never carries the streaming output.
    expect(
      document.querySelector(`#cell-${CELL_ID} [data-mode="streaming"]`),
    ).toBeNull();

    await act(async () => {
      await ctx.controller.cancelRun(CELL_ID);
    });
  });

  it("a run appended by Run becomes the active tab", async () => {
    const ctx = await setup([
      {
        runId: "run-1",
        outcome: "done",
        seq: 1,
        agoMs: HOUR_MS,
        body: "# one\n\none body",
      },
    ]);
    const user = userEvent.setup();
    renderCell(ctx);
    await user.click(tab(1)); // explicit older selection
    expect(tab(1)).toHaveAttribute("aria-selected", "true");

    await act(async () => {
      await ctx.controller.runCell(CELL_ID);
    });
    await waitFor(() => expect(screen.getAllByRole("tab")).toHaveLength(2));
    await waitFor(() =>
      expect(tab(2)).toHaveAttribute("aria-selected", "true"),
    );
    expect(tab(1)).toHaveAttribute("aria-selected", "false");

    await act(async () => {
      await ctx.controller.cancelRun(CELL_ID);
    });
  });
});

describe("RunOutputBlock — delete (§2.4/§5.7)", () => {
  it("arms the confirm inline, deletes file-first, and removes only that tab", async () => {
    const ctx = await setup(threeRuns());
    const user = userEvent.setup();
    renderCell(ctx);
    const deleteRunSpy = vi.spyOn(ctx.controller, "deleteRun");

    // Absent on the ACTIVE tab (the newest one).
    expect(screen.queryByRole("button", { name: "Delete run 3" })).toBeNull();

    const control = screen.getByRole("button", { name: "Delete run 1" });
    await user.click(control);
    expect(screen.getByText("Delete")).toBeInTheDocument();
    expect(deleteRunSpy).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Delete run 1" }));
    await waitFor(() =>
      expect(deleteRunSpy).toHaveBeenCalledWith(CELL_ID, "run-1"),
    );
    await waitFor(() => expect(screen.getAllByRole("tab")).toHaveLength(2));
    expect(screen.queryByRole("button", { name: "Delete run 1" })).toBeNull();
    // The run's file left disk and the neighbours are untouched.
    expect(
      await ctx.storage.readText(sidecarPathFor(DOC_PATH, "run-1")),
    ).toBeNull();
    expect(ctx.model.getSnapshot().runs["run-2"]).toBeDefined();
    expect(ctx.model.getSnapshot().runs["run-3"]).toBeDefined();
    expect(tab(3)).toHaveAttribute("aria-selected", "true");
  });

  it("never offers delete on the streaming run's tab", async () => {
    const ctx = await setup([
      {
        runId: "run-old",
        outcome: "done",
        seq: 1,
        agoMs: HOUR_MS,
        body: "# old\n\nold body",
      },
    ]);
    const user = userEvent.setup();
    renderCell(ctx);
    await act(async () => {
      await ctx.controller.runCell(CELL_ID);
    });
    await waitFor(() => expect(screen.getAllByRole("tab")).toHaveLength(2));
    // Select the older tab so the live tab is NOT active: still no delete.
    await user.click(tab(1));
    expect(tab(2)).toHaveAttribute("aria-selected", "false");
    expect(screen.queryByRole("button", { name: "Delete run 2" })).toBeNull();
    // The active tab has no delete either.
    expect(screen.queryByRole("button", { name: "Delete run 1" })).toBeNull();

    await act(async () => {
      await ctx.controller.cancelRun(CELL_ID);
    });
  });

  it("falls the selection to a chronological neighbour when the selected run disappears", async () => {
    const ctx = await setup(threeRuns());
    const user = userEvent.setup();
    renderCell(ctx);

    await user.click(tab(2));
    expect(tab(2)).toHaveAttribute("aria-selected", "true");

    // Deleted elsewhere (another surface / recovery): the strip must not keep
    // a dead selection.
    act(() => {
      ctx.model.removeRun(CELL_ID, "run-2");
    });
    await waitFor(() => expect(screen.getAllByRole("tab")).toHaveLength(2));
    await waitFor(() =>
      expect(tab(3)).toHaveAttribute("aria-selected", "true"),
    );
    expect(tab(1)).toHaveAttribute("aria-selected", "false");
  });
});

describe("RunOutputBlock — unavailable (§5.7)", () => {
  it("renders a dashed tab and one-sentence explanation instead of an empty panel", async () => {
    const ctx = await setup([
      {
        runId: "run-1",
        outcome: "interrupted",
        seq: 1,
        agoMs: HOUR_MS,
        engine: "dsh-headless",
        unavailable: "ENOENT: runs/run-1.ndjson",
      },
    ]);
    renderCell(ctx);

    const wrapper = tab(1).closest(".xk-run-tab");
    expect(wrapper).toHaveAttribute("data-unavailable", "true");
    expect(tab(1)).toHaveTextContent("interrupted"); // meta still renders

    const panel = screen.getByRole("tabpanel");
    expect(panel).toHaveAttribute("data-unavailable", "true");
    expect(panel).toHaveTextContent("This run's file is missing from disk.");
    expect(ctx.readCount()).toBe(0);
  });

  it("shows the saved body below the explanation when the run has one", async () => {
    const ctx = await setup([
      {
        runId: "run-1",
        outcome: "done",
        seq: 1,
        agoMs: HOUR_MS,
        body: "# saved\n\nsaved body text",
        unavailable: "ENOENT: runs/run-1.ndjson",
      },
    ]);
    renderCell(ctx);

    const panel = screen.getByRole("tabpanel");
    expect(panel).toHaveTextContent("This run's file is missing from disk.");
    expect(panel).toHaveTextContent("Its saved output is shown below.");
    expect(panel).toHaveTextContent("saved body text");
  });
});
