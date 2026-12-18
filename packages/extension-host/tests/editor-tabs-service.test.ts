import { NID, type Rpc } from "@ttyx/vscode-protocol";
import { beforeEach, describe, expect, it } from "vitest";
import { createHostRpc } from "../src/rpc.js";
import { createEditorTabsServices } from "../src/services/editor-tabs/index.js";
import type {
  EditorTabGroupState,
  EditorTabState,
  EditorTabsPort,
} from "../src/services/editor-tabs/port.js";
import {
  createServiceDispatch,
  ServiceRegistry,
} from "../src/services/registry.js";
import { UnimplementedCalls } from "../src/services/unimplemented.js";
import { createUnsupportedPolicy } from "../src/services/unsupported.js";
import type { UriComponents } from "../src/uri.js";
import {
  connectHost,
  type Frame,
  REPLY_OK_JSON,
  REQUEST,
} from "./support/extension-host-peer.js";

interface Push {
  nid: number;
  method: string;
  args: unknown;
}

class FakeTabs implements EditorTabsPort {
  readonly closedTabs: string[] = [];
  readonly closedGroups: string[] = [];
  #listeners = new Set<() => void>();

  constructor(private groups: readonly EditorTabGroupState[]) {}

  state(): readonly EditorTabGroupState[] {
    return this.groups;
  }

  onDidChange(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  }

  closeTabs(tabIds: readonly string[]): boolean {
    this.closedTabs.push(...tabIds);
    return tabIds.every((id) =>
      this.groups.some((group) => group.tabs.some((tab) => tab.id === id)),
    );
  }

  closeGroups(groupIds: readonly string[]): boolean {
    this.closedGroups.push(...groupIds);
    return groupIds.every((id) => this.groups.some((group) => group.id === id));
  }

  change(groups: readonly EditorTabGroupState[]): void {
    this.groups = groups;
    for (const listener of [...this.#listeners]) listener();
  }
}

const uri: UriComponents = {
  $mid: 1,
  scheme: "vscode-remote",
  authority: "ttyx",
  path: "/workspace/notes.txt",
  query: "",
  fragment: "",
};

const documentTab = (
  overrides: Partial<EditorTabState> = {},
): EditorTabState => ({
  id: "editor::notes.txt",
  label: "notes.txt",
  input: { kind: "document", uri },
  isDirty: false,
  isPinned: false,
  isPreview: false,
  isActive: true,
  ...overrides,
});

const centerGroup = (
  overrides: Partial<EditorTabGroupState> = {},
): EditorTabGroupState => ({
  id: "center",
  isActive: true,
  viewColumn: 0,
  tabs: [documentTab()],
  ...overrides,
});

/** A host that records the pushes the service makes instead of sending them. */
function stubRpc(refuse = false): { rpc: Rpc; pushes: Push[] } {
  const pushes: Push[] = [];
  const rpc = {
    call: (nid: number, method: string, args: unknown) => {
      pushes.push({ nid, method, args });
      return refuse
        ? Promise.reject(new Error("the extension host refused the model"))
        : Promise.resolve(undefined);
    },
  } as unknown as Rpc;
  return { rpc, pushes };
}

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

let port: FakeTabs;
let services: ReturnType<typeof createEditorTabsServices>;
let pushes: Push[];

const call = (method: string, args: unknown[]): unknown =>
  services.handlers.MainThreadEditorTabs[method](method, args, undefined);

function setup(
  groups: readonly EditorTabGroupState[] = [centerGroup()],
  refuse = false,
): void {
  port = new FakeTabs(groups);
  const stub = stubRpc(refuse);
  pushes = stub.pushes;
  services = createEditorTabsServices({ port, rpc: stub.rpc });
}

beforeEach(() => {
  setup();
});

describe("editor tabs service", () => {
  it("reports the tab state in the shape the runtime reads", async () => {
    setup([
      centerGroup({
        tabs: [
          documentTab(),
          documentTab({
            id: "terminal::session-1",
            label: "session-1",
            input: { kind: "terminal" },
            isActive: false,
          }),
        ],
      }),
    ]);

    await services.sync();

    expect(pushes).toHaveLength(1);
    expect(pushes[0]).toMatchObject({
      nid: NID.ExtHostEditorTabs,
      method: "$acceptEditorTabModel",
    });
    expect(pushes[0].args).toEqual([
      [
        {
          groupId: 0,
          isActive: true,
          viewColumn: 0,
          tabs: [
            {
              id: "editor::notes.txt",
              label: "notes.txt",
              isActive: true,
              isDirty: false,
              isPinned: false,
              isPreview: false,
              input: { kind: 1, uri },
            },
            {
              id: "terminal::session-1",
              label: "session-1",
              isActive: false,
              isDirty: false,
              isPinned: false,
              isPreview: false,
              input: { kind: 8 },
            },
          ],
        },
      ],
    ]);
  });

  it("numbers a group when it first sees it, and keeps that number", async () => {
    await services.sync();

    port.change([
      centerGroup({ isActive: false }),
      {
        id: "left",
        isActive: true,
        viewColumn: 1,
        tabs: [documentTab({ id: "editor::other.txt", label: "other.txt" })],
      },
    ]);
    await services.sync();

    expect(pushes).toHaveLength(2);
    expect(pushes[1].args).toEqual([
      [
        {
          groupId: 0,
          isActive: false,
          viewColumn: 0,
          tabs: [expect.anything()],
        },
        {
          groupId: 1,
          isActive: true,
          viewColumn: 1,
          tabs: [expect.anything()],
        },
      ],
    ]);
  });

  it("does not report a model it already reported", async () => {
    await services.sync();
    await services.sync();

    expect(pushes).toHaveLength(1);
  });

  it("reports a model again when a tab changes", async () => {
    await services.sync();

    port.change([centerGroup({ tabs: [documentTab({ isDirty: true })] })]);
    await services.sync();

    expect(pushes).toHaveLength(2);
    expect(pushes[1].args).toEqual([
      [
        {
          groupId: 0,
          isActive: true,
          viewColumn: 0,
          tabs: [
            {
              id: "editor::notes.txt",
              label: "notes.txt",
              isActive: true,
              isDirty: true,
              isPinned: false,
              isPreview: false,
              input: { kind: 1, uri },
            },
          ],
        },
      ],
    ]);
  });

  it("reports nothing while no group is active", async () => {
    setup([centerGroup({ isActive: false })]);

    await services.sync();

    expect(pushes).toEqual([]);
  });

  it("follows the tabs ttyx changes, until it is disposed", async () => {
    port.change([centerGroup({ tabs: [documentTab({ isDirty: true })] })]);
    await services.sync();
    expect(pushes).toHaveLength(1);

    services.dispose();
    port.change([centerGroup({ tabs: [documentTab({ label: "renamed" })] })]);
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(pushes).toHaveLength(1);
  });

  it("keeps ttyx's tabs working when the extension host refuses a model", async () => {
    setup([centerGroup()], true);

    await expect(services.sync()).resolves.toBeUndefined();
    expect(pushes).toHaveLength(1);
  });

  it("closes the tabs a call names, and answers what ttyx reports", () => {
    expect(call("$closeTab", [["editor::notes.txt"], true])).toBe(true);
    expect(port.closedTabs).toEqual(["editor::notes.txt"]);

    expect(call("$closeTab", [["editor::missing.txt"]])).toBe(false);
  });

  it("closes the groups a call names by the numbers the model carried", async () => {
    await services.sync();

    expect(call("$closeGroup", [[0], false])).toBe(true);
    expect(port.closedGroups).toEqual(["center"]);

    expect(call("$closeGroup", [[7]])).toBe(false);
    expect(port.closedGroups).toEqual(["center"]);
  });

  it("refuses a call that names no identifier", () => {
    expect(() => call("$closeTab", [[42]])).toThrow(/tab that is not/);
    expect(() => call("$closeGroup", [["center"]])).toThrow(
      /group that is not/,
    );

    expect(port.closedTabs).toEqual([]);
    expect(port.closedGroups).toEqual([]);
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
    registry.implement("MainThreadEditorTabs", {
      ...services.handlers.MainThreadEditorTabs,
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

    const closeId = peer.request(NID.MainThreadEditorTabs, "$closeTab", [
      ["editor::notes.txt"],
      true,
    ]);
    const reply = await waitFor(() =>
      replies.find(
        (frame) => frame.requestId === closeId && frame.type === REPLY_OK_JSON,
      ),
    );
    running = false;

    expect(new TextDecoder().decode(reply.body.subarray(4))).toBe("true");
    expect(port.closedTabs).toEqual(["editor::notes.txt"]);
  });
});
