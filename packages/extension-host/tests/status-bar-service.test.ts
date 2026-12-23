import { NID } from "@ttyx/vscode-protocol";
import { beforeEach, describe, expect, it } from "vitest";
import { createHostRpc } from "../src/rpc.js";
import {
  createServiceDispatch,
  ServiceRegistry,
} from "../src/services/registry.js";
import { createStatusBarServices } from "../src/services/status-bar/index.js";
import type {
  StatusBarEntry,
  StatusBarPort,
} from "../src/services/status-bar/port.js";
import { UnimplementedCalls } from "../src/services/unimplemented.js";
import { createUnsupportedPolicy } from "../src/services/unsupported.js";
import {
  connectHost,
  type Frame,
  REPLY_OK_EMPTY,
  REQUEST,
} from "./support/extension-host-peer.js";

class RecordingStatusBar implements StatusBarPort {
  readonly entries = new Map<string, StatusBarEntry>();
  readonly disposed: string[] = [];

  setEntry(entry: StatusBarEntry): void {
    this.entries.set(entry.entryId, entry);
  }

  disposeEntry(entryId: string): void {
    this.disposed.push(entryId);
    this.entries.delete(entryId);
  }
}

let bar: RecordingStatusBar;
let services: ReturnType<typeof createStatusBarServices>;

const call = (method: string, args: unknown[]): unknown =>
  services.handlers.MainThreadStatusBar[method](method, args, undefined);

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

/** The call's thirteen arguments, in the order the protocol names them. */
const entryArgs = (
  overrides: Readonly<Record<number, unknown>> = {},
): unknown[] => {
  const args: unknown[] = [
    "pub.ext.item",
    "pub.ext.item",
    "pub.ext",
    "Item (Extension)",
    "$(check) Ready",
    { value: "**Ready**" },
    false,
    { $ident: undefined, id: "pub.ext.run", title: "Run", arguments: [1] },
    { id: "statusBarItem.warningBackground" },
    { id: "statusBarItem.warningBackground" },
    true,
    42,
    { label: "Ready", role: 2 },
  ];
  for (const [index, value] of Object.entries(overrides)) {
    args[Number(index)] = value;
  }
  return args;
};

beforeEach(() => {
  bar = new RecordingStatusBar();
  services = createStatusBarServices({ port: bar });
});

describe("status bar service", () => {
  it("publishes the entry the call describes", () => {
    call("$setEntry", entryArgs());

    expect(bar.entries.get("pub.ext.item")).toEqual({
      entryId: "pub.ext.item",
      extensionId: "pub.ext",
      name: "Item (Extension)",
      text: "$(check) Ready",
      tooltip: {
        markdown: "**Ready**",
        trusted: false,
        trustedCommands: null,
      },
      command: { id: "pub.ext.run", arguments: [1] },
      color: { kind: "theme", id: "statusBarItem.warningBackground" },
      backgroundColor: { kind: "theme", id: "statusBarItem.warningBackground" },
      alignLeft: true,
      priority: 42,
      accessibilityLabel: "Ready",
    });
  });

  it("answers an entry that names nothing optional", () => {
    call(
      "$setEntry",
      entryArgs({
        2: undefined,
        5: undefined,
        7: undefined,
        8: undefined,
        9: undefined,
        11: undefined,
        12: undefined,
      }),
    );

    expect(bar.entries.get("pub.ext.item")).toEqual({
      entryId: "pub.ext.item",
      extensionId: null,
      name: "Item (Extension)",
      text: "$(check) Ready",
      tooltip: null,
      command: null,
      color: null,
      backgroundColor: null,
      alignLeft: true,
      priority: null,
      accessibilityLabel: null,
    });
  });

  it("reads a tooltip and a colour written as they may be", () => {
    call("$setEntry", entryArgs({ 5: "plain", 8: "#ff0000", 10: false }));

    expect(bar.entries.get("pub.ext.item")).toMatchObject({
      tooltip: { markdown: "plain", trusted: false, trustedCommands: null },
      color: { kind: "css", value: "#ff0000" },
      alignLeft: false,
    });
  });

  it("keeps the trust a markdown tooltip declared", () => {
    call(
      "$setEntry",
      entryArgs({
        5: {
          value: "[Logs](command:pub.ext.logs)",
          isTrusted: true,
        },
      }),
    );
    expect(bar.entries.get("pub.ext.item")?.tooltip).toEqual({
      markdown: "[Logs](command:pub.ext.logs)",
      trusted: true,
      trustedCommands: null,
    });

    call(
      "$setEntry",
      entryArgs({
        5: {
          value: "[Logs](command:pub.ext.logs)",
          isTrusted: { enabledCommands: ["pub.ext.logs", 7] },
        },
      }),
    );
    expect(bar.entries.get("pub.ext.item")?.tooltip).toEqual({
      markdown: "[Logs](command:pub.ext.logs)",
      trusted: false,
      trustedCommands: ["pub.ext.logs"],
    });
  });

  it("replaces the entry an extension updates", () => {
    call("$setEntry", entryArgs());
    call("$setEntry", entryArgs({ 4: "$(error) Failed", 11: 7 }));

    expect(bar.entries.size).toBe(1);
    expect(bar.entries.get("pub.ext.item")).toMatchObject({
      text: "$(error) Failed",
      priority: 7,
    });
  });

  it("takes the entry away when the extension disposes it", () => {
    call("$setEntry", entryArgs());

    call("$disposeEntry", ["pub.ext.item"]);

    expect(bar.entries.size).toBe(0);
    expect(bar.disposed).toEqual(["pub.ext.item"]);
  });

  it("leaves the other entries when one is disposed", () => {
    call("$setEntry", entryArgs());

    call("$disposeEntry", ["pub.ext.other"]);

    expect(bar.entries.size).toBe(1);
    expect(bar.disposed).toEqual(["pub.ext.other"]);
  });

  it("refuses a call that names no entry", () => {
    expect(() => call("$setEntry", [])).toThrow(/status bar entry/);
    expect(() => call("$setEntry", [42])).toThrow(/status bar entry/);
    expect(() => call("$disposeEntry", [])).toThrow(/status bar entry/);

    expect(bar.entries.size).toBe(0);
    expect(bar.disposed).toEqual([]);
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
    registry.implement("MainThreadStatusBar", {
      ...services.handlers.MainThreadStatusBar,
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

    const setId = peer.request(
      NID.MainThreadStatusBar,
      "$setEntry",
      entryArgs(),
    );
    await waitFor(() =>
      replies.find(
        (frame) => frame.requestId === setId && frame.type === REPLY_OK_EMPTY,
      ),
    );
    expect(bar.entries.size).toBe(1);

    const disposeId = peer.request(NID.MainThreadStatusBar, "$disposeEntry", [
      "pub.ext.item",
    ]);
    await waitFor(() =>
      replies.find(
        (frame) =>
          frame.requestId === disposeId && frame.type === REPLY_OK_EMPTY,
      ),
    );
    running = false;

    expect(bar.entries.size).toBe(0);
  });
});
