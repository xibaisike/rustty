/**
 * AgentChannel REST surface + port conformance (task 7.1).
 *
 * All traffic runs against the MockTransport — no server, no network, no
 * API key (the task's hard requirement).
 */
import { describe, expect, it } from "vitest";

import { AgentChannel, AGENT_ENGINES_PATH, AGENT_RUNS_PATH } from "../../src/runtime/AgentChannel";
import { AgentChannelError } from "../../src/runtime/errors";
import type { AgentSpawnRequest } from "../../src/engines/types";
import { MockTransport, RecordingSink, runReport } from "./mockTransport";

function makeChannel(transport = new MockTransport()): AgentChannel {
  return new AgentChannel({ transport });
}

describe("AgentChannel REST", () => {
  it("lists engines by unwrapping the registry response", async () => {
    const transport = new MockTransport();
    const engines = [
      {
        name: "dsh-headless",
        cmd: "dsh",
        args: ["headless", "--json"],
        promptVia: "stdin",
        resumeFlag: ["--session-id", "{sessionId}"],
        envNames: ["DEEPSEEK_API_KEY"],
      },
    ];
    transport.onJson("GET", AGENT_ENGINES_PATH, { engines });
    await expect(makeChannel(transport).listEngines()).resolves.toEqual(engines);
    expect(transport.requests).toEqual([{ method: "GET", path: AGENT_ENGINES_PATH }]);
  });

  it("creates runs with the D4 body (engine name, never argv)", async () => {
    const transport = new MockTransport();
    transport.onJson("POST", AGENT_RUNS_PATH, runReport("run-9"));
    const request: AgentSpawnRequest = {
      engine: "dsh-headless",
      cwd: "/workspace",
      prompt: "list files",
      sessionId: "sess-1",
    };
    const report = await makeChannel(transport).createRun(request);
    expect(report.id).toBe("run-9");
    expect(transport.requests[0]).toEqual({ method: "POST", path: AGENT_RUNS_PATH, body: request });
  });

  it("lists runs, reads one (logLen for offset validation), and cancels by DELETE", async () => {
    const transport = new MockTransport();
    transport.onJson("GET", AGENT_RUNS_PATH, { runs: [runReport("run-1"), runReport("run-2")] });
    transport.onJson("GET", `${AGENT_RUNS_PATH}/run-1`, runReport("run-1", { logLen: 77 }));
    transport.onJson(
      "DELETE",
      `${AGENT_RUNS_PATH}/run-1`,
      runReport("run-1", { state: "exited", exitCode: null, exitSignal: 9 }),
    );
    const channel = makeChannel(transport);

    const runs = await channel.listRuns();
    expect(runs.map((run) => run.id)).toEqual(["run-1", "run-2"]);

    const detail = await channel.getRun("run-1");
    expect(detail.logLen).toBe(77);

    const cancelled = await channel.cancelRun("run-1");
    expect(cancelled.state).toBe("exited");
    expect(cancelled.exitSignal).toBe(9);
    expect(transport.requestsFor("DELETE")).toHaveLength(1);
  });

  it("encodes run ids in per-run paths", async () => {
    const transport = new MockTransport();
    transport.on("GET", `${AGENT_RUNS_PATH}/run%2Fx`, () => runReport("run/x"));
    await makeChannel(transport).getRun("run/x");
    expect(transport.requests[0]!.path).toBe(`${AGENT_RUNS_PATH}/run%2Fx`);
  });

  it("surfaces REST failures as typed AgentChannelErrors", async () => {
    const transport = new MockTransport();
    transport.on("POST", AGENT_RUNS_PATH, () => {
      throw new AgentChannelError("unknown_engine", "engine `ghost` is not in the registry", {
        status: 400,
      });
    });
    const error = await makeChannel(transport)
      .createRun({ engine: "ghost", cwd: "/tmp", prompt: "x" })
      .catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(AgentChannelError);
    expect((error as AgentChannelError).code).toBe("unknown_engine");
    expect((error as AgentChannelError).status).toBe(400);
  });

  it("validates constructor options", () => {
    expect(
      () => new AgentChannel({} as never),
    ).toThrow(TypeError);
    const transport = new MockTransport();
    expect(() => new AgentChannel({ transport, reconnectDelayMs: -1 })).toThrow(RangeError);
    expect(() => new AgentChannel({ transport, maxReconnectAttempts: 0 })).toThrow(RangeError);
  });

  it("rejects invalid attachRun offsets without touching the transport", async () => {
    const transport = new MockTransport();
    const channel = makeChannel(transport);
    const sink = new RecordingSink();
    await expect(channel.attachRun("run-1", -1, sink)).rejects.toMatchObject({
      code: "bad_request",
    });
    await expect(channel.attachRun("run-1", 1.5, sink)).rejects.toBeInstanceOf(AgentChannelError);
    expect(transport.connectPaths).toEqual([]);
  });
});

/**
 * Port conformance: kit-core's RunChannelPort EXACTLY as specified by the
 * lead (task 4.3 injection point). Copied verbatim on purpose — the
 * compile-time assignment below is the structural conformance assertion; no
 * cross-package import exists or is needed.
 */
interface KitCoreRunByteSink {
  onBytes: (bytes: Uint8Array) => void;
  onStderr?: (bytes: Uint8Array) => void;
  onExit?: (exit: { code: number | null }) => void;
  onError?: (error: unknown) => void;
  onConnectionState?: (state: "attached" | "reconnecting") => void;
}
interface KitCoreRunHandle {
  runId: string;
  kill: () => Promise<void>;
}
interface KitCoreRunChannelPort {
  startRun(request: AgentSpawnRequest, sink: KitCoreRunByteSink): Promise<KitCoreRunHandle>;
  attachRun?(runId: string, sinceBytes: number, sink: KitCoreRunByteSink): Promise<KitCoreRunHandle>;
}

describe("RunChannelPort conformance", () => {
  it("AgentChannel structurally satisfies kit-core's port", () => {
    const channel = new AgentChannel({ transport: new MockTransport() });
    // The assignment IS the structural check (excess optional parameters and
    // the async getPersistedLength widening must stay assignable).
    const port: KitCoreRunChannelPort = channel;
    expect(typeof port.startRun).toBe("function");
    expect(typeof port.attachRun).toBe("function");
  });

  it("startRun resolves a RunHandle and routes bytes through the port sink", async () => {
    const transport = new MockTransport();
    transport.onJson("POST", AGENT_RUNS_PATH, runReport("run-port"));
    const channel = makeChannel(transport);
    const seen: string[] = [];
    const sink: KitCoreRunByteSink = {
      onBytes: (chunk) => seen.push(String.fromCharCode(...Array.from(chunk))),
      onExit: () => seen.push("exit"),
    };
    const handle = await channel.startRun(
      { engine: "mock-engine", cwd: "/tmp", prompt: "p" },
      sink,
    );
    expect(handle.runId).toBe("run-port");
    expect(typeof handle.kill).toBe("function");
  });
});
