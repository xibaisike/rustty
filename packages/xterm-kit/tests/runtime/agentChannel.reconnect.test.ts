/**
 * Reconnect-on-drop + kill semantics (task 7.1, design D5).
 *
 * Headline requirement: on an unexpected drop the channel reattaches with
 * since_bytes == getPersistedLength() — the persisted resume point, NOT the
 * received-bytes memory — and without a provider it falls back to
 * initial offset + delivered bytes. Plus: unknown_run on reattach (server
 * restart) surfaces typed via onError, transport failures keep retrying
 * within budget, and kill() = DELETE with a guaranteed onExit and no
 * further reconnects.
 */
import { describe, expect, it } from "vitest";

import { AgentChannel, AGENT_RUNS_PATH } from "../../src/runtime/AgentChannel";
import { AgentChannelError, isUnknownRunError } from "../../src/runtime/errors";
import {
  ackFrame,
  bytes,
  errorFrame,
  exitFrame,
  MockTransport,
  RecordingSink,
  runReport,
  stdoutFrame,
  tick,
  waitFor,
} from "./mockTransport";

function fastChannel(transport: MockTransport, options: Partial<ConstructorParameters<typeof AgentChannel>[0]> = {}) {
  return new AgentChannel({ transport, reconnectDelayMs: 1, ...options });
}

describe("reattach resume point", () => {
  it("carries since_bytes == getPersistedLength() after an unexpected drop", async () => {
    const transport = new MockTransport();
    transport.onJson("POST", AGENT_RUNS_PATH, runReport("run-r1"));
    // Controller-side persistence state: lags delivery until "flushed".
    let persisted = 0;
    const channel = fastChannel(transport);
    const sink = new RecordingSink();
    await channel.startRun({ engine: "e", cwd: "/tmp", prompt: "p" }, sink, {
      getPersistedLength: () => persisted,
    });

    await waitFor(() => transport.socketCount === 1 && transport.lastSocket.sent.length > 0);
    const first = transport.lastSocket;
    expect(first.attach).toEqual({ runId: "run-r1", since_bytes: 0 });
    first.simulateFrame(ackFrame({ runId: "run-r1" }));
    first.simulateFrame(stdoutFrame("AAAA"));
    first.simulateFrame(stdoutFrame("BB"));
    expect(sink.stdoutBytes.length).toBe(6);

    // The controller persisted everything it received (post-flush state).
    persisted = 6;
    first.simulateDrop();

    expect(sink.states).toContain("reconnecting");
    await waitFor(() => transport.socketCount === 2, "channel reattaches");
    const second = transport.lastSocket;
    await waitFor(() => second.sent.length > 0, "reattach message sent");
    // THE required assertion: reattach offset == the provider's persisted length.
    expect(second.attach).toEqual({ runId: "run-r1", since_bytes: 6 });
    expect(second.attach.since_bytes).toBe(persisted);

    second.simulateFrame(ackFrame({ runId: "run-r1", logLen: 10, replayBytes: 4 }));
    second.simulateFrame(stdoutFrame("CCCC"));
    second.simulateFrame(exitFrame(0));
    expect(Array.from(sink.stdoutBytes)).toEqual(Array.from(bytes("AAAABBCCCC")));
    expect(sink.states).toEqual(["attached", "reconnecting", "attached"]);
    expect(sink.exits).toEqual([{ kind: "exit", code: 0 }]);
  });

  it("falls back to initial offset + delivered bytes without a provider", async () => {
    const transport = new MockTransport();
    const channel = fastChannel(transport);
    const sink = new RecordingSink();
    await channel.attachRun("run-f", 3, sink); // consumer already holds [0..3)

    await waitFor(() => transport.socketCount === 1 && transport.lastSocket.sent.length > 0);
    const first = transport.lastSocket;
    expect(first.attach.since_bytes).toBe(3);
    first.simulateFrame(ackFrame({ runId: "run-f", logLen: 3 }));
    first.simulateFrame(stdoutFrame("ABCD")); // log [3..7)
    first.simulateDrop();

    await waitFor(() => transport.socketCount === 2, "reattach happens");
    const second = transport.lastSocket;
    await waitFor(() => second.sent.length > 0, "reattach message sent");
    expect(second.attach).toEqual({ runId: "run-f", since_bytes: 7 });
    second.simulateFrame(ackFrame({ runId: "run-f", logLen: 7 }));
    second.simulateFrame(stdoutFrame("EF"));
    second.simulateFrame(exitFrame(0));
    expect(Array.from(sink.stdoutBytes)).toEqual(Array.from(bytes("ABCDEF")));
  });

  it("maps unknown_run on reattach to the typed interrupted error", async () => {
    const transport = new MockTransport();
    const channel = fastChannel(transport);
    const sink = new RecordingSink();
    await channel.attachRun("run-gone", 0, sink);
    await waitFor(() => transport.socketCount === 1 && transport.lastSocket.sent.length > 0);
    transport.lastSocket.simulateFrame(ackFrame({ runId: "run-gone" }));
    transport.lastSocket.simulateDrop();

    await waitFor(() => transport.socketCount === 2, "reattach after server restart");
    const second = transport.lastSocket;
    await waitFor(() => second.sent.length > 0, "reattach message sent");
    // The restarted server's registry is empty → '!' unknown_run.
    second.simulateFrame(errorFrame("unknown_run", "run `run-gone` is unknown"));

    expect(sink.errors).toHaveLength(1);
    expect(isUnknownRunError(sink.errors[0])).toBe(true);
    expect((sink.errors[0] as AgentChannelError).code).toBe("unknown_run");
    await tick();
    await tick();
    expect(transport.socketCount).toBe(2); // terminal: no further attempts
  });
});

describe("transport failure retry loop", () => {
  it("keeps reattaching while the server is down and recovers", async () => {
    const transport = new MockTransport();
    const channel = fastChannel(transport);
    const sink = new RecordingSink();
    await channel.attachRun("run-d", 0, sink);
    await waitFor(() => transport.socketCount === 1 && transport.lastSocket.sent.length > 0);
    transport.lastSocket.simulateFrame(ackFrame({ runId: "run-d" }));

    transport.failConnects = 2; // server briefly unreachable
    transport.lastSocket.simulateDrop();

    await waitFor(() => transport.socketCount === 2, "recovers after failures");
    expect(transport.connectPaths.length).toBe(4); // 1 ok + 2 refused + 1 ok
    const recovered = transport.lastSocket;
    await waitFor(() => recovered.sent.length > 0, "attach sent");
    recovered.simulateFrame(ackFrame({ runId: "run-d" }));
    // "reconnecting" fires once per drop cycle; recovery re-lights "attached".
    expect(sink.states).toEqual(["attached", "reconnecting", "attached"]);
    recovered.simulateFrame(exitFrame(0));
    expect(sink.exits).toHaveLength(1);
  });

  it("terminates with reconnect_exhausted when the budget runs out", async () => {
    const transport = new MockTransport();
    const channel = fastChannel(transport, { maxReconnectAttempts: 2 });
    const sink = new RecordingSink();
    await channel.attachRun("run-b", 0, sink);
    await waitFor(() => transport.socketCount === 1 && transport.lastSocket.sent.length > 0);
    transport.lastSocket.simulateFrame(ackFrame({ runId: "run-b" }));

    transport.failConnects = 99; // server never returns
    transport.lastSocket.simulateDrop();

    await waitFor(() => sink.errors.length === 1, "budget exhausted error");
    expect((sink.errors[0] as AgentChannelError).code).toBe("reconnect_exhausted");
    // 1 successful initial connect + exactly maxReconnectAttempts failed retries.
    expect(transport.connectPaths.length).toBe(3);
  });

  it("a throwing persisted-length provider fails the attempt, then recovers", async () => {
    const transport = new MockTransport();
    let providerBroken = true;
    const channel = fastChannel(transport);
    const sink = new RecordingSink();
    await channel.attachRun("run-p", 0, sink, {
      getPersistedLength: () => {
        if (providerBroken) throw new Error("sink busy");
        return 9;
      },
    });
    // First attempt dies in the provider (before any connect) and retries.
    providerBroken = false;
    await waitFor(() => transport.socketCount === 1, "retry connects");
    await waitFor(() => transport.lastSocket.sent.length > 0, "attach sent");
    expect(transport.lastSocket.attach).toEqual({ runId: "run-p", since_bytes: 9 });
    expect(transport.connectPaths.length).toBe(1); // provider failure ≠ connect
  });
});

describe("kill() via DELETE", () => {
  it("delivers onExit from the report, memoizes, and stops reconnects", async () => {
    const transport = new MockTransport();
    transport.on("DELETE", `${AGENT_RUNS_PATH}/run-k`, () =>
      runReport("run-k", { state: "exited", exitCode: null, exitSignal: 9 }),
    );
    const channel = fastChannel(transport);
    const sink = new RecordingSink();
    const handle = await channel.attachRun("run-k", 0, sink);
    await waitFor(() => transport.socketCount === 1 && transport.lastSocket.sent.length > 0);
    const socket = transport.lastSocket;
    socket.simulateFrame(ackFrame({ runId: "run-k" }));

    await handle.kill();
    expect(transport.requestsFor("DELETE")).toHaveLength(1);
    expect(sink.exits).toEqual([{ kind: "exit", code: null }]); // SIGKILL: code null
    expect(socket.closed).toBe(true);

    // Memoized: a second kill() issues no second DELETE.
    await handle.kill();
    expect(transport.requestsFor("DELETE")).toHaveLength(1);

    // Drops after kill never schedule reattachs.
    socket.simulateDrop();
    await tick();
    await tick();
    expect(transport.socketCount).toBe(1);
  });

  it("does not double-emit exit when the 'X' frame wins the race", async () => {
    const transport = new MockTransport();
    transport.on("DELETE", `${AGENT_RUNS_PATH}/run-x`, () =>
      runReport("run-x", { state: "exited", exitCode: 0 }),
    );
    const channel = fastChannel(transport);
    const sink = new RecordingSink();
    const handle = await channel.attachRun("run-x", 0, sink);
    await waitFor(() => transport.socketCount === 1 && transport.lastSocket.sent.length > 0);
    const socket = transport.lastSocket;
    socket.simulateFrame(ackFrame({ runId: "run-x" }));
    socket.simulateFrame(exitFrame(0)); // natural exit arrives first

    await handle.kill();
    expect(sink.exits).toEqual([{ kind: "exit", code: 0 }]); // exactly once
  });

  it("404 on kill (run already gone) terminates quietly", async () => {
    const transport = new MockTransport();
    transport.on("DELETE", `${AGENT_RUNS_PATH}/run-404`, () => {
      throw new AgentChannelError("run_not_found", "run `run-404` is unknown", { status: 404 });
    });
    const channel = fastChannel(transport);
    const sink = new RecordingSink();
    const handle = await channel.attachRun("run-404", 0, sink);
    await waitFor(() => transport.socketCount === 1 && transport.lastSocket.sent.length > 0);

    await expect(handle.kill()).resolves.toBeUndefined();
    expect(sink.exits).toHaveLength(0); // no report → no synthesized exit
    expect(sink.errors).toHaveLength(0); // gone == desired end state
    expect(transport.lastSocket.closed).toBe(true);
    transport.lastSocket.simulateDrop();
    await tick();
    expect(transport.socketCount).toBe(1); // no reconnect after termination
  });

  it("cancels a pending reattach when kill lands mid-backoff", async () => {
    const transport = new MockTransport();
    transport.on("DELETE", `${AGENT_RUNS_PATH}/run-m`, () =>
      runReport("run-m", { state: "exited", exitCode: null, exitSignal: 9 }),
    );
    // Long enough backoff that kill() reliably lands first.
    const channel = new AgentChannel({ transport, reconnectDelayMs: 60 });
    const sink = new RecordingSink();
    const handle = await channel.attachRun("run-m", 0, sink);
    await waitFor(() => transport.socketCount === 1 && transport.lastSocket.sent.length > 0);
    transport.lastSocket.simulateFrame(ackFrame({ runId: "run-m" }));
    transport.lastSocket.simulateDrop(); // reconnect scheduled at +60ms
    expect(sink.states).toContain("reconnecting");

    await handle.kill();
    expect(sink.exits).toEqual([{ kind: "exit", code: null }]);
    await new Promise((resolve) => setTimeout(resolve, 120));
    expect(transport.socketCount).toBe(1); // the scheduled retry never ran
  });
});
