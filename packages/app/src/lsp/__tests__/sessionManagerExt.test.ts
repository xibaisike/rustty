import { describe, expect, it, vi } from "vitest";

import type { LspSessionRequest } from "../sessionManager";
import { LspSessionManager } from "../sessionManager";
import { FakeClient, flush, MockSocket } from "./testSupport";

// Output channels and tree views (vscode.window.createOutputChannel /
// createTreeView): what the relay publishes lands in the session, and what
// the editor does travels back as relay requests and notifications.

const RUST = "rust-analyzer";
const PATH = "repo/src/a.rs";

function request(path: string): LspSessionRequest {
  return { presetId: RUST, path, lspLanguageId: "rust" };
}

function setup() {
  const sockets: MockSocket[] = [];
  const clients: FakeClient[] = [];
  const manager = new LspSessionManager({
    connect: () => {
      const socket = new MockSocket();
      sockets.push(socket);
      return socket;
    },
    createClient: (transport, options) => {
      const client = new FakeClient(transport, options);
      clients.push(client);
      return client;
    },
    toastError: vi.fn(),
  });
  return { manager, sockets, clients };
}

async function openSession(harness: ReturnType<typeof setup>) {
  const handle = harness.manager.acquire(request(PATH));
  const socket = harness.sockets[harness.sockets.length - 1];
  socket.ready("/srv/workspace/repo", "/srv/workspace");
  await flush();
  const client = harness.clients[harness.clients.length - 1];
  client.resolveReady();
  await flush();
  return { handle, socket, client };
}

/** The JSON-RPC frames the manager sent, newest last. */
function sent(socket: MockSocket): Array<Record<string, unknown>> {
  return socket.sent.map((raw) => JSON.parse(raw) as Record<string, unknown>);
}

describe("LspSessionManager output channels", () => {
  it("collects channels in creation order and appends to their content", async () => {
    const harness = setup();
    const { client } = await openSession(harness);

    client.emitServerMessage("ttyx/outputChannel/register", {
      id: "one",
      name: "First",
      languageId: null,
      extensionId: "ext.one",
      log: false,
    });
    client.emitServerMessage("ttyx/outputChannel/register", {
      id: "two",
      name: "Second",
      log: true,
    });

    const before = harness.manager.outputChannelsFor(RUST, PATH);
    expect(
      before.map((channel) => [channel.id, channel.name, channel.log]),
    ).toEqual([
      ["one", "First", false],
      ["two", "Second", true],
    ]);

    client.emitServerMessage("ttyx/outputChannel/append", {
      id: "one",
      text: "hello\n",
    });

    const after = harness.manager.outputChannelsFor(RUST, PATH);
    expect(after[0]?.content).toBe("hello\n");
    // Entries are replaced, never mutated: observers compare by identity.
    expect(after[0]).not.toBe(before[0]);
    expect(after[1]).toBe(before[1]);
  });

  it("takes a relay snapshot as the channel's whole content", async () => {
    const harness = setup();
    const { client } = await openSession(harness);

    client.emitServerMessage("ttyx/outputChannel/register", {
      id: "one",
      name: "First",
    });
    client.emitServerMessage("ttyx/outputChannel/append", {
      id: "one",
      text: "dropped\n",
    });
    client.emitServerMessage("ttyx/outputChannel/set", {
      id: "one",
      content: "kept\n",
    });

    expect(harness.manager.outputChannelsFor(RUST, PATH)[0]?.content).toBe(
      "kept\n",
    );
  });

  it("carries a reveal and a close with a sequence of their own", async () => {
    const harness = setup();
    const { client } = await openSession(harness);
    client.emitServerMessage("ttyx/outputChannel/register", {
      id: "one",
      name: "First",
    });

    client.emitServerMessage("ttyx/outputChannel/reveal", {
      id: "one",
      preserveFocus: true,
    });
    const reveal = harness.manager.outputRevealFor(RUST, PATH);
    expect(reveal).toMatchObject({ id: "one", preserveFocus: true });

    client.emitServerMessage("ttyx/outputChannel/reveal", { id: "one" });
    expect(
      harness.manager.outputRevealFor(RUST, PATH)?.sequence,
    ).toBeGreaterThan(reveal?.sequence ?? 0);

    client.emitServerMessage("ttyx/outputChannel/close", { id: "one" });
    expect(harness.manager.outputClosedFor(RUST, PATH)).toMatchObject({
      id: "one",
    });
  });

  it("ignores traffic for a channel it never registered", async () => {
    const harness = setup();
    const { client } = await openSession(harness);

    client.emitServerMessage("ttyx/outputChannel/append", {
      id: "ghost",
      text: "nothing\n",
    });
    client.emitServerMessage("ttyx/outputChannel/reveal", { id: "ghost" });

    expect(harness.manager.outputChannelsFor(RUST, PATH)).toEqual([]);
    expect(harness.manager.outputRevealFor(RUST, PATH)).toBeNull();
  });

  it("drops a disposed channel and the reveal that named it", async () => {
    const harness = setup();
    const { client } = await openSession(harness);
    client.emitServerMessage("ttyx/outputChannel/register", {
      id: "one",
      name: "First",
    });
    client.emitServerMessage("ttyx/outputChannel/reveal", { id: "one" });

    client.emitServerMessage("ttyx/outputChannel/dispose", { id: "one" });

    expect(harness.manager.outputChannelsFor(RUST, PATH)).toEqual([]);
    expect(harness.manager.outputRevealFor(RUST, PATH)).toBeNull();
  });

  it("asks the relay to clear the channel the user cleared", async () => {
    const harness = setup();
    const { socket } = await openSession(harness);

    harness.manager.clearOutputChannel(RUST, PATH, "one");

    expect(sent(socket)).toEqual([
      {
        jsonrpc: "2.0",
        method: "ttyx/outputChannel/clear",
        params: { id: "one" },
      },
    ]);
  });

  it("forgets channels when the session dies", async () => {
    const harness = setup();
    const { socket, client } = await openSession(harness);
    client.emitServerMessage("ttyx/outputChannel/register", {
      id: "one",
      name: "First",
    });

    socket.exit(1, null, "boom");
    await flush();

    expect(harness.manager.outputChannelsFor(RUST, PATH)).toEqual([]);
  });
});

describe("LspSessionManager tree views", () => {
  it("registers a view and applies what the extension publishes", async () => {
    const harness = setup();
    const { client } = await openSession(harness);

    client.emitServerMessage("ttyx/treeView/register", {
      viewId: "ext.items",
      title: "Items",
      description: null,
      showCollapseAll: true,
      canSelectMany: false,
    });

    const registered = harness.manager.treeViewsFor(RUST, PATH)[0];
    expect(registered).toEqual({
      viewId: "ext.items",
      title: "Items",
      description: null,
      message: null,
      badge: null,
      showCollapseAll: true,
      canSelectMany: false,
      revision: 0,
    });

    client.emitServerMessage("ttyx/treeView/setTitle", {
      viewId: "ext.items",
      title: "Renamed",
      description: "two",
    });
    client.emitServerMessage("ttyx/treeView/setMessage", {
      viewId: "ext.items",
      message: "**working**",
    });
    client.emitServerMessage("ttyx/treeView/setBadge", {
      viewId: "ext.items",
      badge: { value: 3, tooltip: "three" },
    });
    client.emitServerMessage("ttyx/treeView/refresh", {
      viewId: "ext.items",
    });

    expect(harness.manager.treeViewsFor(RUST, PATH)[0]).toEqual({
      viewId: "ext.items",
      title: "Renamed",
      description: "two",
      message: "**working**",
      badge: { value: 3, tooltip: "three" },
      showCollapseAll: true,
      canSelectMany: false,
      revision: 1,
    });

    client.emitServerMessage("ttyx/treeView/dispose", {
      viewId: "ext.items",
    });
    expect(harness.manager.treeViewsFor(RUST, PATH)).toEqual([]);
  });

  it("pulls a view's items and normalizes the answer", async () => {
    const harness = setup();
    const { socket } = await openSession(harness);

    const pending = harness.manager.treeChildren(RUST, PATH, "ext.items");
    const request_ = sent(socket).at(-1);
    expect(request_).toMatchObject({
      jsonrpc: "2.0",
      method: "ttyx/treeView/getChildren",
      params: { viewId: "ext.items" },
    });

    socket.frame({
      jsonrpc: "2.0",
      id: request_?.id,
      result: {
        items: [
          {
            handle: "a",
            parentHandle: null,
            label: "Group",
            description: "2 items",
            tooltip: { markdown: "a group", trusted: false },
            command: { id: "ext.run", title: "Run", arguments: ["a"] },
            contextValue: "group",
            themeIcon: { id: "folder", color: null },
            collapsibleState: 1,
            checkbox: { checked: true, tooltip: "done" },
            accessibilityLabel: "Group of two",
          },
          { handle: "b" },
        ],
        errors: [{ handle: "a", message: "no children" }],
      },
    });

    await expect(pending).resolves.toEqual({
      items: [
        {
          handle: "a",
          parentHandle: null,
          label: "Group",
          description: "2 items",
          tooltip: {
            markdown: "a group",
            trusted: false,
            trustedCommands: null,
          },
          command: { id: "ext.run", title: "Run", arguments: ["a"] },
          contextValue: "group",
          themeIcon: { id: "folder", color: null },
          collapsibleState: 1,
          checkbox: { checked: true, tooltip: "done" },
          accessibilityLabel: "Group of two",
        },
        {
          handle: "b",
          parentHandle: null,
          label: "",
          description: null,
          tooltip: null,
          command: null,
          contextValue: null,
          themeIcon: null,
          collapsibleState: 0,
          checkbox: null,
          accessibilityLabel: null,
        },
      ],
      errors: [{ handle: "a", message: "no children" }],
    });
  });

  it("asks for the children of the handles it names", async () => {
    const harness = setup();
    const { socket } = await openSession(harness);

    const pending = harness.manager.treeChildren(RUST, PATH, "ext.items", [
      "a",
    ]);
    // The rejection is asserted before the frame that causes it.
    const answered = expect(pending).rejects.toThrow(
      'the tree view "ext.items" is gone',
    );
    const frame = sent(socket).at(-1);
    expect(frame).toMatchObject({
      method: "ttyx/treeView/getChildren",
      params: { viewId: "ext.items", handles: ["a"] },
    });

    socket.frame({
      jsonrpc: "2.0",
      id: frame?.id,
      error: { code: -32603, message: 'the tree view "ext.items" is gone' },
    });

    await answered;
  });

  it("rejects a pull no session answers", async () => {
    const harness = setup();
    await expect(
      harness.manager.treeChildren(RUST, PATH, "ext.items"),
    ).rejects.toThrow("No session serves this document");
  });

  it("fails a pull the session ends before answering", async () => {
    const harness = setup();
    const { socket } = await openSession(harness);
    const pending = harness.manager.treeChildren(RUST, PATH, "ext.items");
    const ended = expect(pending).rejects.toThrow(
      "The session ended before the request answered",
    );

    socket.exit(1, null, "boom");
    await flush();

    await ended;
  });

  it("reports what the user does in a view", async () => {
    const harness = setup();
    const { socket } = await openSession(harness);

    harness.manager.setTreeExpanded(RUST, PATH, "ext.items", "a", true);
    harness.manager.setTreeSelection(RUST, PATH, "ext.items", ["a"], "a");
    harness.manager.setTreeVisible(RUST, PATH, "ext.items", true);
    harness.manager.setTreeCheckbox(RUST, PATH, "ext.items", [
      { handle: "a", checked: true },
    ]);
    harness.manager.activateTreeItem(RUST, PATH, {
      id: "ext.run",
      arguments: ["a"],
    });

    expect(sent(socket)).toEqual([
      {
        jsonrpc: "2.0",
        method: "ttyx/treeView/setExpanded",
        params: { viewId: "ext.items", handle: "a", expanded: true },
      },
      {
        jsonrpc: "2.0",
        method: "ttyx/treeView/setSelection",
        params: {
          viewId: "ext.items",
          selectedHandles: ["a"],
          focusedHandle: "a",
        },
      },
      {
        jsonrpc: "2.0",
        method: "ttyx/treeView/setVisible",
        params: { viewId: "ext.items", visible: true },
      },
      {
        jsonrpc: "2.0",
        method: "ttyx/treeView/setCheckboxState",
        params: {
          viewId: "ext.items",
          updates: [{ handle: "a", checked: true }],
        },
      },
      {
        jsonrpc: "2.0",
        method: "ttyx/treeView/activate",
        params: { command: { id: "ext.run", arguments: ["a"] } },
      },
    ]);
  });
});
