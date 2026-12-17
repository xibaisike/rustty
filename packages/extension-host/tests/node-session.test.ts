import { decodeUtf8, encodeUtf8, NID, readU8 } from "@ttyx/vscode-protocol";
import { describe, expect, expectTypeOf, it, vi } from "vitest";
import { createHostRpc } from "../src/rpc.js";
import type {
  NodeSession,
  NodeSocketLike,
  PipeScan,
} from "../src/session/node.js";
import { startNodeSession } from "../src/session/node.js";
import { FakeNodeRuntime } from "./support/fake-node.js";

const ACKNOWLEDGED = 5;
const REPLY_OK_JSON = 9;

const scan = {
  type: "ttyx/pipe-scan",
  authority: "127.0.0.1:9000",
  environment: { logsPath: { scheme: "file", path: "/logs" } },
  extensions: [{ identifier: { value: "publisher.extension" } }],
};

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

const stillAttaching = (attaching: Promise<unknown>) =>
  Promise.race([
    attaching.then(() => "attached"),
    tick().then(() => "still attaching"),
  ]);

/** What the browser host authors out of the scan the pipe performed. */
function authorInitData(scan: PipeScan): unknown {
  return {
    version: "1.151.0",
    remote: { authority: scan.authority },
    extensions: { allExtensions: scan.extensions },
  };
}

function attach(runtime: FakeNodeRuntime): Promise<NodeSession> {
  const attaching = startNodeSession({
    socket: runtime.socket,
    authorInitData,
    timeoutMs: 1000,
  });
  runtime.socket.open();
  runtime.scan(scan);
  runtime.ready();
  return attaching;
}

/** A session, once the runtime has acknowledged the initialization data. */
async function attached(runtime: FakeNodeRuntime): Promise<NodeSession> {
  const attaching = attach(runtime);
  await vi.waitFor(() => expect(runtime.frames).toHaveLength(1));
  runtime.initialized();
  return attaching;
}

describe("node transport adapter", () => {
  it("takes a WebSocket", () => {
    expectTypeOf<WebSocket>().toMatchTypeOf<NodeSocketLike>();
  });

  it("sends no frame before readiness, then the initialization data, and waits for the acknowledgement", async () => {
    const runtime = new FakeNodeRuntime();
    const attaching = startNodeSession({
      socket: runtime.socket,
      authorInitData,
      timeoutMs: 1000,
    });
    runtime.socket.open();
    runtime.scan(scan);
    await tick();

    expect(runtime.frames).toHaveLength(0);

    runtime.ready();
    await vi.waitFor(() => expect(runtime.frames).toHaveLength(1));
    expect(JSON.parse(decodeUtf8(runtime.frames[0]))).toEqual({
      version: "1.151.0",
      remote: { authority: "127.0.0.1:9000" },
      extensions: { allExtensions: scan.extensions },
    });
    // Nothing else is written, and no session exists, until the runtime
    // acknowledges the initialization data.
    expect(runtime.frames).toHaveLength(1);
    expect(await stillAttaching(attaching)).toBe("still attaching");

    runtime.initialized();
    const session = await attaching;

    expect(session.kind).toBe("node");
    expect(session.scan).toEqual({
      authority: "127.0.0.1:9000",
      environment: scan.environment,
      extensions: scan.extensions,
    });
    session.end();
  });

  it("refuses a leg that calls before acknowledging the initialization data", async () => {
    const runtime = new FakeNodeRuntime();
    const attaching = attach(runtime);
    await vi.waitFor(() => expect(runtime.frames).toHaveLength(1));

    runtime.request(NID.MainThreadWorkspace, "$initializeWorkspace", [
      {},
      true,
    ]);

    await expect(attaching).rejects.toThrow(
      /unexpected frame while waiting for the initialization acknowledgement/,
    );
    expect(runtime.frames).toHaveLength(1);
  });

  it("answers an extension-host call once the session is attached", async () => {
    const runtime = new FakeNodeRuntime();
    const session = await attached(runtime);

    const calls: { nid: number; method: string; args: unknown }[] = [];
    createHostRpc(session.channel, (nid, method, args) => {
      calls.push({ nid, method, args });
      return "answered";
    });
    runtime.request(NID.MainThreadWorkspace, "$initializeWorkspace", [
      { id: "ttyx" },
      true,
    ]);

    await vi.waitFor(() => expect(runtime.frames).toHaveLength(3));
    // The extension host is acknowledged before the call is answered.
    expect(readU8(runtime.frames[1], 0)).toBe(ACKNOWLEDGED);
    const reply = runtime.frames[2];
    expect(readU8(reply, 0)).toBe(REPLY_OK_JSON);
    expect(JSON.parse(decodeUtf8(reply.subarray(9)))).toBe("answered");
    expect(calls).toEqual([
      {
        nid: NID.MainThreadWorkspace,
        method: "$initializeWorkspace",
        args: [{ id: "ttyx" }, true],
      },
    ]);
    session.end();
  });

  it("rejects a leg whose first message is not the pipe's scan", async () => {
    const runtime = new FakeNodeRuntime();
    const attaching = startNodeSession({
      socket: runtime.socket,
      authorInitData,
      timeoutMs: 1000,
    });
    runtime.socket.open();
    runtime.peer.wire.sendControl({ type: "something else" });

    await expect(attaching).rejects.toThrow(/expected ttyx\/pipe-scan/);
    expect(runtime.frames).toHaveLength(0);
  });

  it("rejects when the socket closes before the handshake completes", async () => {
    const runtime = new FakeNodeRuntime();
    const attaching = startNodeSession({
      socket: runtime.socket,
      authorInitData,
      timeoutMs: 1000,
    });
    runtime.socket.open();
    runtime.socket.closedByPeer("node extension-host session ended");

    await expect(attaching).rejects.toThrow(
      /the connection closed \(code 1000, node extension-host session ended\)/,
    );
  });
});

describe("node session", () => {
  it("ends the session by disconnecting the leg", async () => {
    const runtime = new FakeNodeRuntime();
    const session = await attached(runtime);

    session.end();

    await expect(session.ended).resolves.toBe("ended by the host");
    expect(runtime.peer.wire.closed).toBe(true);
  });

  it("ends only the session whose leg closed, with the reason the server reported", async () => {
    const closing = new FakeNodeRuntime();
    const first = await attached(closing);
    const living = new FakeNodeRuntime();
    const second = await attached(living);
    const received: Uint8Array[] = [];
    second.channel.onRegular((frame) => received.push(frame));

    closing.socket.closedByPeer("node extension-host session ended");

    await expect(first.ended).resolves.toBe(
      "node extension host: the connection closed (code 1000, node extension-host session ended)",
    );
    expect(await stillAttaching(second.ended)).toBe("still attaching");

    living.peer.wire.send(encodeUtf8("a call from the second session"));
    await vi.waitFor(() =>
      expect(received.map((frame) => decodeUtf8(frame))).toEqual([
        "a call from the second session",
      ]),
    );
    second.end();
  });
});
