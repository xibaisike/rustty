/**
 * DSH headless adapter tests (task 3.1).
 *
 * Replays ALL FOUR committed fixtures through the adapter and asserts the
 * EXACT contract event sequences (frozen bytes → frozen expectations),
 * including sessionId capture and error code/message on the error fixtures.
 * Plus the incremental-buffer guarantees: arbitrary chunk boundaries (byte-
 * by-byte included, which splits multi-byte UTF-8), CRLF carrying, malformed
 * / unknown / schema-invalid containment, and truncated-stream end() flush.
 */
import { describe, expect, it } from "vitest";

import {
  type CellEvent,
  isCellEvent,
  type RunEndEvent,
  type RunStartEvent,
} from "../../src/contract/index";
import {
  DSH_ENGINE_NAME,
  DSH_ENGINE_VERSION,
  DshHeadlessAdapter,
} from "../../src/engines/dsh-headless";
import {
  ALL_FIXTURE_KEYS,
  type FixtureKey,
  fixtureBytes,
  fixtureBytesCrlf,
  fixtureLines,
} from "../helpers/fixtures";

function replayWhole(
  adapter: DshHeadlessAdapter,
  bytes: Uint8Array,
): CellEvent[] {
  return [...adapter.normalize(bytes), ...adapter.end()];
}

function replayChunked(
  adapter: DshHeadlessAdapter,
  bytes: Uint8Array,
  chunkSize: number,
): CellEvent[] {
  const events: CellEvent[] = [];
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    events.push(
      ...adapter.normalize(
        bytes.subarray(offset, Math.min(offset + chunkSize, bytes.length)),
      ),
    );
  }
  events.push(...adapter.end());
  return events;
}

function parsedLines(key: FixtureKey): any[] {
  return fixtureLines(key).map((line) => JSON.parse(line));
}

function expectedRunStart(sessionLine: any): RunStartEvent {
  return {
    type: "run-start",
    engine: DSH_ENGINE_NAME,
    engineVersion: DSH_ENGINE_VERSION,
    sessionId: sessionLine.sessionId as string,
    cwd: sessionLine.cwd as string,
  };
}

const SESSION_IDS: Record<FixtureKey, string> = {
  successSimple: "session-6e3f86b2-0301-45dc-8ac7-a73279d95738",
  successTools: "session-befa5847-6805-4458-97fd-1ca7bc337250",
  errorAuth: "session-6d189855-a116-44f7-bc54-fcb4eb9b6188",
  errorMissingCredential: "session-868ccc3b-8b3f-4e9c-aab8-ffd56abdd600",
};

describe("DshHeadlessAdapter — exact fixture event sequences (task 3.1)", () => {
  it("maps dsh-success-simple into the exact 9-event sequence", () => {
    const p = parsedLines("successSimple");
    const events = replayWhole(
      new DshHeadlessAdapter(),
      fixtureBytes("successSimple"),
    );
    expect(events).toEqual([
      expectedRunStart(p[0]),
      { type: "status", phase: "turn_start", turn: 1 },
      { type: "status", phase: "step_start", turn: 1, step: 1 },
      { type: "message-chunk", kind: "thinking", text: p[3].text },
      { type: "message-chunk", kind: "text", text: "ok" },
      {
        type: "status",
        phase: "step_end",
        turn: 1,
        step: 1,
        usage: p[5].usage,
      },
      {
        type: "status",
        phase: "turn_end",
        turn: 1,
        reason: { kind: "completed" },
      },
      { type: "final", text: "ok" },
      { type: "run-end", status: "completed" },
    ]);
    // run-start is the first event and captures the fixture session identity
    const start = events[0] as RunStartEvent;
    expect(start.sessionId).toBe(SESSION_IDS.successSimple);
    expect(start.cwd).toBe("/home/xibai/ttyx/packages/xterm-kit");
    expect(start.engineVersion).toBe("0.2.1-rc.2");
    // run-end is terminal
    expect(events[events.length - 1]?.type).toBe("run-end");
  });

  it("maps dsh-success-tools into the exact 19-event sequence (tool lifecycle included)", () => {
    const p = parsedLines("successTools");
    const events = replayWhole(
      new DshHeadlessAdapter(),
      fixtureBytes("successTools"),
    );
    expect(events).toEqual([
      expectedRunStart(p[0]),
      { type: "status", phase: "turn_start", turn: 1 },
      { type: "status", phase: "step_start", turn: 1, step: 1 },
      { type: "message-chunk", kind: "thinking", text: p[3].text },
      {
        type: "tool-call",
        callId: "toolu_e908160e1c4e46c2b09f77f2",
        tool: "bash",
        input: {
          command: "ls -la",
          description: "List files in current directory",
        },
      },
      {
        type: "tool-call-update",
        callId: "toolu_e908160e1c4e46c2b09f77f2",
        status: "error",
        result: p[5].result,
      },
      {
        type: "status",
        phase: "step_end",
        turn: 1,
        step: 1,
        usage: p[6].usage,
      },
      { type: "status", phase: "step_start", turn: 1, step: 2 },
      { type: "message-chunk", kind: "thinking", text: p[8].text },
      {
        type: "tool-call",
        callId: "toolu_069f7c5fd557438daeb40d55",
        tool: "glob",
        input: { pattern: "*" },
      },
      {
        type: "tool-call-update",
        callId: "toolu_069f7c5fd557438daeb40d55",
        status: "completed",
        result: "alpha.txt\nbeta.txt\ngamma.txt",
      },
      {
        type: "status",
        phase: "step_end",
        turn: 1,
        step: 2,
        usage: p[11].usage,
      },
      { type: "status", phase: "step_start", turn: 1, step: 3 },
      { type: "message-chunk", kind: "thinking", text: p[13].text },
      { type: "message-chunk", kind: "text", text: p[14].text },
      {
        type: "status",
        phase: "step_end",
        turn: 1,
        step: 3,
        usage: p[15].usage,
      },
      {
        type: "status",
        phase: "turn_end",
        turn: 1,
        reason: { kind: "completed" },
      },
      { type: "final", text: p[17].text },
      { type: "run-end", status: "completed" },
    ]);
    const start = events[0] as RunStartEvent;
    expect(start.sessionId).toBe(SESSION_IDS.successTools);
    expect(start.cwd).toBe("/tmp/dsh-fixture-ws");
  });

  it("maps the AUTH error fixture: sessionId captured, run-end error carries code/message/status", () => {
    const p = parsedLines("errorAuth");
    const adapter = new DshHeadlessAdapter();
    const events = replayWhole(adapter, fixtureBytes("errorAuth"));
    expect(events).toEqual([
      expectedRunStart(p[0]),
      { type: "status", phase: "turn_start", turn: 1 },
      { type: "status", phase: "step_start", turn: 1, step: 1 },
      { type: "status", phase: "step_end", turn: 1, step: 1 }, // NO usage in this fixture
      {
        type: "status",
        phase: "turn_end",
        turn: 1,
        reason: {
          kind: "error",
          error: {
            message: p[4].reason.error.message,
            code: "AUTH",
            status: 401,
          },
        },
      },
      { type: "final", text: "" },
      {
        type: "run-end",
        status: "error",
        error: {
          code: "AUTH",
          message: p[4].reason.error.message,
          status: 401,
        },
      },
    ]);
    const start = events[0] as RunStartEvent;
    expect(start.sessionId).toBe(SESSION_IDS.errorAuth);
    expect(adapter.capturedSessionId).toBe(SESSION_IDS.errorAuth);
    const runEnd = events[events.length - 1] as RunEndEvent;
    expect(runEnd.status).toBe("error");
    expect(runEnd.error?.code).toBe("AUTH");
    expect(runEnd.error?.status).toBe(401);
    expect(runEnd.error?.message).toContain("Authentication Fails");
    expect(runEnd.error?.message).toContain("****KcTQ"); // key stays masked, as sampled
  });

  it("maps the MISSING_CREDENTIAL error fixture: structured error without status field", () => {
    const p = parsedLines("errorMissingCredential");
    const adapter = new DshHeadlessAdapter();
    const events = replayWhole(adapter, fixtureBytes("errorMissingCredential"));
    expect(events).toEqual([
      expectedRunStart(p[0]),
      { type: "status", phase: "turn_start", turn: 1 },
      { type: "status", phase: "step_start", turn: 1, step: 1 },
      { type: "status", phase: "step_end", turn: 1, step: 1 },
      {
        type: "status",
        phase: "turn_end",
        turn: 1,
        reason: {
          kind: "error",
          error: {
            message: p[4].reason.error.message,
            code: "MISSING_CREDENTIAL",
          },
        },
      },
      { type: "final", text: "" },
      {
        type: "run-end",
        status: "error",
        error: {
          code: "MISSING_CREDENTIAL",
          message: p[4].reason.error.message,
        },
      },
    ]);
    const runEnd = events[events.length - 1] as RunEndEvent;
    expect(runEnd.error).toStrictEqual({
      code: "MISSING_CREDENTIAL",
      message: p[4].reason.error.message as string,
    }); // toStrictEqual: NO status property at all
    expect(adapter.capturedSessionId).toBe(SESSION_IDS.errorMissingCredential);
  });

  it("every emitted event is guard-valid for every fixture", () => {
    for (const key of ALL_FIXTURE_KEYS) {
      const events = replayWhole(new DshHeadlessAdapter(), fixtureBytes(key));
      expect(events.length).toBeGreaterThan(0);
      for (const event of events) {
        expect(
          isCellEvent(event),
          `${key}: ${JSON.stringify(event).slice(0, 120)}`,
        ).toBe(true);
      }
      // event counts: 8 lines → 9 events (final spawns run-end), 18 → 19, 6 → 7, 6 → 7
      const lineCount = fixtureLines(key).length;
      expect(events, key).toHaveLength(lineCount + 1);
    }
  });
});

describe("DshHeadlessAdapter — incremental byte buffer (task 3.1)", () => {
  it("produces identical sequences at every chunk boundary, byte-by-byte included", () => {
    for (const key of ALL_FIXTURE_KEYS) {
      const whole = replayWhole(new DshHeadlessAdapter(), fixtureBytes(key));
      for (const chunkSize of [1, 2, 3, 7, 17, 64, 512, 4096]) {
        const chunked = replayChunked(
          new DshHeadlessAdapter(),
          fixtureBytes(key),
          chunkSize,
        );
        expect(chunked, `${key} @ chunkSize ${chunkSize}`).toEqual(whole);
      }
    }
  });

  it("retains an incomplete tail until its newline arrives", () => {
    const adapter = new DshHeadlessAdapter();
    const bytes = fixtureBytes("successSimple");
    const splitAt = 60; // mid-way through the session line
    const first = adapter.normalize(bytes.subarray(0, splitAt));
    expect(first).toEqual([]); // nothing complete yet
    const rest = [
      ...adapter.normalize(bytes.subarray(splitAt)),
      ...adapter.end(),
    ];
    expect(rest).toEqual(
      replayWhole(new DshHeadlessAdapter(), bytes).slice(first.length),
    );
  });

  it("strips \\r from CRLF-carried streams and yields the identical sequence", () => {
    for (const key of ALL_FIXTURE_KEYS) {
      const whole = replayWhole(new DshHeadlessAdapter(), fixtureBytes(key));
      const crlf = replayWhole(new DshHeadlessAdapter(), fixtureBytesCrlf(key));
      expect(crlf, key).toEqual(whole);
      // CRLF + nasty chunking (3-byte chunks straddle \r\n pairs)
      const crlfChunked = replayChunked(
        new DshHeadlessAdapter(),
        fixtureBytesCrlf(key),
        3,
      );
      expect(crlfChunked, `${key} crlf@3`).toEqual(whole);
    }
  });

  it("reset() makes one instance reusable for a fresh run", () => {
    const adapter = new DshHeadlessAdapter();
    const first = replayWhole(adapter, fixtureBytes("successSimple"));
    expect(adapter.capturedSessionId).toBe(SESSION_IDS.successSimple);
    adapter.reset();
    expect(adapter.capturedSessionId).toBeUndefined();
    const second = replayWhole(adapter, fixtureBytes("successSimple"));
    expect(second).toEqual(first);
    // a different fixture after reset works too
    adapter.reset();
    const tools = replayWhole(adapter, fixtureBytes("successTools"));
    expect(tools[0]).toMatchObject({
      type: "run-start",
      sessionId: SESSION_IDS.successTools,
    });
  });

  it("never throws on arbitrary binary garbage", () => {
    const adapter = new DshHeadlessAdapter();
    const garbage = Uint8Array.from([
      0, 255, 128, 10, 13, 10, 0xef, 0xbf, 226, 130, 10, 123, 34, 10,
    ]);
    expect(() => adapter.normalize(garbage)).not.toThrow();
    expect(() => adapter.end()).not.toThrow();
    expect(() => adapter.normalize(new Uint8Array(0))).not.toThrow();
  });
});

describe("DshHeadlessAdapter — containment and stream-end semantics (task 3.1)", () => {
  it("routes malformed, unknown, scalar, and schema-invalid lines to raw-fallback and keeps streaming", () => {
    const adapter = new DshHeadlessAdapter();
    const stream = new TextEncoder().encode(
      [
        '{"type":"session","sessionId":"s1","cwd":"/w"}',
        "{oops not json",
        "", // blank framing line: skipped silently
        '{"type":"mystery","x":1}',
        "42", // JSON scalar, not an event object
        '{"type":"session","sessionId":123}', // known type, invalid shape
        '{"type":"tool_result","callId":"c1","status":"running"}', // invalid status enum
        '{"type":"text","text":"still alive"}',
      ].join("\n") + "\n",
    );
    const events = adapter.normalize(stream);
    expect(events).toEqual([
      {
        type: "run-start",
        engine: DSH_ENGINE_NAME,
        engineVersion: DSH_ENGINE_VERSION,
        sessionId: "s1",
        cwd: "/w",
      },
      { type: "raw-fallback", reason: "malformed-json", raw: "{oops not json" },
      {
        type: "raw-fallback",
        reason: "unknown-type",
        raw: '{"type":"mystery","x":1}',
      },
      { type: "raw-fallback", reason: "unknown-type", raw: "42" },
      {
        type: "raw-fallback",
        reason: "schema-invalid",
        raw: '{"type":"session","sessionId":123}',
      },
      {
        type: "raw-fallback",
        reason: "schema-invalid",
        raw: '{"type":"tool_result","callId":"c1","status":"running"}',
      },
      { type: "message-chunk", kind: "text", text: "still alive" },
    ]);
  });

  it("end() flushes a truncated tail as raw-fallback and a pending turn_end as run-end", () => {
    // successTools minus its last 5 bytes: the `final` line arrives cut, so
    // the pending turn_end(completed) must still close the run via end().
    const bytes = fixtureBytes("successTools");
    const adapter = new DshHeadlessAdapter();
    const events = adapter.normalize(bytes.subarray(0, bytes.length - 5));
    const flushed = adapter.end();
    expect(events).toHaveLength(17); // everything through turn_end mapped normally
    expect(events[16]).toEqual({
      type: "status",
      phase: "turn_end",
      turn: 1,
      reason: { kind: "completed" },
    });
    expect(flushed[0]).toMatchObject({
      type: "raw-fallback",
      reason: "malformed-json",
    });
    expect(flushed[flushed.length - 1]).toEqual({
      type: "run-end",
      status: "completed",
    });
  });

  it("end() emits run-end error when the stream dies after turn_end but before final", () => {
    const lines = fixtureLines("errorAuth");
    const truncated = new TextEncoder().encode(
      lines.slice(0, 5).join("\n") + "\n",
    ); // through turn_end
    const adapter = new DshHeadlessAdapter();
    const events = adapter.normalize(truncated);
    expect(events).toHaveLength(5); // session + 4 status; no final, no run-end yet
    const flushed = adapter.end();
    expect(flushed).toEqual([
      {
        type: "run-end",
        status: "error",
        error: {
          code: "AUTH",
          message: JSON.parse(lines[4]).reason.error.message,
          status: 401,
        },
      },
    ]);
  });

  it("maps a complete final line that lacks the trailing newline", () => {
    const lines = fixtureLines("successSimple");
    const noTrailingNewline = new TextEncoder().encode(lines.join("\n")); // no final \n
    const events = replayWhole(new DshHeadlessAdapter(), noTrailingNewline);
    expect(events[events.length - 2]).toEqual({ type: "final", text: "ok" });
    expect(events[events.length - 1]).toEqual({
      type: "run-end",
      status: "completed",
    });
  });

  it("does not invent a run-end when the stream dies mid-run without turn_end", () => {
    const lines = fixtureLines("successTools");
    const partial = new TextEncoder().encode(
      lines.slice(0, 6).join("\n") + "\n",
    ); // through first tool_result
    const adapter = new DshHeadlessAdapter();
    const events = [...adapter.normalize(partial), ...adapter.end()];
    expect(events).toHaveLength(6);
    expect(events.some((e) => e.type === "run-end")).toBe(false); // channel exit reporting covers this (task 7.1)
  });
});

describe("DshHeadlessAdapter — spawnRequest (task 3.1)", () => {
  it("builds {engine, cwd, prompt} and adds sessionId/model/keyRef only when present", () => {
    const adapter = new DshHeadlessAdapter();
    expect(
      adapter.spawnRequest(
        { engine: "dsh-headless", cwd: "/ws/root" },
        { id: "cell-1" },
        "composed prompt",
      ),
    ).toStrictEqual({
      engine: "dsh-headless",
      cwd: "/ws/root",
      prompt: "composed prompt",
    });

    expect(
      adapter.spawnRequest(
        {
          engine: "dsh-headless",
          cwd: "/ws/root",
          model: "qwen3.8-max",
          keyRef: "deepseek",
        },
        { id: "cell-1", sessionId: SESSION_IDS.successSimple },
        "re-run prompt",
      ),
    ).toStrictEqual({
      engine: "dsh-headless",
      cwd: "/ws/root",
      prompt: "re-run prompt",
      sessionId: SESSION_IDS.successSimple, // resume handle (design D6)
      model: "qwen3.8-max",
      keyRef: "deepseek",
    });
    // cwd comes from the notebook config, never from the cell
    expect(
      adapter.spawnRequest({ engine: "e", cwd: "/pinned" }, { id: "c" }, "p")
        .cwd,
    ).toBe("/pinned");
  });

  it("carries enabled skill ids, and omits them when the device has none", () => {
    const adapter = new DshHeadlessAdapter();
    expect(
      adapter.spawnRequest(
        {
          engine: "dsh-headless",
          cwd: "/ws",
          skills: ["project:.agents:alpha", "user:.pi:beta"],
        },
        { id: "cell-1" },
        "prompt",
      ).skills,
    ).toEqual(["project:.agents:alpha", "user:.pi:beta"]);
    // An empty list is omitted: a device with no skills sends the old request.
    expect(
      adapter.spawnRequest(
        { engine: "dsh-headless", cwd: "/ws", skills: [] },
        { id: "cell-1" },
        "prompt",
      ),
    ).toStrictEqual({ engine: "dsh-headless", cwd: "/ws", prompt: "prompt" });
  });

  it("exposes engine metadata matching the fixture README", () => {
    const adapter = new DshHeadlessAdapter();
    expect(adapter.engine).toBe("dsh-headless");
    expect(adapter.engineVersion).toBe("0.2.1-rc.2");
  });
});
