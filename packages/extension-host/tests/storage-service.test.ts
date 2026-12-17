import { NID } from "@ttyx/vscode-protocol";
import { beforeEach, describe, expect, it } from "vitest";
import { createHostRpc } from "../src/rpc.js";
import {
  createServiceDispatch,
  ServiceRegistry,
} from "../src/services/registry.js";
import { createStorageServices } from "../src/services/storage/index.js";
import type { StoragePort } from "../src/services/storage/port.js";
import { UnimplementedCalls } from "../src/services/unimplemented.js";
import { createUnsupportedPolicy } from "../src/services/unsupported.js";
import {
  connectHost,
  type Frame,
  REPLY_OK_EMPTY,
  REPLY_OK_JSON,
  REQUEST,
} from "./support/extension-host-peer.js";

class MemoryStorage implements StoragePort {
  readonly values = new Map<string, unknown>();

  get(shared: boolean, key: string): unknown {
    return this.values.get(`${shared ? "shared" : "workspace"}:${key}`);
  }

  set(shared: boolean, key: string, value: unknown): void {
    this.values.set(`${shared ? "shared" : "workspace"}:${key}`, value);
  }
}

let storage: MemoryStorage;
let services: ReturnType<typeof createStorageServices>;

const call = (method: string, args: unknown[]): unknown =>
  services.handlers.MainThreadStorage[method](method, args, undefined);

async function waitFor<T>(
  read: () => T | undefined,
  timeoutMs = 1000,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = read();
    if (value !== undefined) return value;
    if (Date.now() > deadline) throw new Error("timed out waiting for a frame");
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

beforeEach(() => {
  storage = new MemoryStorage();
  services = createStorageServices({ port: storage });
});

describe("storage service", () => {
  it("answers a later session with what an extension stored", () => {
    call("$setValue", [true, "publisher.vim", { lastMode: "normal" }]);

    expect(call("$initializeExtensionStorage", [true, "publisher.vim"])).toBe(
      JSON.stringify({ lastMode: "normal" }),
    );
  });

  it("answers the text the runtime parses, whatever the value's shape", () => {
    call("$setValue", [false, "publisher.vim", { count: 2, names: ["a"] }]);

    const answer = call("$initializeExtensionStorage", [
      false,
      "publisher.vim",
    ]);

    expect(typeof answer).toBe("string");
    expect(JSON.parse(answer as string)).toEqual({ count: 2, names: ["a"] });
  });

  it("answers nothing for an extension that stored nothing", () => {
    expect(call("$initializeExtensionStorage", [true, "publisher.vim"])).toBe(
      undefined,
    );
  });

  it("keeps an extension's shared and workspace values apart", () => {
    call("$setValue", [true, "publisher.vim", { scope: "shared" }]);
    call("$setValue", [false, "publisher.vim", { scope: "workspace" }]);

    expect(call("$initializeExtensionStorage", [true, "publisher.vim"])).toBe(
      JSON.stringify({ scope: "shared" }),
    );
    expect(call("$initializeExtensionStorage", [false, "publisher.vim"])).toBe(
      JSON.stringify({ scope: "workspace" }),
    );
  });

  it("keeps each extension's values apart", () => {
    call("$setValue", [true, "publisher.vim", { owner: "vim" }]);
    call("$setValue", [true, "publisher.other", { owner: "other" }]);

    expect(call("$initializeExtensionStorage", [true, "publisher.other"])).toBe(
      JSON.stringify({ owner: "other" }),
    );
  });

  it("refuses a call that names no extension", () => {
    expect(() => call("$setValue", [true, "", {}])).toThrow(
      /extension storage/,
    );
    expect(() => call("$initializeExtensionStorage", [true])).toThrow(
      /extension storage/,
    );

    expect(storage.values.size).toBe(0);
  });

  it("answers over the call protocol", async () => {
    const { host, peer } = connectHost();
    const registry = new ServiceRegistry();
    createHostRpc(
      host,
      createServiceDispatch(
        registry,
        createUnsupportedPolicy(new UnimplementedCalls()),
      ),
    );
    registry.implement("MainThreadStorage", {
      ...services.handlers.MainThreadStorage,
    });

    const replies: Frame[] = [];
    let running = true;
    void (async () => {
      while (running) {
        let frame: Frame;
        try {
          frame = await peer.nextFrame(20);
        } catch {
          continue;
        }
        if (frame.type === REQUEST) peer.replyEmpty(frame.requestId);
        else replies.push(frame);
      }
    })();

    const setId = peer.request(NID.MainThreadStorage, "$setValue", [
      true,
      "publisher.vim",
      { lastMode: "insert" },
    ]);
    await waitFor(() =>
      replies.find(
        (frame) => frame.requestId === setId && frame.type === REPLY_OK_EMPTY,
      ),
    );

    const readId = peer.request(
      NID.MainThreadStorage,
      "$initializeExtensionStorage",
      [true, "publisher.vim"],
    );
    const reply = await waitFor(() =>
      replies.find(
        (frame) => frame.requestId === readId && frame.type === REPLY_OK_JSON,
      ),
    );
    running = false;

    expect(JSON.parse(new TextDecoder().decode(reply.body.subarray(4)))).toBe(
      JSON.stringify({ lastMode: "insert" }),
    );
  });
});
