import { decodeUtf8, NID, readU32BE } from "@ttyx/vscode-protocol";
import { beforeEach, describe, expect, it } from "vitest";
import { createHostRpc } from "../src/rpc.js";
import { createClipboardServices } from "../src/services/clipboard/index.js";
import type { ClipboardPort } from "../src/services/clipboard/port.js";
import {
  createServiceDispatch,
  ServiceRegistry,
} from "../src/services/registry.js";
import { UnimplementedCalls } from "../src/services/unimplemented.js";
import { createUnsupportedPolicy } from "../src/services/unsupported.js";
import {
  connectHost,
  type Frame,
  REPLY_OK_EMPTY,
  REPLY_OK_JSON,
  REQUEST,
} from "./support/extension-host-peer.js";

class MemoryClipboard implements ClipboardPort {
  text = "";
  written: string[] = [];

  async readText(): Promise<string> {
    return this.text;
  }

  async writeText(text: string): Promise<void> {
    this.written.push(text);
    this.text = text;
  }
}

let clipboard: MemoryClipboard;
let services: ReturnType<typeof createClipboardServices>;

const call = (method: string, args: unknown[]): Promise<unknown> =>
  services.handlers.MainThreadClipboard[method](
    method,
    args,
    undefined,
  ) as Promise<unknown>;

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
  clipboard = new MemoryClipboard();
  services = createClipboardServices({ port: clipboard });
});

describe("clipboard service", () => {
  it("reads back exactly the text an extension wrote", async () => {
    await call("$writeText", ["héllo 世界\nsecond line"]);

    expect(await call("$readText", [])).toBe("héllo 世界\nsecond line");
  });

  it("writes the empty string and reads it back", async () => {
    await call("$writeText", ["something"]);
    await call("$writeText", [""]);

    expect(await call("$readText", [])).toBe("");
    expect(clipboard.written).toEqual(["something", ""]);
  });

  it("refuses a write that carries no text", () => {
    expect(() => call("$writeText", [42])).toThrow(/text/);
    expect(() => call("$writeText", [])).toThrow(/text/);

    expect(clipboard.written).toEqual([]);
  });

  it("answers a read the clipboard refuses with the failure", async () => {
    const refusing: ClipboardPort = {
      readText: () => Promise.reject(new Error("denied")),
      writeText: () => Promise.resolve(),
    };
    services = createClipboardServices({ port: refusing });

    await expect(call("$readText", [])).rejects.toThrow("denied");
  });

  it("answers over the call protocol, writing then reading the text", async () => {
    const { host, peer } = connectHost();
    const registry = new ServiceRegistry();
    createHostRpc(
      host,
      createServiceDispatch(
        registry,
        createUnsupportedPolicy(new UnimplementedCalls()),
      ),
    );
    registry.implement(
      "MainThreadClipboard",
      services.handlers.MainThreadClipboard,
    );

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

    const writeId = peer.request(NID.MainThreadClipboard, "$writeText", [
      "héllo 世界",
    ]);
    await waitFor(() =>
      replies.find(
        (frame) => frame.requestId === writeId && frame.type === REPLY_OK_EMPTY,
      ),
    );

    const readId = peer.request(NID.MainThreadClipboard, "$readText", []);
    const reply = await waitFor(() =>
      replies.find(
        (frame) => frame.requestId === readId && frame.type === REPLY_OK_JSON,
      ),
    );
    running = false;

    expect(decodeUtf8(reply.body, 4, 4 + readU32BE(reply.body, 0))).toBe(
      JSON.stringify("héllo 世界"),
    );
    expect(clipboard.text).toBe("héllo 世界");
  });
});
