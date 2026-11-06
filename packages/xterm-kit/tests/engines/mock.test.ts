/**
 * Mock replay adapter tests (task 3.2).
 *
 * Core assertion required by the task: the mock adapter produces the
 * IDENTICAL event sequence as feeding the same fixture bytes through
 * dsh-headless directly — at every pace, for every committed fixture.
 */
import { describe, expect, it } from "vitest";

import type { CellEvent } from "../../src/contract/index";
import { DshHeadlessAdapter } from "../../src/engines/dsh-headless";
import { MOCK_ENGINE_NAME, MockReplayAdapter } from "../../src/engines/mock";
import { ALL_FIXTURE_KEYS, fixtureBytes, type FixtureKey } from "../helpers/fixtures";

function directDshReplay(key: FixtureKey): CellEvent[] {
  const adapter = new DshHeadlessAdapter();
  return [...adapter.normalize(fixtureBytes(key)), ...adapter.end()];
}

const CHUNK_SIZES = [1, 5, 7, 64, 256, 1000, 100_000];

describe("MockReplayAdapter — identical sequence to dsh-headless (task 3.2)", () => {
  it("stepAll() equals the direct dsh-headless replay for every fixture at every pace", () => {
    for (const key of ALL_FIXTURE_KEYS) {
      const expected = directDshReplay(key);
      for (const chunkSize of CHUNK_SIZES) {
        const mock = new MockReplayAdapter({ bytes: fixtureBytes(key), chunkSize });
        expect(mock.stepAll(), `${key} @ chunkSize ${chunkSize}`).toEqual(expected);
        expect(mock.done).toBe(true);
        expect(mock.replayedBytes).toBe(mock.totalBytes);
      }
    }
  });

  it("replays through the SAME normalize path (delegation, not a private mapping)", () => {
    const key = "successTools";
    const bytes = fixtureBytes(key);
    // externally driven: hand the whole fixture to mock.normalize()
    const mock = new MockReplayAdapter({ bytes });
    const events = [...mock.normalize(bytes), ...mock.end()];
    expect(events).toEqual(directDshReplay(key));
  });

  it("step() paces chunks: partial progress, cursor tracking, accumulation to the same sequence", () => {
    const key: FixtureKey = "successSimple";
    const bytes = fixtureBytes(key);
    const chunkSize = 40; // splits the session line mid-JSON
    const mock = new MockReplayAdapter({ bytes, chunkSize });
    const collected: CellEvent[] = [];
    let steps = 0;
    while (!mock.done) {
      collected.push(...mock.step());
      steps += 1;
      expect(mock.replayedBytes).toBe(Math.min(steps * chunkSize, bytes.length));
    }
    collected.push(...mock.end());
    expect(steps).toBe(Math.ceil(bytes.length / chunkSize));
    expect(collected).toEqual(directDshReplay(key));
    // stepping past the end is a safe no-op
    expect(mock.step()).toEqual([]);
  });

  it("a mid-line chunk boundary yields no events until the line completes", () => {
    const bytes = fixtureBytes("successSimple");
    const mock = new MockReplayAdapter({ bytes, chunkSize: 10 });
    expect(mock.step()).toEqual([]); // first 10 bytes: inside the session line
    expect(mock.step()).toEqual([]);
    let sawRunStart = false;
    while (!mock.done && !sawRunStart) {
      sawRunStart = mock.step().some((e) => e.type === "run-start");
    }
    expect(sawRunStart).toBe(true); // line completed → run-start appears whole
  });

  it("replayAsync() delivers the same sequence in timer-paced batches", async () => {
    const key: FixtureKey = "successTools";
    const mock = new MockReplayAdapter({ bytes: fixtureBytes(key), chunkSize: 96 });
    const batches: CellEvent[][] = [];
    const events = await mock.replayAsync((batch) => batches.push(batch), { intervalMs: 1 });
    expect(events).toEqual(directDshReplay(key));
    expect(batches.length).toBeGreaterThan(1); // actually paced, not one shot
    expect(batches.flat()).toEqual(events);
  });

  it("reset() rewinds the cursor and the inner adapter", () => {
    const key: FixtureKey = "errorAuth";
    const mock = new MockReplayAdapter({ bytes: fixtureBytes(key), chunkSize: 32 });
    const first = mock.stepAll();
    expect(mock.done).toBe(true);
    mock.reset();
    expect(mock.done).toBe(false);
    expect(mock.replayedBytes).toBe(0);
    expect(mock.stepAll()).toEqual(first);
    expect(first).toEqual(directDshReplay(key));
  });

  it("rejects a non-positive chunkSize at construction", () => {
    expect(() => new MockReplayAdapter({ bytes: fixtureBytes("successSimple"), chunkSize: 0 })).toThrow(RangeError);
    expect(() => new MockReplayAdapter({ bytes: fixtureBytes("successSimple"), chunkSize: -3 })).toThrow(RangeError);
  });
});

describe("MockReplayAdapter — identity and spawnRequest (task 3.2)", () => {
  it("identifies as the mock engine and inherits the inner engineVersion by default", () => {
    const mock = new MockReplayAdapter({ bytes: fixtureBytes("successSimple") });
    expect(mock.engine).toBe(MOCK_ENGINE_NAME);
    expect(mock.engine).toBe("mock");
    expect(mock.engineVersion).toBe(new DshHeadlessAdapter().engineVersion); // fixtures are DSH captures
    const pinned = new MockReplayAdapter({ bytes: fixtureBytes("successSimple"), engineVersion: "9.9.9-test" });
    expect(pinned.engineVersion).toBe("9.9.9-test");
  });

  it("spawnRequest echoes config and passes the session through like the real adapter", () => {
    const mock = new MockReplayAdapter({ bytes: fixtureBytes("successSimple") });
    expect(mock.spawnRequest({ engine: "mock", cwd: "/nb/ws" }, { id: "cell-a" }, "prompt text")).toStrictEqual({
      engine: "mock",
      cwd: "/nb/ws",
      prompt: "prompt text",
    });
    expect(
      mock.spawnRequest(
        { engine: "mock", cwd: "/nb/ws", model: "qwen3.8-max", keyRef: "deepseek" },
        { id: "cell-a", sessionId: "session-x" },
        "re-run",
      ),
    ).toStrictEqual({
      engine: "mock",
      cwd: "/nb/ws",
      prompt: "re-run",
      sessionId: "session-x",
      model: "qwen3.8-max",
      keyRef: "deepseek",
    });
  });

  it("accepts a custom inner adapter (future engines can reuse the mock pace machinery)", () => {
    const freshInner = new DshHeadlessAdapter();
    const mock = new MockReplayAdapter({ bytes: fixtureBytes("successSimple"), chunkSize: 64, inner: freshInner });
    expect(mock.stepAll()).toEqual(directDshReplay("successSimple"));
    // the inner instance was the one driven
    expect(freshInner.capturedSessionId).toBe("session-6e3f86b2-0301-45dc-8ac7-a73279d95738");
  });
});
