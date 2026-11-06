/**
 * Run-tab projection (UIUX.md §2.4/§5.6/§5.7): one pure source of tab meta
 * (ordinal, outcome, time, engine/model, availability) for the strip, the
 * panel and the outline. These tests pin the contract the views rely on.
 */
import { describe, expect, it } from "vitest";

import {
  activeTabOf,
  buildRunTabs,
  formatCompactCount,
  formatRelativeTime,
  newestTab,
  replayIdForEntry,
} from "../../src/models/runTabs";
import {
  DEFAULT_NOTEBOOK_CONFIG,
  type NotebookSnapshot,
  type RunState,
} from "../../src/models/NotebookModel";

function run(overrides: Partial<RunState> & Pick<RunState, "runId" | "cellId" | "phase" | "seq">): RunState {
  return {
    blocks: [],
    headerTree: [],
    markdown: "",
    usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 },
    eventCount: 0,
    ...overrides,
  };
}

function snapshotWith(runs: RunState[], runIds: string[], status: "idle" | "running" | "reconnecting" | "done" = "done"): NotebookSnapshot {
  const cells: NotebookSnapshot["cells"] = {
    "cell-1": {
      kind: "agent",
      id: "cell-1",
      prompt: "Research X",
      status,
      refs: [],
      runIds,
    },
  };
  for (const item of runs) {
    if (item.finalizedCellId !== undefined) {
      cells[item.finalizedCellId] = {
        kind: "markdown",
        id: item.finalizedCellId,
        text: `# output of ${item.runId}`,
        handEdited: false,
        finalizedFromRunId: item.runId,
      };
    }
  }
  return {
    version: 1,
    config: DEFAULT_NOTEBOOK_CONFIG,
    engines: ["dsh-headless"],
    cellIds: ["cell-1", ...runs.map((item) => item.finalizedCellId).filter((id): id is string => id !== undefined)],
    cells,
    runs: Object.fromEntries(runs.map((item) => [item.runId, item])),
    latestRunByCell: runIds.length > 0 ? { "cell-1": runIds[runIds.length - 1]! } : {},
    runHistoryVersion: 0,
    unavailableRuns: {},
  };
}

describe("buildRunTabs", () => {
  it("is chronological, uses the stable ordinal and the display outcome", () => {
    const snapshot = snapshotWith(
      [
        run({ runId: "run-1", cellId: "cell-1", phase: "completed", seq: 1, endedAt: "2026-10-27T10:00:00Z", finalizedCellId: "out-1", model: "sonnet", startedAt: "2026-10-27T09:58:00Z" }),
        run({ runId: "run-3", cellId: "cell-1", phase: "failed", seq: 3, endedAt: "2026-10-27T11:00:00Z", finalizedCellId: "out-3" }),
      ],
      ["run-1", "run-3"],
    );
    const tabs = buildRunTabs(snapshot, "cell-1");
    expect(tabs.map((tab) => tab.runId)).toEqual(["run-1", "run-3"]);
    // A deleted middle run leaves labels stable: run 3 keeps its ordinal.
    expect(tabs.map((tab) => tab.ordinal)).toEqual([1, 3]);
    expect(tabs.map((tab) => tab.outcome)).toEqual(["done", "failed"]);
    expect(tabs[0]!.model).toBe("sonnet");
    expect(tabs[0]!.outputCellId).toBe("out-1");
    expect(tabs[0]!.entryPath).toBe("runs/run-1.ndjson");
  });

  it("falls back to chronology when an old document recorded no ordinal", () => {
    const snapshot = snapshotWith(
      [
        run({ runId: "a", cellId: "cell-1", phase: "completed", seq: 0 }),
        run({ runId: "b", cellId: "cell-1", phase: "cancelled", seq: 0 }),
      ],
      ["a", "b"],
    );
    expect(buildRunTabs(snapshot, "cell-1").map((tab) => tab.ordinal)).toEqual([1, 2]);
  });

  it("reads engine from run-start metadata, then from the start-time capture", () => {
    const withMeta = run({
      runId: "a",
      cellId: "cell-1",
      phase: "completed",
      seq: 1,
      metadata: { engine: "from-metadata", engineVersion: "1", sessionId: "s", cwd: "/" },
    });
    const withoutMeta = run({ runId: "b", cellId: "cell-1", phase: "completed", seq: 2, engine: "captured" });
    const snapshot = snapshotWith([withMeta, withoutMeta], ["a", "b"]);
    expect(buildRunTabs(snapshot, "cell-1").map((tab) => tab.engine)).toEqual(["from-metadata", "captured"]);
  });

  it("marks streaming runs with the live outcome and exposes unavailability", () => {
    const snapshot = snapshotWith(
      [run({ runId: "live", cellId: "cell-1", phase: "streaming", seq: 1, startedAt: "2026-10-27T10:00:00Z" })],
      ["live"],
      "reconnecting",
    );
    snapshot.unavailableRuns["runs/gone.ndjson"] = "not found";
    const tabs = buildRunTabs(snapshot, "cell-1");
    expect(tabs[0]!.outcome).toBe("reconnecting");
    expect(tabs[0]!.streaming).toBe(true);
  });

  it("reports a vanished sidecar as unavailable (meta still renders)", () => {
    const snapshot = snapshotWith(
      [run({ runId: "gone", cellId: "cell-1", phase: "completed", seq: 1 })],
      ["gone"],
    );
    snapshot.unavailableRuns["runs/gone.ndjson"] = "not found";
    const tab = buildRunTabs(snapshot, "cell-1")[0]!;
    expect(tab.unavailable).toBe("not found");
    expect(tab.outcome).toBe("done");
  });

  it("never projects replay runs into tabs", () => {
    const snapshot = snapshotWith(
      [run({ runId: "replay:runs/x.ndjson", cellId: "cell-1", phase: "streaming", seq: 0, replay: true })],
      ["replay:runs/x.ndjson"],
    );
    expect(buildRunTabs(snapshot, "cell-1")).toEqual([]);
  });
});

describe("selection rules", () => {
  const tabs = [
    { runId: "a", ordinal: 1, outcome: "done" as const },
    { runId: "b", ordinal: 2, outcome: "running" as const },
  ] as never as ReturnType<typeof buildRunTabs>;

  it("an explicit older selection is never stolen by the live run", () => {
    expect(activeTabOf(tabs, "a")!.runId).toBe("a");
  });

  it("with no explicit selection the newest tab is active", () => {
    expect(activeTabOf(tabs, undefined)!.runId).toBe("b");
    expect(newestTab(tabs)!.runId).toBe("b");
  });

  it("an unknown selection falls back to the newest tab", () => {
    expect(activeTabOf(tabs, "deleted")!.runId).toBe("b");
  });
});

describe("tab meta formatting", () => {
  const now = new Date("2026-10-27T12:00:00Z").getTime();
  it("formats relative time without a blink-adjacent ladder", () => {
    expect(formatRelativeTime("2026-10-27T11:59:50Z", now)).toBe("just now");
    expect(formatRelativeTime("2026-10-27T11:30:00Z", now)).toBe("30m ago");
    expect(formatRelativeTime("2026-10-27T10:00:00Z", now)).toBe("2h ago");
    expect(formatRelativeTime("2026-10-25T12:00:00Z", now)).toBe("2d ago");
    expect(formatRelativeTime(undefined, now)).toBe("");
  });

  it("compacts token counts for the stats line", () => {
    expect(formatCompactCount(12_400)).toBe("12.4k");
    expect(formatCompactCount(934)).toBe("934");
    expect(formatCompactCount(1_250_000)).toBe("1.3M");
  });
});

describe("replay id namespace", () => {
  it("matches the controller's replayIdFor contract", () => {
    expect(replayIdForEntry("runs/abc.ndjson")).toBe("replay:runs/abc.ndjson");
  });
});
