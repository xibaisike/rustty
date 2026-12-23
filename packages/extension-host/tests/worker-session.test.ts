import { decodeUtf8, encodeUtf8 } from "@ttyx/vscode-protocol";
import { afterEach, describe, expect, it, vi } from "vitest";
import { startWorkerSession } from "../src/session/worker.js";
import { FakeWorker } from "./support/fake-worker.js";

const initData = { version: "1.151.0" };

const workers: FakeWorker[] = [];

function fakeWorker(): FakeWorker {
  const worker = new FakeWorker();
  workers.push(worker);
  return worker;
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

const stillPending = async (ended: Promise<string>) =>
  Promise.race([ended, tick().then(() => "still running")]);

afterEach(() => {
  for (const worker of workers.splice(0)) worker.dispose();
});

describe("worker session", () => {
  it("ends the session by telling the bundle to terminate over its port", async () => {
    const worker = fakeWorker();
    const session = await startWorkerSession({
      worker,
      initData,
      id: "first",
    });

    expect(session.kind).toBe("worker");
    session.end();
    await expect(session.ended).resolves.toBe("terminated by the host");

    await vi.waitFor(() => expect(worker.terminated).toBe(true));
    expect(worker.hostFrames).toHaveLength(2);
    expect([...worker.hostFrames[1]]).toEqual([0x03]);
  });

  it("ends a session once", async () => {
    const worker = fakeWorker();
    const session = await startWorkerSession({ worker, initData });

    session.end();
    session.end();
    await session.ended;
    await vi.waitFor(() => expect(worker.terminated).toBe(true));
    await tick();

    expect(worker.hostFrames).toHaveLength(2);
  });

  it("leaves another live session working", async () => {
    const ending = fakeWorker();
    const first = await startWorkerSession({ worker: ending, initData });
    const living = fakeWorker();
    const second = await startWorkerSession({ worker: living, initData });
    const received: Uint8Array[] = [];
    second.channel.onRegular((frame) => received.push(frame));

    first.end();
    await expect(first.ended).resolves.toBe("terminated by the host");

    expect(living.terminated).toBe(false);
    expect(await stillPending(second.ended)).toBe("still running");

    living.send(encodeUtf8("a call from the second session"));
    await vi.waitFor(() =>
      expect(received.map((frame) => decodeUtf8(frame))).toEqual([
        "a call from the second session",
      ]),
    );

    second.channel.send(encodeUtf8("an answer"));
    await vi.waitFor(() => expect(living.hostFrames).toHaveLength(2));
    expect(decodeUtf8(living.hostFrames[1])).toBe("an answer");
  });

  it("ends only the failed session when a worker exits unexpectedly", async () => {
    const failing = fakeWorker();
    const first = await startWorkerSession({ worker: failing, initData });
    const living = fakeWorker();
    const second = await startWorkerSession({ worker: living, initData });
    const received: Uint8Array[] = [];
    second.channel.onRegular((frame) => received.push(frame));

    failing.fail("the worker crashed");

    await expect(first.ended).resolves.toBe(
      "extension host worker failed: the worker crashed",
    );
    expect(failing.terminateCalls).toBe(1);
    expect(living.terminated).toBe(false);
    expect(await stillPending(second.ended)).toBe("still running");

    living.send(encodeUtf8("still working"));
    await vi.waitFor(() =>
      expect(received.map((frame) => decodeUtf8(frame))).toEqual([
        "still working",
      ]),
    );
  });
});
