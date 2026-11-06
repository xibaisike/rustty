/**
 * Contract v0 validation (task 2.2).
 *
 * The contract is frozen against the REAL fixture bytes: every line of every
 * committed DSH capture must map into a guard-valid contract event, and
 * malformed / unknown lines must degrade to raw-fallback without throwing.
 * The raw→contract mapping used here is a deliberate TEST-LOCAL ORACLE (an
 * independent restatement of the fixture README's schema notes) so this test
 * keeps telling the truth even if the production adapter (task 3.1) drifts.
 */
import { describe, expect, it } from "vitest";

import {
  CELL_EVENT_CONTRACT_VERSION,
  isCellEvent,
  isErrorDetail,
  isLifecycleStatusEvent,
  isMessageChunkEvent,
  isRawFallbackEvent,
  isRunEndEvent,
  isRunStartEvent,
  isSubagentEndEvent,
  isSubagentStartEvent,
  isTokenUsage,
  isToolCallEvent,
  isToolCallUpdateEvent,
  isTurnEndReason,
  rawFallback,
  safeParseNdjsonLine,
  type CellEvent,
  type MessageChunkEvent,
  type RunEndEvent,
  type RunStartEvent,
  type ToolCallEvent,
  type ToolCallUpdateEvent,
} from "../../src/contract/index";
import { ALL_FIXTURE_KEYS, fixtureLines, type FixtureKey } from "../helpers/fixtures";

// Run-metadata the fixtures were sampled with (tests/fixtures/README.md).
const FIXTURE_ENGINE = "dsh-headless";
const FIXTURE_ENGINE_VERSION = "0.2.1-rc.2";

type Json = Record<string, any>;

/** Test-local oracle: raw DSH line JSON → contract event candidate. */
function oracleMapToContract(parsed: Json): unknown {
  switch (parsed.type) {
    case "session":
      return {
        type: "run-start",
        engine: FIXTURE_ENGINE,
        engineVersion: FIXTURE_ENGINE_VERSION,
        sessionId: parsed.sessionId,
        cwd: parsed.cwd,
      };
    case "status": {
      const event: Json = { type: "status", phase: parsed.phase };
      if (parsed.turn !== undefined) event.turn = parsed.turn;
      if (parsed.step !== undefined) event.step = parsed.step;
      if (parsed.usage !== undefined) event.usage = parsed.usage;
      if (parsed.reason !== undefined) event.reason = parsed.reason;
      return event;
    }
    case "thinking":
      return { type: "message-chunk", kind: "thinking", text: parsed.text };
    case "text":
      return { type: "message-chunk", kind: "text", text: parsed.text };
    case "tool_call": {
      const event: Json = { type: "tool-call", callId: parsed.callId, tool: parsed.tool };
      if (parsed.input !== undefined) event.input = parsed.input;
      return event;
    }
    case "tool_result": {
      const event: Json = { type: "tool-call-update", callId: parsed.callId, status: parsed.status };
      if (parsed.result !== undefined) event.result = parsed.result;
      return event;
    }
    case "final":
      return { type: "final", text: parsed.text };
    default:
      return parsed; // unknown engine type → must fail the guard
  }
}

function oracleEventsForFixture(key: FixtureKey): CellEvent[] {
  return fixtureLines(key).map((line) => {
    const parsed = safeParseNdjsonLine(line);
    expect(parsed.ok, `fixture line must parse as JSON: ${line.slice(0, 80)}`).toBe(true);
    const mapped = oracleMapToContract(parsed.ok ? (parsed.value as Json) : {});
    expect(isCellEvent(mapped), `fixture line must map into contract v0: ${line.slice(0, 80)}`).toBe(true);
    return mapped as CellEvent; // guard asserted above
  });
}

describe("cell event contract v0 — guards (task 2.2)", () => {
  it("carries the frozen contract version", () => {
    expect(CELL_EVENT_CONTRACT_VERSION).toBe("v0");
  });

  it("accepts a valid instance of every contract event kind", () => {
    const events: unknown[] = [
      {
        type: "run-start",
        engine: FIXTURE_ENGINE,
        engineVersion: FIXTURE_ENGINE_VERSION,
        sessionId: "session-1",
        cwd: "/w",
      },
      { type: "status", phase: "turn_start", turn: 1 },
      { type: "status", phase: "step_start", turn: 1, step: 2 },
      {
        type: "status",
        phase: "step_end",
        turn: 1,
        step: 2,
        usage: { inputTokens: 1, outputTokens: 2, cacheReadTokens: 0, cacheWriteTokens: 0, totalTokens: 3 },
      },
      { type: "status", phase: "turn_end", turn: 1, reason: { kind: "completed" } },
      {
        type: "status",
        phase: "turn_end",
        turn: 1,
        reason: { kind: "error", error: { code: "AUTH", message: "nope", status: 401 } },
      },
      { type: "message-chunk", kind: "text", text: "ok" },
      { type: "message-chunk", kind: "thinking", text: "hm" },
      { type: "tool-call", callId: "c1", tool: "bash", input: { command: "ls" } },
      { type: "tool-call", callId: "c1", tool: "bash" },
      { type: "tool-call-update", callId: "c1", status: "completed", result: "done" },
      { type: "tool-call-update", callId: "c1", status: "error" },
      { type: "subagent-start", subagentId: "s1", name: "researcher" },
      { type: "subagent-end", subagentId: "s1", status: "completed" },
      { type: "final", text: "ok" },
      { type: "run-end", status: "completed" },
      { type: "run-end", status: "error", error: { code: "AUTH", message: "nope" } },
      { type: "raw-fallback", reason: "unknown-type", raw: "{\"type\":\"mystery\"}" },
    ];
    for (const event of events) {
      expect(isCellEvent(event), JSON.stringify(event)).toBe(true);
    }
    // individual guards agree with the union guard
    expect(isRunStartEvent(events[0])).toBe(true);
    expect(isLifecycleStatusEvent(events[1])).toBe(true);
    expect(isMessageChunkEvent(events[6])).toBe(true);
    expect(isToolCallEvent(events[8])).toBe(true);
    expect(isToolCallUpdateEvent(events[10])).toBe(true);
    expect(isSubagentStartEvent(events[12])).toBe(true);
    expect(isSubagentEndEvent(events[13])).toBe(true);
    expect(isRunEndEvent(events[15])).toBe(true);
    expect(isRawFallbackEvent(events[17])).toBe(true);
    expect(isTokenUsage({ totalTokens: 5 })).toBe(true);
    expect(isTurnEndReason({ kind: "completed" })).toBe(true);
    expect(isErrorDetail({ code: "X", message: "m" })).toBe(true);
  });

  it("rejects schema-invalid shapes without throwing", () => {
    const invalid: unknown[] = [
      { type: "run-start", sessionId: "s", cwd: "/w" }, // missing engine/engineVersion
      { type: "run-start", engine: "e", engineVersion: 1, sessionId: "s", cwd: "/w" },
      { type: "status", phase: "turn_pause" }, // unknown phase
      { type: "status", phase: "turn_start", turn: "one" }, // non-int turn
      { type: "status", phase: "step_end", usage: { inputTokens: "many" } },
      { type: "status", phase: "turn_end", reason: { kind: "error", error: { message: "no code" } } },
      { type: "message-chunk", kind: "audio", text: "x" }, // unknown kind
      { type: "message-chunk", kind: "text", text: 42 },
      { type: "tool-call", callId: "c1" }, // missing tool
      { type: "tool-call-update", callId: "c1", status: "running" }, // unknown status
      { type: "tool-call-update", callId: "c1", status: "completed", result: { nested: true } }, // v0: string only
      { type: "subagent-start", name: "no id" },
      { type: "subagent-end", subagentId: "s1", status: "exploded" },
      { type: "final" }, // missing text
      { type: "run-end", status: "error" }, // error detail required
      { type: "run-end", status: "unknown" },
      { type: "raw-fallback", reason: "because", raw: "x" },
      { type: "raw-fallback", reason: "unknown-type" }, // missing raw
    ];
    for (const value of invalid) {
      expect(() => isCellEvent(value)).not.toThrow();
      expect(isCellEvent(value), JSON.stringify(value)).toBe(false);
    }
  });

  it("guards never throw on arbitrary garbage", () => {
    const garbage: unknown[] = [
      undefined,
      null,
      0,
      -1,
      NaN,
      "",
      "run-start",
      true,
      [],
      [1, 2, 3],
      {},
      { type: null },
      { type: "run-start" },
      { type: "status", phase: null },
      new Uint8Array(2),
      () => {},
      Symbol("x"),
      new Date(),
    ];
    for (const value of garbage) {
      expect(() => isCellEvent(value)).not.toThrow();
      expect(isCellEvent(value)).toBe(false);
    }
  });
});

describe("cell event contract v0 — frozen against real fixture bytes (task 2.2)", () => {
  it("validates every line of every fixture into contract events", () => {
    for (const key of ALL_FIXTURE_KEYS) {
      const events = oracleEventsForFixture(key);
      expect(events.length).toBeGreaterThan(0);
      // first contract event of every DSH run is the run-start (session-first)
      expect(events[0]?.type).toBe("run-start");
      // every mapped event passes the union guard (belt: oracle checked already)
      for (const event of events) expect(isCellEvent(event)).toBe(true);
    }
  });

  it("success fixtures contain message content beyond session/status/final", () => {
    for (const key of ["successSimple", "successTools"] as const) {
      const events = oracleEventsForFixture(key);
      const chunks = events.filter((e): e is MessageChunkEvent => e.type === "message-chunk");
      expect(chunks.length).toBeGreaterThan(0);
      expect(chunks.some((c) => c.kind === "text")).toBe(true);
      expect(chunks.some((c) => c.kind === "thinking")).toBe(true);
      expect(events.some((e) => e.type === "final")).toBe(true);
    }
  });

  it("tools fixture carries the tool lifecycle with both result statuses", () => {
    const events = oracleEventsForFixture("successTools");
    const calls = events.filter((e): e is ToolCallEvent => e.type === "tool-call");
    const updates = events.filter((e): e is ToolCallUpdateEvent => e.type === "tool-call-update");
    expect(calls).toHaveLength(2);
    expect(updates).toHaveLength(2);
    expect(updates.map((u) => u.status).sort()).toEqual(["completed", "error"]);
    // callIds correlate 1:1
    const callIds = calls.map((c) => c.callId);
    expect(updates.map((u) => u.callId).sort()).toEqual([...callIds].sort());
  });

  it("error fixtures carry the structured turn_end reason and capture sessionId", () => {
    // NOTE: fixtures were reorganized mid-implementation (lead, 21:03):
    // dsh-error-auth.ndjson holds the AUTH/401 capture; the renamed
    // dsh-error-missing-credential.ndjson now holds a true MISSING_CREDENTIAL
    // capture whose error detail has NO status field.
    const expectations: Record<string, { code: string; status?: number; messagePart: string }> = {
      errorAuth: { code: "AUTH", status: 401, messagePart: "Authentication Fails" },
      errorMissingCredential: { code: "MISSING_CREDENTIAL", messagePart: "no API key for provider route" },
    };
    for (const [key, expected] of Object.entries(expectations)) {
      const events = oracleEventsForFixture(key as FixtureKey);
      const start = events[0] as RunStartEvent;
      expect(start.type).toBe("run-start");
      expect(start.sessionId).toMatch(/^session-[0-9a-f-]{36}$/);
      expect(start.engineVersion).toBe(FIXTURE_ENGINE_VERSION);
      const turnEnd = events.find(
        (e): e is Extract<CellEvent, { type: "status" }> => e.type === "status" && e.phase === "turn_end",
      );
      expect(turnEnd?.reason?.kind).toBe("error");
      if (turnEnd?.reason?.kind === "error") {
        // contract v0 freezes the REAL bytes
        expect(turnEnd.reason.error.code, key).toBe(expected.code);
        expect(turnEnd.reason.error.status, key).toBe(expected.status);
        expect(turnEnd.reason.error.message, key).toContain(expected.messagePart);
      }
      // error runs end with an empty final event in the fixtures
      const final = events.find((e) => e.type === "final");
      expect(final, key).toBeDefined();
      expect((final as { text: string }).text).toBe("");
    }
  });

  it("step_end without usage (error fixtures) still validates", () => {
    for (const key of ["errorAuth", "errorMissingCredential"] as const) {
      const events = oracleEventsForFixture(key);
      const stepEnd = events.find((e) => e.type === "status" && (e as { phase: string }).phase === "step_end");
      expect(stepEnd, key).toBeDefined();
      expect((stepEnd as { usage?: unknown }).usage).toBeUndefined();
      expect(isLifecycleStatusEvent(stepEnd)).toBe(true);
    }
  });
});

describe("raw-fallback containment (task 2.2, spec: malformed/unknown never crash)", () => {
  it("routes a malformed line into raw-fallback without throwing", () => {
    const line = "{this is not json";
    let result!: ReturnType<typeof safeParseNdjsonLine>;
    expect(() => {
      result = safeParseNdjsonLine(line);
    }).not.toThrow();
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(isRawFallbackEvent(result.event)).toBe(true);
      expect(result.event.reason).toBe("malformed-json");
      expect(result.event.raw).toBe(line); // preserved verbatim
    }
  });

  it("routes an unknown event type into raw-fallback without throwing", () => {
    const line = JSON.stringify({ type: "mystery", payload: [1, 2, 3] });
    const parsed = safeParseNdjsonLine(line);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(isCellEvent(oracleMapToContract(parsed.value as Json))).toBe(false);
      const fallback = rawFallback(line, "unknown-type");
      expect(isRawFallbackEvent(fallback)).toBe(true);
      expect(fallback.raw).toBe(line);
    }
  });

  it("safeParseNdjsonLine survives hostile inputs", () => {
    for (const line of ["", "   ", "\u0000", '{"type":', "[1,2,", '"unterminated']) {
      expect(() => safeParseNdjsonLine(line)).not.toThrow();
    }
    // empty string parses to a raw-fallback, never to an event
    const empty = safeParseNdjsonLine("");
    expect(empty.ok).toBe(false);
  });

  it("raw-fallback events are themselves valid contract events", () => {
    for (const reason of ["malformed-json", "unknown-type", "schema-invalid"] as const) {
      const event = rawFallback("raw-bytes", reason);
      expect(isCellEvent(event)).toBe(true);
    }
  });

  it("run-end requires structured error detail for error status", () => {
    const bad: RunEndEvent = { type: "run-end", status: "error" };
    expect(isRunEndEvent(bad)).toBe(false);
    const good: RunEndEvent = { type: "run-end", status: "error", error: { code: "C", message: "m" } };
    expect(isRunEndEvent(good)).toBe(true);
  });
});
