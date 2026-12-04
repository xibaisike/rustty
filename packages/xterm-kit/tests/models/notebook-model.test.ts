/**
 * NotebookModel tests (task 4.1): fixture event sequences driven into the
 * model, asserting the header tree, per-frame coalescing (multiple chunks in
 * one animation frame → ONE snapshot version), status transitions across the
 * full MVP status set, and sessionId write-back.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { CellEvent } from "../../src/contract/index";
import { DshHeadlessAdapter } from "../../src/engines/dsh-headless";
import {
  type AgentCellState,
  NotebookModel,
  type RunState,
} from "../../src/models/NotebookModel";
import type {
  AgentSectionNode,
  SubagentSectionNode,
} from "../../src/models/outputTree";
import { type FixtureKey, fixtureBytes } from "../helpers/fixtures";

function fixtureEvents(key: FixtureKey): CellEvent[] {
  const adapter = new DshHeadlessAdapter();
  return [...adapter.normalize(fixtureBytes(key)), ...adapter.end()];
}

/** The vitest.setup rAF shim is setTimeout-backed: 20ms always crosses a frame. */
function advanceFrame(): void {
  vi.advanceTimersByTime(20);
}

function runOf(model: NotebookModel, runId: string): RunState {
  const run = model.getSnapshot().runs[runId];
  expect(run, `run ${runId} must exist`).toBeDefined();
  return run!;
}

function agentCellOf(model: NotebookModel, cellId: string): AgentCellState {
  const cell = model.getSnapshot().cells[cellId];
  expect(cell?.kind).toBe("agent");
  return cell as AgentCellState;
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("NotebookModel — cells, snapshot discipline (task 4.1)", () => {
  it("inserts agent cells as idle and markdown cells as plain text", () => {
    const model = new NotebookModel();
    const agentId = model.insertAgentCell({ prompt: "hello" });
    const markdownId = model.insertMarkdownCell({ text: "# notes" });
    const snapshot = model.getSnapshot();
    expect(snapshot.cellIds).toEqual([agentId, markdownId]);
    expect(snapshot.cells[agentId]).toMatchObject({
      kind: "agent",
      prompt: "hello",
      status: "idle",
      refs: [],
      runIds: [],
    });
    expect(snapshot.cells[markdownId]).toMatchObject({
      kind: "markdown",
      text: "# notes",
      handEdited: false,
    });
  });

  it("getSnapshot is reference-stable until a real change", () => {
    const model = new NotebookModel();
    const before = model.getSnapshot();
    expect(model.getSnapshot()).toBe(before);
    const listener = vi.fn();
    model.subscribe(listener);
    model.insertAgentCell();
    const after = model.getSnapshot();
    expect(after).not.toBe(before);
    expect(listener).toHaveBeenCalledTimes(1);
    // no-op mutations neither bump the version nor notify
    const version = after.version;
    model.setCellStatus("missing-cell", "running");
    expect(model.getSnapshot()).toBe(after);
    expect(model.getSnapshot().version).toBe(version);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it("orders, moves, and deletes cells", () => {
    const model = new NotebookModel();
    const a = model.insertAgentCell();
    const b = model.insertAgentCell();
    const c = model.insertMarkdownCell({ atIndex: 1 });
    expect(model.getSnapshot().cellIds).toEqual([a, c, b]);
    model.moveCell(b, 0);
    expect(model.getSnapshot().cellIds).toEqual([b, a, c]);
    model.deleteCell(a);
    expect(model.getSnapshot().cellIds).toEqual([b, c]);
    expect(model.getSnapshot().cells[a]).toBeUndefined();
  });

  it("config holds engine/model/keyRef/contextBlock/cwd and merges patches", () => {
    const model = new NotebookModel({ initialConfig: { cwd: "/ws/root" } });
    expect(model.getSnapshot().config).toMatchObject({
      engine: "dsh-headless",
      cwd: "/ws/root",
      keyRef: "",
    });
    model.setConfig({ model: "qwen3.8-max", keyRef: "deepseek" });
    expect(model.getSnapshot().config).toMatchObject({
      model: "qwen3.8-max",
      keyRef: "deepseek",
      cwd: "/ws/root",
    });
  });

  it("ignores explicit undefined config values instead of clobbering defaults", () => {
    // TS allows `{ cwd: undefined }` in a Partial; it must mean "unset".
    const model = new NotebookModel({
      initialConfig: { cwd: undefined, engine: undefined },
    });
    expect(model.getSnapshot().config).toMatchObject({
      engine: "dsh-headless",
      cwd: "",
    });

    model.setConfig({ cwd: undefined, model: undefined });
    const unchanged = model.getSnapshot();
    expect(unchanged.config.cwd).toBe("");
    const version = unchanged.version;
    model.setConfig({ cwd: undefined }); // all-undefined patch is a no-op
    expect(model.getSnapshot().version).toBe(version);

    model.hydrate({ config: { cwd: undefined }, cells: [] });
    expect(model.getSnapshot().config.cwd).toBe("");
  });

  it("sets and clears an agent cell title", () => {
    const model = new NotebookModel();
    const cellId = model.insertAgentCell({ prompt: "hello" });

    model.setCellTitle(cellId, "A useful title");
    expect(agentCellOf(model, cellId).title).toBe("A useful title");

    model.setCellTitle(cellId, undefined);
    expect(agentCellOf(model, cellId).title).toBeUndefined();
  });
});

describe("NotebookModel — run streaming (task 4.1)", () => {
  it("beginRun flips the cell to running and opens an empty streaming run", () => {
    const model = new NotebookModel();
    const cellId = model.insertAgentCell({ prompt: "go" });
    model.beginRun(cellId, "r1");
    const cell = agentCellOf(model, cellId);
    const run = runOf(model, "r1");
    expect(cell.status).toBe("running");
    expect(cell.runIds).toEqual(["r1"]);
    expect(run.phase).toBe("streaming");
    expect(run.markdown).toBe("# agent");
    expect(run.headerTree).toEqual([
      { kind: "agent", id: "run-r1", title: "agent", level: 1, children: [] },
    ]);
    expect(model.getSnapshot().latestRunByCell[cellId]).toBe("r1");
    expect(() => model.beginRun("missing", "rX")).toThrow(/unknown agent cell/);
  });

  it("drives the tools fixture: header tree, blocks, draft markdown, usage, sessionId, done", () => {
    const model = new NotebookModel();
    const cellId = model.insertAgentCell({
      prompt: "list files, then reply ok",
    });
    model.beginRun(cellId, "r1");
    model.applyEvents("r1", fixtureEvents("successTools"));
    advanceFrame();

    const run = runOf(model, "r1");
    expect(run.phase).toBe("completed");
    expect(run.eventCount).toBe(19);
    expect(run.metadata).toEqual({
      engine: "dsh-headless",
      engineVersion: "0.2.1-rc.2",
      sessionId: "session-befa5847-6805-4458-97fd-1ca7bc337250",
      cwd: "/tmp/dsh-fixture-ws",
    });
    // blocks: thinking, tool(bash), thinking, tool(glob), thinking, text
    expect(run.blocks.map((b) => b.kind)).toEqual([
      "message",
      "tool",
      "message",
      "tool",
      "message",
      "message",
    ]);
    // header tree: agent section with the two tool blocks as first-class children
    expect(run.headerTree).toEqual([
      {
        kind: "agent",
        id: "run-r1",
        title: "dsh-headless",
        level: 1,
        children: [
          {
            kind: "tool",
            id: "h-tool-toolu_e908160e1c4e46c2b09f77f2",
            title: "tool: bash",
            tool: "bash",
            callId: "toolu_e908160e1c4e46c2b09f77f2",
            status: "error",
          },
          {
            kind: "tool",
            id: "h-tool-toolu_069f7c5fd557438daeb40d55",
            title: "tool: glob",
            tool: "glob",
            callId: "toolu_069f7c5fd557438daeb40d55",
            status: "completed",
          },
        ],
      },
    ]);
    // streaming draft markdown (no footer yet while streaming; footer is 4.2's finalized cell)
    expect(run.markdown).toContain("# dsh-headless");
    expect(run.markdown).toContain(
      "> [tool: bash] call=toolu_e908160e1c4e46c2b09f77f2 status=error",
    );
    expect(run.markdown).toContain("> **[thinking]**");
    expect(run.markdown).toContain("alpha.txt");
    // accumulated usage totals: 1422+171+248 in, 67+53+82 out
    expect(run.usage).toEqual({
      inputTokens: 1841,
      outputTokens: 202,
      cacheReadTokens: 18176,
      cacheWriteTokens: 0,
    });
    expect(run.finalText).toContain("ok");
    // sessionId write-back + terminal status
    const cell = agentCellOf(model, cellId);
    expect(cell.sessionId).toBe("session-befa5847-6805-4458-97fd-1ca7bc337250");
    expect(cell.status).toBe("done");
  });

  it("coalesces many chunks within ONE animation frame into ONE snapshot version", () => {
    const model = new NotebookModel();
    const cellId = model.insertAgentCell();
    model.beginRun(cellId, "r1");
    const listener = vi.fn();
    model.subscribe(listener);
    const versionBefore = model.getSnapshot().version;

    const chunk = (text: string): CellEvent => ({
      type: "message-chunk",
      kind: "text",
      text,
    });
    model.applyEvent("r1", chunk("a"));
    model.applyEvent("r1", chunk("b"));
    model.applyEvent("r1", chunk("c"));
    model.applyEvent("r1", chunk("d"));
    model.applyEvent("r1", chunk("e"));
    // nothing applied yet: the buffer waits for the frame
    expect(model.getSnapshot().version).toBe(versionBefore);
    expect(listener).not.toHaveBeenCalled();
    expect(runOf(model, "r1").blocks).toEqual([]);

    advanceFrame();
    expect(model.getSnapshot().version).toBe(versionBefore + 1); // ONE version for five chunks
    expect(listener).toHaveBeenCalledTimes(1);
    // consecutive same-kind chunks merged into one block
    expect(runOf(model, "r1").blocks).toEqual([
      { kind: "message", chunkKind: "text", text: "abcde" },
    ]);
    expect(runOf(model, "r1").markdown).toContain("abcde");
  });

  it("coalesces events across CONCURRENT runs into a single frame snapshot", () => {
    const model = new NotebookModel();
    const cellA = model.insertAgentCell();
    const cellB = model.insertAgentCell();
    model.beginRun(cellA, "rA");
    model.beginRun(cellB, "rB");
    const versionBefore = model.getSnapshot().version;
    model.applyEvent("rA", { type: "message-chunk", kind: "text", text: "A1" });
    model.applyEvent("rB", { type: "message-chunk", kind: "text", text: "B1" });
    model.applyEvent("rA", { type: "message-chunk", kind: "text", text: "A2" });
    advanceFrame();
    expect(model.getSnapshot().version).toBe(versionBefore + 1); // one frame, both runs
    expect(runOf(model, "rA").markdown).toContain("A1A2");
    expect(runOf(model, "rB").markdown).toContain("B1");
  });

  it("splits message blocks on kind change (text vs thinking)", () => {
    const model = new NotebookModel();
    const cellId = model.insertAgentCell();
    model.beginRun(cellId, "r1");
    model.applyEvents("r1", [
      { type: "message-chunk", kind: "text", text: "a" },
      { type: "message-chunk", kind: "text", text: "b" },
      { type: "message-chunk", kind: "thinking", text: "t" },
      { type: "message-chunk", kind: "text", text: "c" },
    ]);
    advanceFrame();
    expect(runOf(model, "r1").blocks).toEqual([
      { kind: "message", chunkKind: "text", text: "ab" },
      { kind: "message", chunkKind: "thinking", text: "t" },
      { kind: "message", chunkKind: "text", text: "c" },
    ]);
  });

  it("drives the AUTH error fixture: failed status with structured error", () => {
    const model = new NotebookModel();
    const cellId = model.insertAgentCell();
    model.beginRun(cellId, "r1");
    model.applyEvents("r1", fixtureEvents("errorAuth"));
    advanceFrame();
    const run = runOf(model, "r1");
    expect(run.phase).toBe("failed");
    expect(run.error).toMatchObject({ code: "AUTH", status: 401 });
    expect(run.error?.message).toContain("Authentication Fails");
    expect(agentCellOf(model, cellId).status).toBe("failed");
    // sessionId write-back happens on error paths too (resume the conversation later)
    expect(agentCellOf(model, cellId).sessionId).toBe(
      "session-6d189855-a116-44f7-bc54-fcb4eb9b6188",
    );
  });

  it("drives the MISSING_CREDENTIAL fixture: failed with that code", () => {
    const model = new NotebookModel();
    const cellId = model.insertAgentCell();
    model.beginRun(cellId, "r1");
    model.applyEvents("r1", fixtureEvents("errorMissingCredential"));
    advanceFrame();
    expect(runOf(model, "r1").error?.code).toBe("MISSING_CREDENTIAL");
    expect(agentCellOf(model, cellId).status).toBe("failed");
  });

  it("cancelling keeps the streamed text and marks the cell cancelled", () => {
    const model = new NotebookModel();
    const cellId = model.insertAgentCell();
    model.beginRun(cellId, "r1");
    const events = fixtureEvents("successTools");
    model.applyEvents("r1", events.slice(0, 6)); // through the first tool_result
    advanceFrame();
    model.markRunCancelled("r1");
    const run = runOf(model, "r1");
    expect(run.phase).toBe("cancelled");
    expect(agentCellOf(model, cellId).status).toBe("cancelled");
    // partial output preserved
    expect(run.markdown).toContain("> **[thinking]**");
    expect(run.blocks.some((b) => b.kind === "tool")).toBe(true);
  });

  it("derives nested subagent sections from optional subagent events", () => {
    const model = new NotebookModel();
    const cellId = model.insertAgentCell();
    model.beginRun(cellId, "r1");
    model.applyEvents("r1", [
      {
        type: "run-start",
        engine: "e",
        engineVersion: "1.0",
        sessionId: "s",
        cwd: "/w",
      },
      { type: "message-chunk", kind: "text", text: "delegating" },
      { type: "subagent-start", subagentId: "sub-1", name: "Researcher" },
      { type: "tool-call", callId: "t1", tool: "web_search" },
      {
        type: "tool-call-update",
        callId: "t1",
        status: "completed",
        result: "found",
      },
      { type: "subagent-end", subagentId: "sub-1", status: "completed" },
      { type: "message-chunk", kind: "text", text: "done" },
      {
        type: "status",
        phase: "turn_end",
        turn: 1,
        reason: { kind: "completed" },
      },
      { type: "final", text: "done" },
      { type: "run-end", status: "completed" },
    ]);
    advanceFrame();
    const run = runOf(model, "r1");
    const agentNode = run.headerTree[0]!;
    expect(agentNode.kind).toBe("agent");
    const agent = agentNode as AgentSectionNode;
    expect(agent.children).toHaveLength(1);
    const subNode = agent.children[0]!;
    expect(subNode.kind).toBe("subagent");
    const sub = subNode as SubagentSectionNode;
    expect(sub).toMatchObject({
      kind: "subagent",
      id: "sub-researcher",
      title: "Researcher",
      level: 2,
    });
    expect(sub.children).toEqual([
      {
        kind: "tool",
        id: "h-tool-t1",
        title: "tool: web_search",
        tool: "web_search",
        callId: "t1",
        status: "completed",
      },
    ]);
    expect(run.markdown).toContain("## sub: Researcher");
    expect(run.phase).toBe("completed");
  });

  it("exposes reconnecting/interrupted through setCellStatus for tasks 7.x/8.3", () => {
    const model = new NotebookModel();
    const cellId = model.insertAgentCell();
    model.beginRun(cellId, "r1");
    model.setCellStatus(cellId, "reconnecting");
    expect(agentCellOf(model, cellId).status).toBe("reconnecting");
    model.setCellStatus(cellId, "running");
    expect(agentCellOf(model, cellId).status).toBe("running");
    model.setCellStatus(cellId, "interrupted");
    expect(agentCellOf(model, cellId).status).toBe("interrupted");
    // the full status vocabulary exists in one type
    const all: import("../../src/models/NotebookModel").CellStatus[] = [
      "idle",
      "running",
      "reconnecting",
      "cancelled",
      "interrupted",
      "failed",
      "done",
    ];
    expect(all).toHaveLength(7);
  });

  it("drops events for unknown runs without throwing or bumping the version", () => {
    const model = new NotebookModel();
    const version = model.getSnapshot().version;
    model.applyEvent("no-such-run", {
      type: "message-chunk",
      kind: "text",
      text: "x",
    });
    advanceFrame();
    expect(model.getSnapshot().version).toBe(version);
  });

  it("flushNow applies queued events without waiting for the frame", () => {
    const model = new NotebookModel();
    const cellId = model.insertAgentCell();
    model.beginRun(cellId, "r1");
    model.applyEvent("r1", {
      type: "message-chunk",
      kind: "text",
      text: "now",
    });
    model.flushNow();
    expect(runOf(model, "r1").markdown).toContain("now");
  });
});
