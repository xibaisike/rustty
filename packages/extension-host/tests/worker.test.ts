import { decodeUtf8, encodeUtf8 } from "@ttyx/vscode-protocol";
import { afterEach, describe, expect, expectTypeOf, it, vi } from "vitest";
import type { MessagePortLike } from "../src/session/port-channel.js";
import { attachWorkerHost, type WorkerLike } from "../src/session/worker.js";
import { FakeWorker, type FakeWorkerOptions } from "./support/fake-worker.js";

const initData = { version: "1.151.0", workspace: { id: "ttyx" } };

const workers: FakeWorker[] = [];

function fakeWorker(options?: FakeWorkerOptions): FakeWorker {
  const worker = new FakeWorker(options);
  workers.push(worker);
  return worker;
}

const delivered = () => new Promise((resolve) => setTimeout(resolve, 0));

afterEach(() => {
  for (const worker of workers.splice(0)) worker.dispose();
});

describe("worker transport adapter", () => {
  it("takes a worker and a port the browser provides", () => {
    expectTypeOf<Worker>().toMatchTypeOf<WorkerLike>();
    expectTypeOf<MessagePort>().toMatchTypeOf<MessagePortLike>();
  });

  it("initializes the worker once, with the ports it hands to extensions", async () => {
    const worker = fakeWorker();
    const extension = new MessageChannel();

    const host = await attachWorkerHost({
      worker,
      initData,
      ports: new Map([["publisher.extension", extension.port2]]),
    });

    expect(worker.posted).toHaveLength(1);
    const [{ message, transfer }] = worker.posted;
    const init = message as { type: unknown; data: unknown };
    expect(init.type).toBe("vscode.init");
    expect(init.data).toBeInstanceOf(Map);
    const portMap = init.data as Map<string, unknown>;
    expect([...portMap.keys()]).toEqual(["publisher.extension"]);
    expect(portMap.get("publisher.extension")).toBe(extension.port2);
    expect(transfer).toHaveLength(1);
    expect(transfer[0]).toBe(extension.port2);
    expect(host.port).toBe(worker.handedBack);
    // The bundle installs its handler while it evaluates, so it is initialized
    // only once it has handed its port back.
    expect(worker.log.indexOf("port")).toBeLessThan(worker.log.indexOf("init"));

    extension.port1.close();
    extension.port2.close();
  });

  it("sends no frame before readiness, then the initialization data, and waits for the acknowledgement", async () => {
    const worker = fakeWorker();

    await attachWorkerHost({ worker, initData });

    expect(worker.log.indexOf("ready")).toBeLessThan(
      worker.log.indexOf("host-frame"),
    );
    expect(worker.log.indexOf("host-frame")).toBeLessThan(
      worker.log.indexOf("initialized"),
    );
    expect(worker.hostFrames).toHaveLength(1);
    expect(worker.initData).toEqual(initData);
  });

  it("hands the port over as the call transport", async () => {
    const early = encodeUtf8("a frame that arrived before a consumer");
    const worker = fakeWorker({ afterInitialized: [early] });

    const { channel } = await attachWorkerHost({ worker, initData });
    await delivered();
    const received: Uint8Array[] = [];
    channel.onRegular((frame) => received.push(frame));

    await vi.waitFor(() =>
      expect(received.map((frame) => decodeUtf8(frame))).toEqual([
        decodeUtf8(early),
      ]),
    );

    channel.send(encodeUtf8("a call frame"));
    await vi.waitFor(() => expect(worker.hostFrames).toHaveLength(2));
    expect(decodeUtf8(worker.hostFrames[1])).toBe("a call frame");
  });

  it("ignores messages on the worker's own scope that are not its port", async () => {
    const worker = fakeWorker({ beforePort: [{ type: "_newWorker", id: 1 }] });

    const host = await attachWorkerHost({ worker, initData });

    expect(host.port).toBe(worker.handedBack);
    expect(worker.initData).toEqual(initData);
  });

  it("ends the attach when the worker fails before it hands back a port", async () => {
    const worker = fakeWorker();

    const attached = attachWorkerHost({ worker, initData });
    worker.fail("the bundle threw");

    await expect(attached).rejects.toThrow(/the bundle threw/);
    expect(worker.terminateCalls).toBe(1);
  });
});
