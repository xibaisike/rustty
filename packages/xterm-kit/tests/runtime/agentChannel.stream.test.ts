/**
 * Attach → stream → exit sequencing against the mock transport (task 7.1).
 *
 * Covers the lead's required assertions: create→attach→stream→exit
 * sequencing; 'O' bytes emitted verbatim and in order via onBytes (incl.
 * the \r\n-carrying fixture variant into a REAL RawByteSidecar with the
 * real DSH adapter — the controller-style D5 wiring); stderr via onStderr
 * and never into the persisted bytes; 'X' terminates with no further
 * onBytes; '!' frames surface as typed errors (unknown_run included).
 */
import { describe, expect, it } from "vitest";

import { AgentChannel, AGENT_RUNS_PATH, AGENT_WS_PATH } from "../../src/runtime/AgentChannel";
import { AgentChannelError, isUnknownRunError } from "../../src/runtime/errors";
import type { RunByteSink } from "../../src/runtime/types";
import type { CellEvent } from "../../src/contract/index";
import { DshHeadlessAdapter } from "../../src/engines/dsh-headless";
import { RawByteSidecar } from "../../src/persist/sidecar";
import { fixtureBytes, fixtureBytesCrlf } from "../helpers/fixtures";
import {
  ackFrame,
  bytes,
  concatBytes,
  errorFrame,
  exitFrame,
  MockTransport,
  RecordingSink,
  runReport,
  stderrFrame,
  stdoutFrame,
  tick,
  waitFor,
} from "./mockTransport";

function channelWith(transport: MockTransport, options: Partial<ConstructorParameters<typeof AgentChannel>[0]> = {}) {
  return new AgentChannel({ transport, ...options });
}

describe("startRun → attach → stream → exit sequencing", () => {
  it("walks the full lifecycle in protocol order", async () => {
    const transport = new MockTransport();
    const order: string[] = [];
    transport.on("POST", AGENT_RUNS_PATH, () => {
      order.push("create");
      return runReport("run-seq");
    });
    const baseConnect = transport.connect.bind(transport);
    transport.connect = (path: string) => {
      order.push("connect");
      return baseConnect(path);
    };

    const sink = new RecordingSink();
    const channel = channelWith(transport);
    const handle = await channel.startRun(
      { engine: "mock-engine", cwd: "/tmp", prompt: "go" },
      sink,
    );
    // The POST strictly precedes the WS connect (the attach kickoff may overlap
    // startRun's own promise resolution — only the ORDER is contractual).
    expect(order[0]).toBe("create");
    expect(handle.runId).toBe("run-seq");

    await waitFor(() => transport.socketCount === 1, "socket connects");
    expect(order).toEqual(["create", "connect"]);
    expect(transport.connectPaths).toEqual([AGENT_WS_PATH]);

    const socket = transport.lastSocket;
    await waitFor(() => socket.sent.length > 0, "attach message sent on open");
    expect(socket.attach).toEqual({ runId: "run-seq", since_bytes: 0 });

    // Ack → badge; stdout frames → verbatim ordered bytes; stderr separate.
    socket.simulateFrame(ackFrame({ runId: "run-seq", logLen: 0, replayBytes: 0 }));
    expect(sink.states).toEqual(["attached"]);
    socket.simulateFrame(stdoutFrame("first\n"));
    socket.simulateFrame(stderrFrame("noise\n"));
    socket.simulateFrame(stdoutFrame("second\n"));
    expect(Array.from(sink.stdoutBytes)).toEqual(Array.from(bytes("first\nsecond\n")));
    expect(Array.from(sink.stderrBytes)).toEqual(Array.from(bytes("noise\n")));

    // Exit terminates: no onBytes afterwards, socket closed.
    socket.simulateFrame(exitFrame(0));
    socket.simulateFrame(stdoutFrame("late bytes"));
    expect(sink.exits).toEqual([{ kind: "exit", code: 0 }]);
    expect(Array.from(sink.stdoutBytes)).toEqual(Array.from(bytes("first\nsecond\n")));
    expect(socket.closed).toBe(true);

    // Ordered event log: attach state first, exit last, nothing after.
    expect(sink.events[0]).toEqual({ kind: "state", state: "attached" });
    expect(sink.events[sink.events.length - 1]).toEqual({ kind: "exit", code: 0 });
  });

  it("carries AuthToken and provider offsets in the attach message", async () => {
    const transport = new MockTransport();
    transport.onJson("POST", AGENT_RUNS_PATH, runReport("run-auth"));
    const channel = channelWith(transport, { getToken: async () => "dXNlcjpwYXNz" });
    const handle = await channel.startRun(
      { engine: "e", cwd: "/tmp", prompt: "p" },
      new RecordingSink(),
      { getPersistedLength: async () => 7 },
    );
    await waitFor(() => transport.socketCount === 1 && transport.lastSocket.sent.length > 0);
    expect(transport.lastSocket.attach).toEqual({
      runId: "run-auth",
      since_bytes: 7,
      AuthToken: "dXNlcjpwYXNz",
    });
    expect(handle.runId).toBe("run-auth");
  });

  it("attachRun uses the explicit offset for the initial attach", async () => {
    const transport = new MockTransport();
    const channel = channelWith(transport);
    const handle = await channel.attachRun("run-123", 4096, new RecordingSink());
    expect(handle.runId).toBe("run-123");
    await waitFor(() => transport.socketCount === 1 && transport.lastSocket.sent.length > 0);
    expect(transport.lastSocket.attach).toEqual({ runId: "run-123", since_bytes: 4096 });
  });

  it("a failing token provider never wedges the attach (server decides)", async () => {
    const transport = new MockTransport();
    const channel = channelWith(transport, {
      getToken: () => Promise.reject(new Error("token endpoint down")),
    });
    await channel.attachRun("run-t", 0, new RecordingSink());
    await waitFor(() => transport.socketCount === 1 && transport.lastSocket.sent.length > 0);
    expect(transport.lastSocket.attach).toEqual({ runId: "run-t", since_bytes: 0 });
  });
});

describe("verbatim byte discipline through the real D5 wiring", () => {
  /**
   * The controller-style sink (task 4.3's D5 ordering): sidecar.append
   * VERBATIM first, then adapter.normalize → events. Bytes are the real
   * CRLF-carrying DSH fixture; the persisted output must be byte-identical
   * and the events identical to a standalone adapter run.
   */
  it("persists 'O' bytes byte-identically (incl \\r\\n) and normalizes to CellEvents", async () => {
    const fixture = fixtureBytesCrlf("successSimple");
    expect(fixture.length).toBeGreaterThan(0);

    const writes: Uint8Array[] = [];
    const sidecar = new RawByteSidecar({
      sink: {
        write: (chunk) => {
          writes.push(chunk.slice());
        },
      },
      debounceMs: 5,
      maxWaitMs: 20,
    });
    const adapter = new DshHeadlessAdapter();
    const cellEvents: CellEvent[] = [];
    const exits: { code: number | null }[] = [];
    const sink: RunByteSink = {
      onBytes: (chunk) => {
        sidecar.append(chunk); // persisted FIRST, verbatim (design D5)
        cellEvents.push(...adapter.normalize(chunk));
      },
      onStderr: () => {
        throw new Error("stderr must never reach the sidecar path");
      },
      onExit: (exit) => {
        exits.push(exit);
        cellEvents.push(...adapter.end());
      },
    };

    const transport = new MockTransport();
    transport.onJson("POST", AGENT_RUNS_PATH, runReport("run-d5"));
    const channel = channelWith(transport);
    await channel.startRun({ engine: "dsh-headless", cwd: "/tmp", prompt: "p" }, sink, {
      getPersistedLength: async () => {
        await sidecar.flush();
        return sidecar.persistedLength;
      },
    });
    await waitFor(() => transport.socketCount === 1 && transport.lastSocket.sent.length > 0);
    const socket = transport.lastSocket;
    expect(socket.attach.since_bytes).toBe(0);
    socket.simulateFrame(ackFrame({ runId: "run-d5" }));

    // Feed the fixture in three uneven chunks (chunk-boundary invariance).
    const first = Math.floor(fixture.length / 3);
    const second = Math.floor(fixture.length / 2);
    socket.simulateFrame(stdoutFrame(fixture.subarray(0, first)));
    socket.simulateFrame(stdoutFrame(fixture.subarray(first, second)));
    socket.simulateFrame(stdoutFrame(fixture.subarray(second)));
    socket.simulateFrame(exitFrame(0));

    await waitFor(() => sidecar.persistedLength === fixture.length, "sidecar fully persisted");
    expect(Array.from(concatBytes(writes))).toEqual(Array.from(fixture));
    expect(exits).toEqual([{ code: 0 }]);

    // Same bytes through a standalone adapter → identical contract events.
    const standalone = new DshHeadlessAdapter();
    const expected = [...standalone.normalize(fixtureBytesCrlf("successSimple")), ...standalone.end()];
    expect(expected.length).toBeGreaterThan(0);
    expect(cellEvents).toEqual(expected);
  });

  it("streams plain fixture bytes unchanged through onBytes", async () => {
    const fixture = fixtureBytes("successTools");
    const transport = new MockTransport();
    const channel = channelWith(transport);
    const sink = new RecordingSink();
    await channel.attachRun("run-v", 0, sink);
    await waitFor(() => transport.socketCount === 1 && transport.lastSocket.sent.length > 0);
    const socket = transport.lastSocket;
    // Deliver in 97-byte chunks: odd boundaries must not alter a single byte.
    for (let offset = 0; offset < fixture.length; offset += 97) {
      socket.simulateFrame(stdoutFrame(fixture.subarray(offset, offset + 97)));
    }
    expect(Array.from(sink.stdoutBytes)).toEqual(Array.from(fixture));
  });
});

describe("error frames", () => {
  it("surfaces '!' frames as typed terminal errors without reconnecting", async () => {
    const transport = new MockTransport();
    const channel = channelWith(transport, { reconnectDelayMs: 1 });
    const sink = new RecordingSink();
    await channel.attachRun("run-e", 0, sink);
    await waitFor(() => transport.socketCount === 1 && transport.lastSocket.sent.length > 0);
    const socket = transport.lastSocket;
    socket.simulateFrame(errorFrame("invalid_offset", "since_bytes 9 exceeds log length 4"));

    expect(sink.errors).toHaveLength(1);
    const error = sink.errors[0];
    expect(error).toBeInstanceOf(AgentChannelError);
    expect((error as AgentChannelError).code).toBe("invalid_offset");
    expect((error as AgentChannelError).message).toContain("exceeds log length");
    expect(socket.closed).toBe(true);
    await tick();
    await tick();
    expect(transport.socketCount).toBe(1); // terminal: no reattach
  });

  it("maps unknown_run to the typed interrupted signal", async () => {
    const transport = new MockTransport();
    const channel = channelWith(transport);
    const sink = new RecordingSink();
    await channel.attachRun("run-from-a-past-life", 0, sink);
    await waitFor(() => transport.socketCount === 1 && transport.lastSocket.sent.length > 0);
    transport.lastSocket.simulateFrame(errorFrame("unknown_run", "run is unknown"));
    expect(sink.errors).toHaveLength(1);
    expect(isUnknownRunError(sink.errors[0])).toBe(true);
  });

  it("ignores unknown tags and text frames (totality, forward compatibility)", async () => {
    const transport = new MockTransport();
    const channel = channelWith(transport);
    const sink = new RecordingSink();
    await channel.attachRun("run-u", 0, sink);
    await waitFor(() => transport.socketCount === 1 && transport.lastSocket.sent.length > 0);
    const socket = transport.lastSocket;
    socket.simulateFrame(ackFrame({ runId: "run-u" }));
    socket.simulateFrame(new Uint8Array([0x5a, 0x01, 0x02])); // future tag
    socket.simulateFrame(new Uint8Array(0)); // empty frame
    socket.simulateText("server never sends text; must be ignored");
    socket.simulateFrame(stdoutFrame("still alive\n"));
    expect(Array.from(sink.stdoutBytes)).toEqual(Array.from(bytes("still alive\n")));
    expect(sink.errors).toHaveLength(0);
  });
});
