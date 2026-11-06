/**
 * Task 2.3 — the DSH CLI version used for the fixtures is recorded in the
 * run-metadata shape: the contract carries `engineVersion` on run-start and
 * the field must round-trip through the guard (including a JSON round-trip,
 * the persistence shape used by sidecar/docCodec).
 */
import { describe, expect, it } from "vitest";

import {
  isCellEvent,
  isRunStartEvent,
  runMetadataOf,
  type RunMetadata,
  type RunStartEvent,
} from "../../src/contract/index";
import { DSH_ENGINE_NAME, DSH_ENGINE_VERSION } from "../../src/engines/dsh-headless";
import { fixtureLines } from "../helpers/fixtures";

describe("run-metadata engineVersion (task 2.3)", () => {
  it("pins the fixture DSH CLI version", () => {
    expect(DSH_ENGINE_NAME).toBe("dsh-headless");
    expect(DSH_ENGINE_VERSION).toBe("0.2.1-rc.2"); // tests/fixtures/README.md
  });

  it("round-trips engineVersion through the run-start guard", () => {
    const event: RunStartEvent = {
      type: "run-start",
      engine: DSH_ENGINE_NAME,
      engineVersion: DSH_ENGINE_VERSION,
      sessionId: "session-6e3f86b2-0301-45dc-8ac7-a73279d95738",
      cwd: "/home/xibai/ttyx/packages/xterm-kit",
    };
    expect(isRunStartEvent(event)).toBe(true);
    expect(isCellEvent(event)).toBe(true);

    // JSON round-trip (persistence shape) preserves the field and validity.
    const roundTripped: unknown = JSON.parse(JSON.stringify(event));
    expect(isCellEvent(roundTripped)).toBe(true);
    expect((roundTripped as RunStartEvent).engineVersion).toBe(DSH_ENGINE_VERSION);
  });

  it("derives the run-metadata record from run-start", () => {
    const event: RunStartEvent = {
      type: "run-start",
      engine: DSH_ENGINE_NAME,
      engineVersion: DSH_ENGINE_VERSION,
      sessionId: "session-x",
      cwd: "/w",
    };
    const meta: RunMetadata = runMetadataOf(event);
    expect(meta).toEqual({
      engine: "dsh-headless",
      engineVersion: "0.2.1-rc.2",
      sessionId: "session-x",
      cwd: "/w",
    });
  });

  it("rejects run-start whose engineVersion is missing or not a string", () => {
    const base = {
      type: "run-start",
      engine: DSH_ENGINE_NAME,
      sessionId: "session-x",
      cwd: "/w",
    };
    expect(isCellEvent(base)).toBe(false); // missing engineVersion
    expect(isCellEvent({ ...base, engineVersion: DSH_ENGINE_VERSION })).toBe(true);
    expect(isCellEvent({ ...base, engineVersion: 23 })).toBe(false);
    expect(isCellEvent({ ...base, engineVersion: null })).toBe(false);
    expect(isCellEvent({ ...base, engineVersion: "" })).toBe(true); // any string is guard-valid; the pin lives in the adapter
  });

  it("keeps every fixture session line representable with the pinned version", () => {
    // The fixtures' session events carry no engine version themselves (the
    // DSH session line is {type,sessionId,cwd}); the adapter stamps the
    // pinned constant. Assert that stamping each fixture's real session line
    // yields a guard-valid run-start.
    for (const key of ["successSimple", "successTools", "errorAuth", "errorMissingCredential"] as const) {
      const sessionLine = fixtureLines(key)[0];
      const parsed = JSON.parse(sessionLine) as { type: string; sessionId: string; cwd: string };
      expect(parsed.type).toBe("session");
      const stamped: RunStartEvent = {
        type: "run-start",
        engine: DSH_ENGINE_NAME,
        engineVersion: DSH_ENGINE_VERSION,
        sessionId: parsed.sessionId,
        cwd: parsed.cwd,
      };
      expect(isRunStartEvent(stamped)).toBe(true);
      expect(stamped.sessionId).toMatch(/^session-/);
    }
  });
});
