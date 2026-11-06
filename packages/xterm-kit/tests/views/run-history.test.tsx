/**
 * Run-history RTL tests (UIUX.md §2.4/§5.7): how a chat cell's recorded runs
 * are reached inside the ONE output block.
 *
 * The tab strip is the history — there is no second drawer. This file keeps
 * the sidecar-facing contracts that used to live in the old RunHistory test:
 *  - a terminal run with a persisted body renders instantly with ZERO file
 *    requests (the body is already in the document);
 *  - a legacy/imported run without a body lazy-loads its sidecar ONCE,
 *    replays it inside the tab, and offers skip-to-end;
 *  - a missing sidecar degrades to the dashed unavailable explanation while
 *    the rest of the strip stays usable;
 *  - delete is confirm-armed, file-first, and removes only that tab.
 */
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { MockRunChannel } from "../../src/controllers/MockRunChannel";
import { NotebookController } from "../../src/controllers/NotebookController";
import { NotebookContextProvider } from "../../src/controllers/NotebookProvider";
import {
  RunReplayController,
  replayIdFor,
} from "../../src/controllers/runReplay";
import {
  type HydratedCell,
  NotebookModel,
} from "../../src/models/NotebookModel";
import { sidecarPathFor } from "../../src/persist/docCodec";
import { InMemoryFileStorage } from "../../src/persist/fileStorage";
import { AgentCell } from "../../src/views/AgentCell";
import { fixtureText } from "../helpers/fixtures";

const DOC_PATH = "nb/notebook.md";
const CELL_ID = "chat";
const HOUR_MS = 60 * 60 * 1000;

interface LegacyRunSpec {
  runId: string;
  outcome: "done" | "failed" | "interrupted";
  seq?: number;
  agoMs?: number;
  engine?: string;
  /** Present → the run's finalized body is persisted in the document. */
  body?: string;
  /** Write the fixture sidecar (legacy replay path only). */
  fileContent?: string;
}

interface Setup {
  model: NotebookModel;
  controller: NotebookController;
  storage: InMemoryFileStorage;
  replay: RunReplayController;
  readCount: () => number;
  gates: Array<() => void>;
}

function phaseOf(
  outcome: LegacyRunSpec["outcome"],
): "completed" | "failed" | "interrupted" {
  return outcome === "done" ? "completed" : outcome;
}

async function setup(
  runs: LegacyRunSpec[],
  options: { slowReplay?: boolean; withReplay?: boolean } = {},
): Promise<Setup> {
  const model = new NotebookModel({
    initialConfig: { cwd: "/ws/root", engine: "dsh-headless" },
  });
  const cells: HydratedCell[] = [
    {
      kind: "agent",
      id: CELL_ID,
      prompt: "list files, then reply ok",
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
    runs: runs.map((run) => ({
      runId: run.runId,
      cellId: CELL_ID,
      phase: phaseOf(run.outcome),
      ...(run.seq !== undefined ? { seq: run.seq } : {}),
      ...(run.agoMs !== undefined
        ? {
            startedAt: new Date(now - run.agoMs).toISOString(),
            endedAt: new Date(now - run.agoMs).toISOString(),
          }
        : {}),
      ...(run.engine !== undefined ? { engine: run.engine } : {}),
      ...(run.body !== undefined
        ? { finalizedCellId: `out-${run.runId}` }
        : {}),
    })),
  });

  const storage = new InMemoryFileStorage();
  for (const run of runs) {
    if (run.fileContent !== undefined) {
      await storage.writeText(
        sidecarPathFor(DOC_PATH, run.runId),
        run.fileContent,
      );
    }
  }
  const readSpy = vi.spyOn(storage, "readText");

  const gates: Array<() => void> = [];
  const replay = new RunReplayController({
    model,
    storage,
    docPath: DOC_PATH,
    ...(options.slowReplay === true ? { sliceBytes: 64 } : {}),
    nextSlice:
      options.slowReplay === true
        ? () =>
            new Promise<void>((resolve) => {
              gates.push(resolve);
            })
        : () => Promise.resolve(),
  });
  const controller = new NotebookController({
    model,
    channel: new MockRunChannel({ idPrefix: "history-run" }),
    deleteRunFile: (runId) =>
      storage.deleteFile(sidecarPathFor(DOC_PATH, runId)),
    onRunDeleted: (runId) => replay.evictRun(runId),
  });
  return {
    model,
    controller,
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

function tabFor(runId: string): HTMLElement {
  const wrapper = document.querySelector<HTMLElement>(
    `.xk-run-tab[data-run-id="${runId}"]`,
  );
  expect(wrapper).not.toBeNull();
  return wrapper!.querySelector<HTMLElement>('[role="tab"]')!;
}

describe("run history inside the output block (§2.4)", () => {
  it("renders a recorded run's persisted body instantly with zero file requests", async () => {
    const ctx = await setup([
      {
        runId: "run-1",
        outcome: "done",
        seq: 1,
        agoMs: 2 * HOUR_MS,
        engine: "dsh-headless",
        body: "# dsh-headless\n\nfirst body",
      },
      {
        runId: "run-2",
        outcome: "failed",
        seq: 2,
        agoMs: HOUR_MS,
        engine: "codex-json",
        body: "# codex-json\n\nsecond body",
      },
    ]);
    renderCell(ctx);

    const tabs = screen.getAllByRole("tab");
    expect(tabs).toHaveLength(2);
    expect(tabs[0]).toHaveTextContent("run 1");
    expect(tabs[0]).toHaveTextContent("done");
    expect(tabs[0]).toHaveTextContent("2h ago");
    expect(tabs[1]).toHaveTextContent("run 2");
    expect(tabs[1]).toHaveTextContent("failed");

    // The persisted body IS the tab: instant, no sidecar read, no replay.
    expect(screen.getByRole("tabpanel")).toHaveTextContent("second body");
    expect(document.querySelector("[data-replay-id]")).toBeNull();
    expect(ctx.readCount()).toBe(0);
  });

  it("lazy-loads and replays a legacy run (no persisted body) inside its tab", async () => {
    const ctx = await setup([
      {
        runId: "run-legacy",
        outcome: "done",
        seq: 1,
        agoMs: 2 * HOUR_MS,
        engine: "dsh-headless",
        fileContent: fixtureText("successSimple"),
      },
    ]);
    renderCell(ctx);

    // Selecting the tab (default: the newest) lazy-loads its sidecar once and
    // replays it into the panel.
    await waitFor(() => expect(ctx.readCount()).toBe(1));
    const panel = await screen.findByRole("tabpanel");
    await waitFor(() => expect(panel.textContent).toContain("run: completed"));
    expect(panel.textContent).toContain("dsh-headless");
    expect(panel.querySelector("[data-replay-id]")).not.toBeNull();
    // Settled replay renders read-only markdown (no streaming caret).
    await waitFor(() =>
      expect(panel.querySelector('[data-mode="streaming"]')).toBeNull(),
    );
    expect(
      ctx.model.getSnapshot().runs[replayIdFor("runs/run-legacy.ndjson")]!
        .phase,
    ).toBe("completed");
  });

  it("offers skip-to-end while a replay is still streaming, settling it immediately", async () => {
    const ctx = await setup(
      [
        {
          runId: "run-legacy",
          outcome: "done",
          seq: 1,
          agoMs: HOUR_MS,
          engine: "dsh-headless",
          fileContent: fixtureText("successSimple"),
        },
      ],
      { slowReplay: true },
    );
    const user = userEvent.setup();
    renderCell(ctx);

    await waitFor(() => expect(ctx.gates.length).toBeGreaterThan(0)); // parked mid-replay
    const panel = screen.getByRole("tabpanel");
    const skip = await screen.findByRole("button", { name: "Skip to end" });
    await user.click(skip);
    await waitFor(() =>
      expect(
        ctx.model.getSnapshot().runs[replayIdFor("runs/run-legacy.ndjson")]!
          .phase,
      ).toBe("completed"),
    );
    await waitFor(() => expect(panel.textContent).toContain("run: completed"));
    expect(screen.queryByRole("button", { name: "Skip to end" })).toBeNull();
  });

  it("degrades a missing sidecar to the dashed unavailable tab without retry loops", async () => {
    const ctx = await setup([
      {
        runId: "run-missing",
        outcome: "interrupted",
        seq: 1,
        agoMs: HOUR_MS,
        engine: "dsh-headless",
        // No fileContent: the sidecar vanished from disk.
      },
    ]);
    renderCell(ctx);

    await waitFor(() =>
      expect(screen.getByRole("tabpanel")).toHaveTextContent(
        "This run's file is missing from disk.",
      ),
    );
    const wrapper = document.querySelector(
      `.xk-run-tab[data-run-id="run-missing"]`,
    );
    expect(wrapper).toHaveAttribute("data-unavailable", "true");
    // The meta never disappears (§5.7).
    expect(tabFor("run-missing")).toHaveTextContent("run 1");
    expect(tabFor("run-missing")).toHaveTextContent("interrupted");
    // One load attempt; the unavailable mark stops retries.
    expect(ctx.readCount()).toBe(1);
    expect(screen.getByRole("tabpanel")).toHaveAttribute(
      "data-unavailable",
      "true",
    );
  });

  it("explains that replay is unavailable when no replay controller is wired", () => {
    const model = new NotebookModel();
    model.hydrate({
      cells: [
        {
          kind: "agent",
          id: CELL_ID,
          prompt: "legacy import",
          runIds: ["run-legacy"],
        },
      ],
      runs: [
        { runId: "run-legacy", cellId: CELL_ID, phase: "completed", seq: 1 },
      ],
    });
    const controller = new NotebookController({
      model,
      channel: new MockRunChannel(),
    });
    render(
      <NotebookContextProvider controller={controller}>
        <AgentCell cellId={CELL_ID} />
      </NotebookContextProvider>,
    );
    expect(screen.getByRole("tabpanel")).toHaveTextContent(
      "Run replay is not available in this view.",
    );
    expect(screen.getByRole("tab")).toHaveTextContent("run 1");
  });

  it("deletes a recorded run file-first through the confirm flow, leaving sibling tabs alone", async () => {
    const ctx = await setup([
      {
        runId: "run-1",
        outcome: "done",
        seq: 1,
        agoMs: 2 * HOUR_MS,
        engine: "dsh-headless",
        body: "# one\n\nfirst body",
        fileContent: fixtureText("successSimple"),
      },
      {
        runId: "run-2",
        outcome: "done",
        seq: 2,
        agoMs: HOUR_MS,
        engine: "dsh-headless",
        body: "# two\n\nsecond body",
        fileContent: fixtureText("successSimple"),
      },
    ]);
    const user = userEvent.setup();
    renderCell(ctx);
    const deleteRunSpy = vi.spyOn(ctx.controller, "deleteRun");

    // Non-active tab: delete is present; the active (newest) one has none.
    expect(screen.queryByRole("button", { name: "Delete run 2" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Delete run 1" }));
    expect(screen.getByText("Delete")).toBeInTheDocument();
    expect(deleteRunSpy).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Delete run 1" }));
    await waitFor(() =>
      expect(deleteRunSpy).toHaveBeenCalledWith(CELL_ID, "run-1"),
    );
    await waitFor(() => expect(screen.getAllByRole("tab")).toHaveLength(1));
    expect(
      await ctx.storage.readText(sidecarPathFor(DOC_PATH, "run-1")),
    ).toBeNull();
    // The sibling tab and its body are untouched.
    expect(tabFor("run-2")).toHaveTextContent("run 2");
    expect(screen.getByRole("tabpanel")).toHaveTextContent("second body");
    expect(ctx.model.getSnapshot().runs["run-2"]).toBeDefined();
  });
});
