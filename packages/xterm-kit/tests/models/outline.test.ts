/**
 * deriveOutline unit tests (UIUX.md §5.6): the rail is a map of the finished
 * document — cell → run tab → that run's header tree — not a flattened file
 * tree. Fixture-driven for live runs (real header trees), hydrate-driven for
 * historical runs (run entry only, no re-derived tree).
 */
import { describe, expect, it } from "vitest";

import type { CellEvent } from "../../src/contract/index";
import { DshHeadlessAdapter } from "../../src/engines/dsh-headless";
import type {
  CellState,
  HydratedCell,
  HydratedRun,
} from "../../src/models/NotebookModel";
import { NotebookModel } from "../../src/models/NotebookModel";
import {
  CELL_LABEL_MAX_CHARS,
  cellAnchorId,
  cellLabelOf,
  deriveOutline,
  runBlockAnchorId,
  runEntryLabel,
  UNTITLED_CELL_LABEL,
} from "../../src/models/outline";
import { type FixtureKey, fixtureBytes } from "../helpers/fixtures";

function replay(
  model: NotebookModel,
  cellId: string,
  runId: string,
  key: FixtureKey,
): void {
  model.beginRun(cellId, runId);
  const adapter = new DshHeadlessAdapter();
  model.applyEvents(runId, [
    ...adapter.normalize(fixtureBytes(key)),
    ...adapter.end(),
  ]);
  model.flushNow(); // synchronous: derivation without rAF
}

function hydrate(
  cells: HydratedCell[],
  runs: HydratedRun[] = [],
): NotebookModel {
  const model = new NotebookModel();
  model.hydrate({ cells, runs });
  return model;
}

describe("cellLabelOf", () => {
  it("takes the first meaningful line and strips heading markers", () => {
    expect(
      cellLabelOf({
        kind: "agent",
        id: "a",
        prompt: "\n\n   #   Plan the migration  \nbody",
        status: "idle",
        refs: [],
        runIds: [],
      }),
    ).toBe("Plan the migration");
    expect(
      cellLabelOf({
        kind: "agent",
        id: "a",
        prompt: "> quoted first line\nrest",
        status: "idle",
        refs: [],
        runIds: [],
      }),
    ).toBe("quoted first line");
  });

  it("collapses whitespace and falls back for an empty prompt", () => {
    const spaced: CellState = {
      kind: "agent",
      id: "a",
      prompt: "  fix   the\tparser ",
      status: "idle",
      refs: [],
      runIds: [],
    };
    expect(cellLabelOf(spaced)).toBe("fix the parser");
    for (const prompt of ["", "   \n\t\n ", "###"]) {
      expect(
        cellLabelOf({
          kind: "agent",
          id: "a",
          prompt,
          status: "idle",
          refs: [],
          runIds: [],
        }),
      ).toBe(UNTITLED_CELL_LABEL);
    }
    expect(cellLabelOf(undefined)).toBe(UNTITLED_CELL_LABEL);
  });

  it("caps the label at the rail budget without splitting characters", () => {
    const label = cellLabelOf({
      kind: "agent",
      id: "a",
      prompt: "x".repeat(80),
      status: "idle",
      refs: [],
      runIds: [],
    });
    expect(Array.from(label)).toHaveLength(CELL_LABEL_MAX_CHARS);
    expect(label.endsWith("…")).toBe(true);
    expect(label.startsWith("x".repeat(CELL_LABEL_MAX_CHARS - 1))).toBe(true);
    expect(
      cellLabelOf({
        kind: "agent",
        id: "a",
        prompt: "x".repeat(CELL_LABEL_MAX_CHARS),
        status: "idle",
        refs: [],
        runIds: [],
      }),
    ).toBe("x".repeat(CELL_LABEL_MAX_CHARS));
  });

  it("labels markdown and terminal cells from their own content", () => {
    expect(
      cellLabelOf({
        kind: "markdown",
        id: "m",
        text: "# Notes\nbody",
        handEdited: false,
      }),
    ).toBe("Notes");
    expect(cellLabelOf({ kind: "xterm", id: "t", title: "build shell" })).toBe(
      "build shell",
    );
  });
});

describe("deriveOutline — cell → run → header tree", () => {
  it("nests a finished run's header tree under its run entry (tools fixture)", () => {
    const model = new NotebookModel();
    const cellId = model.insertAgentCell({ prompt: "# list files\nand reply" });
    replay(model, cellId, "r1", "successTools");

    const outline = deriveOutline(model.getSnapshot());
    expect(outline).toHaveLength(5);
    expect(outline[0]).toMatchObject({
      id: cellAnchorId(cellId),
      label: "list files",
      level: 1,
      kind: "cell",
      cellId,
    });
    expect(outline[0]?.runId).toBeUndefined();
    expect(outline[1]).toMatchObject({
      id: runBlockAnchorId(cellId),
      label: "run 1 · done",
      level: 2,
      kind: "run",
      cellId,
      runId: "r1",
      ordinal: 1,
      outcome: "done",
    });
    expect(outline[1]?.startedAt).toEqual(expect.any(String));
    expect(outline[1]?.endedAt).toEqual(expect.any(String));
    expect(outline[2]).toEqual({
      id: "run-r1",
      label: "dsh-headless",
      level: 3,
      kind: "agent",
      cellId,
      runId: "r1",
    });
    expect(outline[3]).toMatchObject({
      id: "h-tool-toolu_e908160e1c4e46c2b09f77f2",
      label: "tool: bash",
      level: 4,
      kind: "tool",
      status: "error",
      cellId,
      runId: "r1",
    });
    expect(outline[4]).toMatchObject({
      id: "h-tool-toolu_069f7c5fd557438daeb40d55",
      label: "tool: glob",
      level: 4,
      kind: "tool",
      status: "completed",
      cellId,
      runId: "r1",
    });
  });

  it("nests subagent sections one level below the agent, tools one below that", () => {
    const model = new NotebookModel();
    const cellId = model.insertAgentCell({ prompt: "research" });
    model.beginRun(cellId, "r1");
    const events: CellEvent[] = [
      {
        type: "run-start",
        engine: "e",
        engineVersion: "1",
        sessionId: "s",
        cwd: "/w",
      },
      { type: "subagent-start", subagentId: "sub-1", name: "Researcher" },
      { type: "tool-call", callId: "t1", tool: "web_search" },
      {
        type: "tool-call-update",
        callId: "t1",
        status: "completed",
        result: "found",
      },
      { type: "subagent-end", subagentId: "sub-1", status: "completed" },
      { type: "tool-call", callId: "t2", tool: "bash" },
      { type: "run-end", status: "completed" },
    ];
    model.applyEvents("r1", events);
    model.flushNow();

    const outline = deriveOutline(model.getSnapshot());
    expect(
      outline.map((entry) => [entry.kind, entry.level, entry.label]),
    ).toEqual([
      ["cell", 1, "research"],
      ["run", 2, "run 1 · done"],
      ["agent", 3, "e"],
      ["subagent", 4, "Researcher"],
      ["tool", 5, "tool: web_search"],
      ["tool", 4, "tool: bash"],
    ]);
  });

  it("lists one run entry per tab in chronological order, each with its own tree", () => {
    const model = new NotebookModel();
    const cellId = model.insertAgentCell({ prompt: "research" });
    replay(model, cellId, "r1", "successSimple"); // done, agent section only
    replay(model, cellId, "r2", "successTools"); // done, agent + two tools

    const outline = deriveOutline(model.getSnapshot());
    expect(
      outline.map((entry) => [entry.kind, entry.level, entry.label]),
    ).toEqual([
      ["cell", 1, "research"],
      ["run", 2, "run 1 · done"],
      ["agent", 3, "dsh-headless"],
      ["run", 2, "run 2 · done"],
      ["agent", 3, "dsh-headless"],
      ["tool", 4, "tool: bash"],
      ["tool", 4, "tool: glob"],
    ]);
    expect(
      outline
        .filter((entry) => entry.kind === "run")
        .map((entry) => entry.ordinal),
    ).toEqual([1, 2]);
  });

  it("shows a hydrated (historical) run as an entry with no re-derived tree", () => {
    const model = hydrate(
      [{ kind: "agent", id: "cell-a", prompt: "old thought", runIds: ["r1"] }],
      [
        {
          runId: "r1",
          cellId: "cell-a",
          phase: "completed",
          seq: 1,
          finalizedCellId: undefined,
        },
      ],
    );
    const outline = deriveOutline(model.getSnapshot());
    expect(outline).toEqual([
      {
        id: "cell-cell-a",
        label: "old thought",
        level: 1,
        kind: "cell",
        cellId: "cell-a",
      },
      {
        id: "cell-output-cell-a",
        label: "run 1 · done",
        level: 2,
        kind: "run",
        cellId: "cell-a",
        runId: "r1",
        ordinal: 1,
        outcome: "done",
      },
    ]);
  });

  it("orders cells by document order and keeps each cell's runs under it", () => {
    const model = hydrate(
      [
        {
          kind: "agent",
          id: "cell-a",
          prompt: "first thought",
          runIds: ["a1", "a2"],
        },
        { kind: "markdown", id: "note", text: "# plain notes" }, // contributes nothing
        { kind: "xterm", id: "term", title: "shell" }, // contributes nothing
        {
          kind: "agent",
          id: "cell-b",
          prompt: "second thought",
          runIds: ["b1"],
        },
      ],
      [
        { runId: "a1", cellId: "cell-a", phase: "completed", seq: 1 },
        { runId: "a2", cellId: "cell-a", phase: "failed", seq: 2 },
        { runId: "b1", cellId: "cell-b", phase: "cancelled", seq: 1 },
      ],
    );
    const outline = deriveOutline(model.getSnapshot());
    expect(
      outline.map((entry) => [
        entry.kind,
        entry.level,
        entry.label,
        entry.cellId,
      ]),
    ).toEqual([
      ["cell", 1, "first thought", "cell-a"],
      ["run", 2, "run 1 · done", "cell-a"],
      ["run", 2, "run 2 · failed", "cell-a"],
      ["cell", 1, "second thought", "cell-b"],
      ["run", 2, "run 1 · cancelled", "cell-b"],
    ]);
  });

  it("a streaming run is mapped with its outcome word and placeholder tree", () => {
    const model = new NotebookModel();
    const cellId = model.insertAgentCell({ prompt: "" });
    model.beginRun(cellId, "r1");
    expect(deriveOutline(model.getSnapshot())).toEqual([
      {
        id: cellAnchorId(cellId),
        label: UNTITLED_CELL_LABEL,
        level: 1,
        kind: "cell",
        cellId,
      },
      {
        id: runBlockAnchorId(cellId),
        label: runEntryLabel(1, "running"),
        level: 2,
        kind: "run",
        cellId,
        runId: "r1",
        ordinal: 1,
        outcome: "running",
        startedAt: expect.any(String),
      },
      {
        id: "run-r1",
        label: "agent",
        level: 3,
        kind: "agent",
        cellId,
        runId: "r1",
      },
    ]);
  });

  it("cells with no runs contribute nothing (the rail maps runs that exist)", () => {
    const model = new NotebookModel();
    model.insertAgentCell({ prompt: "not run yet" });
    expect(deriveOutline(model.getSnapshot())).toEqual([]);
  });

  it("is pure: repeated derivation returns equal entries and never emits", () => {
    const model = new NotebookModel();
    const cellId = model.insertAgentCell({ prompt: "p" });
    replay(model, cellId, "r1", "successTools");
    const snapshot = model.getSnapshot();
    const first = deriveOutline(snapshot);
    const second = deriveOutline(snapshot);
    expect(second).toEqual(first);
    expect(model.getSnapshot()).toBe(snapshot);
  });
});
