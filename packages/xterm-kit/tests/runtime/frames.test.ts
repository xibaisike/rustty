/**
 * Frame codec tests (task 7.1): the TS mirror of src/agent/ws.rs framing
 * must parse every documented tag, stay total on garbage, and encode the
 * attach message with PROTOCOL.md's exact field spellings.
 */
import { describe, expect, it } from "vitest";

import {
  AGENT_FRAME_ACK,
  AGENT_FRAME_ERROR,
  AGENT_FRAME_EXIT,
  AGENT_FRAME_STDERR,
  AGENT_FRAME_STDOUT,
  encodeAttachMessage,
  parseAgentFrame,
} from "../../src/runtime/frames";
import { bytes } from "./mockTransport";

describe("frame tags", () => {
  it("match the documented ASCII tags", () => {
    expect(AGENT_FRAME_ACK).toBe("A".charCodeAt(0));
    expect(AGENT_FRAME_STDOUT).toBe("O".charCodeAt(0));
    expect(AGENT_FRAME_STDERR).toBe("E".charCodeAt(0));
    expect(AGENT_FRAME_EXIT).toBe("X".charCodeAt(0));
    expect(AGENT_FRAME_ERROR).toBe("!".charCodeAt(0));
  });
});

describe("parseAgentFrame", () => {
  it("decodes stdout frames as verbatim byte views", () => {
    const payload = bytes('{"type":"session"}\n');
    const frame = new Uint8Array(payload.length + 1);
    frame[0] = AGENT_FRAME_STDOUT;
    frame.set(payload, 1);
    const parsed = parseAgentFrame(frame);
    expect(parsed.kind).toBe("stdout");
    if (parsed.kind !== "stdout") return;
    expect(Array.from(parsed.bytes)).toEqual(Array.from(payload));
  });

  it("decodes stderr frames separately", () => {
    const frame = new Uint8Array([AGENT_FRAME_STDERR, 0x68, 0x69]);
    const parsed = parseAgentFrame(frame);
    expect(parsed.kind).toBe("stderr");
    if (parsed.kind !== "stderr") return;
    expect(Array.from(parsed.bytes)).toEqual([0x68, 0x69]);
  });

  it("decodes the ack payload", () => {
    const json = bytes(
      JSON.stringify({ runId: "run-7", logLen: 512, state: "running", replayBytes: 12 }),
    );
    const frame = new Uint8Array(json.length + 1);
    frame[0] = AGENT_FRAME_ACK;
    frame.set(json, 1);
    const parsed = parseAgentFrame(frame);
    expect(parsed.kind).toBe("ack");
    if (parsed.kind !== "ack") return;
    expect(parsed.ack).toEqual({ runId: "run-7", logLen: 512, state: "running", replayBytes: 12 });
  });

  it("decodes the exit payload with null code (signal death)", () => {
    const json = bytes(JSON.stringify({ code: null, signal: 9 }));
    const frame = new Uint8Array(json.length + 1);
    frame[0] = AGENT_FRAME_EXIT;
    frame.set(json, 1);
    const parsed = parseAgentFrame(frame);
    expect(parsed.kind).toBe("exit");
    if (parsed.kind !== "exit") return;
    expect(parsed.exit).toEqual({ code: null, signal: 9 });
  });

  it("decodes the error payload", () => {
    const json = bytes(JSON.stringify({ error: "invalid_offset", message: "too far" }));
    const frame = new Uint8Array(json.length + 1);
    frame[0] = AGENT_FRAME_ERROR;
    frame.set(json, 1);
    const parsed = parseAgentFrame(frame);
    expect(parsed.kind).toBe("error");
    if (parsed.kind !== "error") return;
    expect(parsed.error).toEqual({ error: "invalid_offset", message: "too far" });
  });

  it("degrades unknown tags and corrupt payloads to unknown (totality)", () => {
    expect(parseAgentFrame(new Uint8Array([0x5a, 0x01])).kind).toBe("unknown");
    expect(parseAgentFrame(new Uint8Array(0)).kind).toBe("unknown");
    // Known tag, corrupt JSON: never throws.
    const corrupt = new Uint8Array([AGENT_FRAME_ACK, ...bytes("{not json")]);
    expect(parseAgentFrame(corrupt).kind).toBe("unknown");
    const corruptExit = new Uint8Array([AGENT_FRAME_EXIT, ...bytes("[1,2")]);
    expect(parseAgentFrame(corruptExit).kind).toBe("unknown");
    const corruptError = new Uint8Array([AGENT_FRAME_ERROR, ...bytes("{}")]); // no `error` field
    expect(parseAgentFrame(corruptError).kind).toBe("unknown");
  });
});

describe("encodeAttachMessage", () => {
  it("uses PROTOCOL.md's exact wire spellings", () => {
    const encoded = encodeAttachMessage({ runId: "run-1", sinceBytes: 42 });
    expect(encoded).toContain('"since_bytes":42');
    expect(encoded).toContain('"runId":"run-1"');
    expect(JSON.parse(encoded)).toEqual({ runId: "run-1", since_bytes: 42 });
  });

  it("carries AuthToken only when provided", () => {
    const withToken = encodeAttachMessage({
      runId: "r",
      sinceBytes: 0,
      authToken: "dXNlcjpwYXNz",
    });
    expect(JSON.parse(withToken)).toEqual({
      runId: "r",
      since_bytes: 0,
      AuthToken: "dXNlcjpwYXNz",
    });
    const without = encodeAttachMessage({ runId: "r", sinceBytes: 0 });
    expect(JSON.parse(without)).not.toHaveProperty("AuthToken");
  });
});
