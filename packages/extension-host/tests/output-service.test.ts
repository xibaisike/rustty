import { NID } from "@ttyx/vscode-protocol";
import { beforeEach, describe, expect, it } from "vitest";
import { createHostRpc } from "../src/rpc.js";
import { createOutputServices } from "../src/services/output/index.js";
import type {
  OutputChannel,
  OutputPort,
  OutputUpdateKind,
} from "../src/services/output/port.js";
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

interface Update {
  id: string;
  kind: OutputUpdateKind;
  till: number | null;
}

class RecordingOutput implements OutputPort {
  readonly channels: OutputChannel[] = [];
  readonly updates: Update[] = [];
  readonly revealed: { id: string; preserveFocus: boolean }[] = [];
  readonly closed: string[] = [];
  readonly disposed: string[] = [];

  createChannel(channel: OutputChannel): void {
    this.channels.push(channel);
  }

  updateChannel(id: string, kind: OutputUpdateKind, till: number | null): void {
    this.updates.push({ id, kind, till });
  }

  revealChannel(id: string, preserveFocus: boolean): void {
    this.revealed.push({ id, preserveFocus });
  }

  closeChannel(id: string): void {
    this.closed.push(id);
  }

  disposeChannel(id: string): void {
    this.disposed.push(id);
  }
}

let output: RecordingOutput;
let services: ReturnType<typeof createOutputServices>;

const call = (method: string, args: unknown[]): unknown =>
  services.handlers.MainThreadOutputService[method](method, args, undefined);

const file = {
  $mid: 1,
  scheme: "vscode-remote",
  authority: "ttyx",
  path: "/logs/output_logging_1/1-Vim.log",
  query: "",
  fragment: "",
};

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
  output = new RecordingOutput();
  services = createOutputServices({ port: output });
});

describe("output service", () => {
  it("creates a channel and answers with the identifier it is named by", () => {
    const id = call("$register", ["Vim", file, "log", "publisher.vim"]);

    expect(typeof id).toBe("string");
    expect(output.channels).toEqual([
      {
        id,
        name: "Vim",
        file,
        languageId: "log",
        extensionId: "publisher.vim",
      },
    ]);
  });

  it("answers a channel that names no language or extension", () => {
    const id = call("$register", ["Vim", file, undefined, undefined]);

    expect(output.channels).toEqual([
      {
        id,
        name: "Vim",
        file,
        languageId: null,
        extensionId: null,
      },
    ]);
  });

  it("names every channel apart", () => {
    const first = call("$register", ["One", file]);
    const second = call("$register", ["Two", file]);

    expect(first).not.toBe(second);
  });

  it("reports an append, which names no offset", () => {
    const id = call("$register", ["Vim", file]);

    call("$update", [id, 1]);

    expect(output.updates).toEqual([{ id, kind: "append", till: null }]);
  });

  it("reports a replace and a clear up to the offset the call names", () => {
    const id = call("$register", ["Vim", file]);

    call("$update", [id, 2, 12]);
    call("$update", [id, 3, 30]);

    expect(output.updates).toEqual([
      { id, kind: "replace", till: 12 },
      { id, kind: "clear", till: 30 },
    ]);
  });

  it("shows a channel with the focus the call names", () => {
    const id = call("$register", ["Vim", file]);

    call("$reveal", [id, true]);
    call("$reveal", [id, false]);

    expect(output.revealed).toEqual([
      { id, preserveFocus: true },
      { id, preserveFocus: false },
    ]);
  });

  it("closes a channel, and takes it away when it is disposed", () => {
    const id = call("$register", ["Vim", file]);

    call("$close", [id]);
    call("$dispose", [id]);

    expect(output.closed).toEqual([id]);
    expect(output.disposed).toEqual([id]);
  });

  it("refuses a call that names no channel", () => {
    expect(() => call("$register", ["", file])).toThrow(/channel to create/);
    expect(() => call("$register", [42, file])).toThrow(/channel to create/);
    expect(() => call("$register", ["Vim"])).toThrow(/URI/);
    expect(() => call("$update", [undefined, 1])).toThrow(/output channel/);
    expect(() => call("$reveal", ["", true])).toThrow(/output channel/);
    expect(() => call("$close", [])).toThrow(/output channel/);
    expect(() => call("$dispose", [7])).toThrow(/output channel/);

    expect(output.channels).toEqual([]);
    expect(output.updates).toEqual([]);
  });

  it("refuses a call that names an update kind it does not know", () => {
    const id = call("$register", ["Vim", file]);

    expect(() => call("$update", [id, 9])).toThrow(/unknown output update/);
    expect(() => call("$update", [id, "append"])).toThrow(
      /unknown output update/,
    );

    expect(output.updates).toEqual([]);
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
    registry.implement("MainThreadOutputService", {
      ...services.handlers.MainThreadOutputService,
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

    const registerId = peer.request(NID.MainThreadOutputService, "$register", [
      "Vim",
      file,
      "log",
      "publisher.vim",
    ]);
    const registered = await waitFor(() =>
      replies.find(
        (frame) =>
          frame.requestId === registerId && frame.type === REPLY_OK_JSON,
      ),
    );
    expect(new TextDecoder().decode(registered.body.subarray(4))).toBe(
      JSON.stringify(output.channels[0].id),
    );

    const updateId = peer.request(NID.MainThreadOutputService, "$update", [
      output.channels[0].id,
      1,
    ]);
    await waitFor(() =>
      replies.find(
        (frame) =>
          frame.requestId === updateId && frame.type === REPLY_OK_EMPTY,
      ),
    );
    running = false;

    expect(output.updates).toEqual([
      { id: output.channels[0].id, kind: "append", till: null },
    ]);
  });
});
