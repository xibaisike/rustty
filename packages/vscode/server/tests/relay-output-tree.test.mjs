import assert from "node:assert/strict";
import test from "node:test";

import { NID } from "@ttyx/vscode-protocol";
import {
  connectFacade,
  connectSession,
  fixtureExtension,
  folderUri,
  startRelayFixture,
  waitFor,
} from "./relay-support.mjs";

const OUTPUT_REGISTER = "ttyx/outputChannel/register";
const OUTPUT_APPEND = "ttyx/outputChannel/append";
const OUTPUT_SET = "ttyx/outputChannel/set";
const TREE_REGISTER = "ttyx/treeView/register";

function logFile(runtime, name) {
  return {
    $mid: 1,
    scheme: "vscode-remote",
    authority: runtime.authority,
    path: `/fixture/logs/output_logging/${name}`,
    query: "",
    fragment: "",
  };
}

async function pairedFixture(t, runtimeOptions = {}) {
  const fixture = await startRelayFixture(t, { runtimeOptions });
  const root = fixture.workspace;
  const session = connectSession(fixture.relay.address, root);
  const facade = connectFacade(
    fixture.relay.address,
    folderUri(fixture.runtime, root),
  );
  await session.session;
  await facade.paired;
  const exthost = await waitFor(() => fixture.runtime.exthosts[0], {
    message: "an extension host connection",
  });
  return { fixture, root, session, facade, exthost };
}

function close(session, facade) {
  session.client.close();
  facade.client.close();
  return session.client.whenClosed();
}

/** Registers a channel the way `createOutputChannel` does, and returns it. */
async function openChannel(exthost, runtime, name = "Fixture") {
  const file = logFile(runtime, `1-${name}.log`);
  await exthost.rpc.call(NID.MainThreadLogger, "$createLogger", [
    file,
    { logLevel: "always", donotRotate: true, hidden: true },
  ]);
  const id = await exthost.rpc.call(NID.MainThreadOutputService, "$register", [
    name,
    file,
    "plaintext",
    "fixture.language",
  ]);
  return {
    file,
    id,
    log: (message) =>
      exthost.rpc.call(NID.MainThreadLogger, "$log", [file, [[2, message]]]),
  };
}

function treeItem(handle, overrides = {}) {
  return {
    handle,
    parentHandle: undefined,
    label: { label: handle },
    collapsibleState: 0,
    ...overrides,
  };
}

function withViews(authority) {
  const extension = fixtureExtension(authority);
  return [
    {
      ...extension,
      contributes: {
        ...extension.contributes,
        views: { explorer: [{ id: "fixture.tree", name: "Fixture tree" }] },
      },
    },
  ];
}

test("a channel's lines reach the editor as they are logged", async (t) => {
  const { fixture, session, facade, exthost } = await pairedFixture(t);

  const channel = await openChannel(exthost, fixture.runtime);
  assert.equal(typeof channel.id, "string");
  const registered = await session.client.waitFor(
    (message) => message.method === OUTPUT_REGISTER,
  );
  assert.deepEqual(registered.params, {
    id: channel.id,
    name: "Fixture",
    languageId: "plaintext",
    extensionId: "fixture.language",
    log: false,
  });

  await channel.log("hello\n");
  const appended = await session.client.waitFor(
    (message) => message.method === OUTPUT_APPEND,
  );
  assert.deepEqual(appended.params, { id: channel.id, text: "hello\n" });

  await close(session, facade);
});

test("lines logged before the channel registers are kept", async (t) => {
  const { fixture, session, facade, exthost } = await pairedFixture(t);
  const file = logFile(fixture.runtime, "1-Early.log");

  await exthost.rpc.call(NID.MainThreadLogger, "$createLogger", [file, {}]);
  await exthost.rpc.call(NID.MainThreadLogger, "$log", [
    file,
    [[2, "early\n"]],
  ]);
  const id = await exthost.rpc.call(NID.MainThreadOutputService, "$register", [
    "Early",
    file,
  ]);

  const appended = await session.client.waitFor(
    (message) => message.method === OUTPUT_APPEND,
  );
  assert.deepEqual(appended.params, { id, text: "early\n" });

  await close(session, facade);
});

test("replace() and clear() truncate at the offset the exthost counts", async (t) => {
  const { fixture, session, facade, exthost } = await pairedFixture(t);
  const channel = await openChannel(exthost, fixture.runtime);
  await session.client.waitFor((message) => message.method === OUTPUT_REGISTER);

  // "one\n" and "two\n" are eight bytes; replace() keeps what follows them.
  await channel.log("one\n");
  await channel.log("two\n");
  await channel.log("three\n");
  await exthost.rpc.call(NID.MainThreadOutputService, "$update", [
    channel.id,
    2,
    8,
  ]);
  const replaced = await session.client.waitFor(
    (message) => message.method === OUTPUT_SET,
  );
  assert.deepEqual(replaced.params, { id: channel.id, content: "three\n" });

  await exthost.rpc.call(NID.MainThreadOutputService, "$update", [
    channel.id,
    3,
    14,
  ]);
  const cleared = await session.client.waitFor(
    (message) => message.method === OUTPUT_SET && message.params.content === "",
  );
  assert.deepEqual(cleared.params, { id: channel.id, content: "" });

  await close(session, facade);
});

test("an append-only update never rewrites what the editor holds", async (t) => {
  const { fixture, session, facade, exthost } = await pairedFixture(t);
  const channel = await openChannel(exthost, fixture.runtime);
  await session.client.waitFor((message) => message.method === OUTPUT_REGISTER);

  await channel.log("line\n");
  await exthost.rpc.call(NID.MainThreadOutputService, "$update", [
    channel.id,
    1,
  ]);
  await channel.log("next\n");
  const appended = await session.client.waitFor(
    (message) =>
      message.method === OUTPUT_APPEND && message.params.text === "next\n",
  );
  assert.deepEqual(appended.params, { id: channel.id, text: "next\n" });
  assert.equal(
    session.client.messages.some((message) => message.method === OUTPUT_SET),
    false,
  );

  await close(session, facade);
});

test("showing, hiding and disposing a channel reach the editor", async (t) => {
  const { fixture, session, facade, exthost } = await pairedFixture(t);
  const channel = await openChannel(exthost, fixture.runtime);
  await session.client.waitFor((message) => message.method === OUTPUT_REGISTER);

  await exthost.rpc.call(NID.MainThreadOutputService, "$reveal", [
    channel.id,
    true,
  ]);
  const revealed = await session.client.waitFor(
    (message) => message.method === "ttyx/outputChannel/reveal",
  );
  assert.deepEqual(revealed.params, { id: channel.id, preserveFocus: true });

  await exthost.rpc.call(NID.MainThreadOutputService, "$close", [channel.id]);
  const closed = await session.client.waitFor(
    (message) => message.method === "ttyx/outputChannel/close",
  );
  assert.deepEqual(closed.params, { id: channel.id });

  await exthost.rpc.call(NID.MainThreadOutputService, "$dispose", [channel.id]);
  const disposed = await session.client.waitFor(
    (message) => message.method === "ttyx/outputChannel/dispose",
  );
  assert.deepEqual(disposed.params, { id: channel.id });

  await close(session, facade);
});

test("a log channel carries the id its logger was created with", async (t) => {
  const { fixture, session, facade, exthost } = await pairedFixture(t);
  const file = logFile(fixture.runtime, "Fixture.log");

  await exthost.rpc.call(NID.MainThreadLogger, "$createLogger", [
    file,
    {
      id: "fixture.language.Fixture.log",
      name: "Fixture",
      logLevel: 2,
      extensionId: "fixture.language",
    },
  ]);
  const registered = await session.client.waitFor(
    (message) => message.method === OUTPUT_REGISTER,
  );
  assert.deepEqual(registered.params, {
    id: "fixture.language.Fixture.log",
    name: "Fixture",
    languageId: null,
    extensionId: "fixture.language",
    log: true,
  });

  await close(session, facade);
});

test("loggers under the ttyx log scheme stay distinct by path", async (t) => {
  const { fixture, session, facade, exthost } = await pairedFixture(t);
  const logs = "/fixture/logs/20261220T101550";
  const logger = (path) => ({
    $mid: 1,
    scheme: "ttyx-log",
    authority: "",
    path,
    query: "",
    fragment: "",
  });
  const host = logger(`${logs}/remoteexthost.log`);
  const extension = logger(`${logs}/fixture.language/remoteexthost.log`);

  await exthost.rpc.call(NID.MainThreadLogger, "$createLogger", [
    host,
    { id: "remoteexthost", name: "Extension Host (Remote)" },
  ]);
  await exthost.rpc.call(NID.MainThreadLogger, "$createLogger", [
    extension,
    {
      id: "fixture.language.remoteexthost.log",
      name: "Fixture",
      extensionId: "fixture.language",
    },
  ]);
  await session.client.waitFor(
    (message) =>
      message.method === OUTPUT_REGISTER &&
      message.params?.id === "fixture.language.remoteexthost.log",
  );
  assert.deepEqual(
    session.client.messages
      .filter((message) => message.method === OUTPUT_REGISTER)
      .map((message) => message.params.id),
    ["remoteexthost", "fixture.language.remoteexthost.log"],
  );

  await exthost.rpc.call(NID.MainThreadLogger, "$log", [
    extension,
    [[3, "fixture line"]],
  ]);
  const appended = await session.client.waitFor(
    (message) => message.method === OUTPUT_APPEND,
  );
  assert.deepEqual(appended.params, {
    id: "fixture.language.remoteexthost.log",
    text: "fixture line\n",
  });

  await close(session, facade);
});

test("the extension host's log is a channel of one line per message, capped at a tail", async (t) => {
  const { fixture, session, facade, exthost } = await pairedFixture(t);
  const file = {
    $mid: 1,
    scheme: "ttyx-log",
    authority: "",
    path: "/fixture/logs/20261220T101550/remoteexthost.log",
    query: "",
    fragment: "",
  };

  await exthost.rpc.call(NID.MainThreadLogger, "$createLogger", [
    file,
    { id: "remoteexthost", name: "Extension Host (Remote)" },
  ]);
  const registered = await session.client.waitFor(
    (message) => message.method === OUTPUT_REGISTER,
  );
  assert.deepEqual(registered.params, {
    id: "remoteexthost",
    name: "Extension Host (Remote)",
    languageId: null,
    extensionId: null,
    log: true,
  });

  await exthost.rpc.call(NID.MainThreadLogger, "$log", [
    file,
    [
      [3, "Extension host started"],
      [4, "Activating fixture failed"],
    ],
  ]);
  const appended = await session.client.waitFor(
    (message) => message.method === OUTPUT_APPEND,
  );
  assert.deepEqual(appended.params, {
    id: "remoteexthost",
    text: "Extension host started\nActivating fixture failed\n",
  });

  const long = "x".repeat(600 * 1024);
  await exthost.rpc.call(NID.MainThreadLogger, "$log", [file, [[3, long]]]);
  const snapshot = await session.client.waitFor(
    (message) => message.method === OUTPUT_SET,
  );
  assert.equal(snapshot.params.id, "remoteexthost");
  assert.equal(snapshot.params.content.length, 512 * 1024);
  assert.ok(snapshot.params.content.endsWith("x\n"));

  await close(session, facade);
});

test("the editor clearing a channel drops what the relay retained", async (t) => {
  const { fixture, session, facade, exthost } = await pairedFixture(t);
  const channel = await openChannel(exthost, fixture.runtime);
  await session.client.waitFor((message) => message.method === OUTPUT_REGISTER);
  await channel.log("line\n");
  await session.client.waitFor((message) => message.method === OUTPUT_APPEND);

  session.client.send({
    jsonrpc: "2.0",
    method: "ttyx/outputChannel/clear",
    params: { id: channel.id },
  });
  const cleared = await session.client.waitFor(
    (message) => message.method === OUTPUT_SET,
  );
  assert.deepEqual(cleared.params, { id: channel.id, content: "" });

  await close(session, facade);
});

test("a registered tree view reaches the editor with its contributed title", async (t) => {
  const { session, facade, exthost } = await pairedFixture(t, {
    extensions: withViews,
  });

  await exthost.rpc.call(
    NID.MainThreadTreeViews,
    "$registerTreeViewDataProvider",
    ["fixture.tree", { showCollapseAll: true, canSelectMany: false }],
  );
  const registered = await session.client.waitFor(
    (message) => message.method === TREE_REGISTER,
  );
  assert.deepEqual(registered.params, {
    viewId: "fixture.tree",
    title: "Fixture tree",
    description: null,
    showCollapseAll: true,
    canSelectMany: false,
  });

  await exthost.rpc.call(NID.MainThreadTreeViews, "$refresh", ["fixture.tree"]);
  const refreshed = await session.client.waitFor(
    (message) => message.method === "ttyx/treeView/refresh",
  );
  assert.deepEqual(refreshed.params, { viewId: "fixture.tree" });

  await close(session, facade);
});

test("a view's title, message and badge reach the editor", async (t) => {
  const { session, facade, exthost } = await pairedFixture(t);
  await exthost.rpc.call(
    NID.MainThreadTreeViews,
    "$registerTreeViewDataProvider",
    ["fixture.tree", {}],
  );
  await session.client.waitFor((message) => message.method === TREE_REGISTER);

  await exthost.rpc.call(NID.MainThreadTreeViews, "$setTitle", [
    "fixture.tree",
    "Renamed",
    "what it shows",
  ]);
  const titled = await session.client.waitFor(
    (message) => message.method === "ttyx/treeView/setTitle",
  );
  assert.deepEqual(titled.params, {
    viewId: "fixture.tree",
    title: "Renamed",
    description: "what it shows",
  });

  await exthost.rpc.call(NID.MainThreadTreeViews, "$setMessage", [
    "fixture.tree",
    { value: "**busy**", isTrusted: false },
  ]);
  const messaged = await session.client.waitFor(
    (message) => message.method === "ttyx/treeView/setMessage",
  );
  assert.deepEqual(messaged.params, {
    viewId: "fixture.tree",
    message: "**busy**",
  });

  await exthost.rpc.call(NID.MainThreadTreeViews, "$setBadge", [
    "fixture.tree",
    { value: 3, tooltip: "three things" },
  ]);
  const badged = await session.client.waitFor(
    (message) => message.method === "ttyx/treeView/setBadge",
  );
  assert.deepEqual(badged.params, {
    viewId: "fixture.tree",
    badge: { value: 3, tooltip: "three things" },
  });

  await exthost.rpc.call(NID.MainThreadTreeViews, "$disposeTree", [
    "fixture.tree",
  ]);
  const disposed = await session.client.waitFor(
    (message) => message.method === "ttyx/treeView/dispose",
  );
  assert.deepEqual(disposed.params, { viewId: "fixture.tree" });

  await close(session, facade);
});

test("the editor pulls a view's items from the extension host", async (t) => {
  const root = treeItem("1/root", {
    parentHandle: undefined,
    label: { label: "Root", highlights: [[0, 2]] },
    description: "the root",
    tooltip: { value: "**tip**", isTrusted: true },
    command: {
      $ident: "ident",
      id: "__vsc-delegating",
      title: "Run",
      arguments: ["ident"],
      originalId: "fixture.command",
    },
    contextValue: "root",
    themeIcon: { id: "symbol-misc", color: { id: "charts.green" } },
    collapsibleState: 2,
    accessibilityInformation: { label: "The root item" },
    checkbox: { isChecked: true, tooltip: "tick it" },
  });
  const { session, facade, exthost } = await pairedFixture(t, {
    exthostDispatch: ({ name, method, args }) => {
      if (name !== "ExtHostTreeViews" || method !== "$getChildren")
        return undefined;
      // The relay asks for the roots with no handles at all.
      return args[1]
        ? [[0, treeItem("0/child", { parentHandle: args[1][0] })]]
        : [[0, root]];
    },
  });
  await exthost.rpc.call(
    NID.MainThreadTreeViews,
    "$registerTreeViewDataProvider",
    ["fixture.tree", {}],
  );
  await session.client.waitFor((message) => message.method === TREE_REGISTER);

  session.client.send({
    jsonrpc: "2.0",
    id: 11,
    method: "ttyx/treeView/getChildren",
    params: { viewId: "fixture.tree" },
  });
  const roots = await session.client.waitFor((message) => message.id === 11);
  assert.deepEqual(roots.result, {
    items: [
      {
        handle: "1/root",
        parentHandle: null,
        label: "Root",
        description: "the root",
        tooltip: { markdown: "**tip**", trusted: true, trustedCommands: null },
        command: {
          id: "__vsc-delegating",
          title: "Run",
          arguments: ["ident"],
        },
        contextValue: "root",
        themeIcon: { id: "symbol-misc", color: "charts.green" },
        collapsibleState: 2,
        checkbox: { checked: true, tooltip: "tick it" },
        accessibilityLabel: "The root item",
      },
    ],
    errors: [],
  });

  session.client.send({
    jsonrpc: "2.0",
    id: 12,
    method: "ttyx/treeView/getChildren",
    params: { viewId: "fixture.tree", handles: ["1/root"] },
  });
  const children = await session.client.waitFor((message) => message.id === 12);
  assert.deepEqual(children.result.items, [
    {
      handle: "0/child",
      parentHandle: "1/root",
      label: "0/child",
      description: null,
      tooltip: null,
      command: null,
      contextValue: null,
      themeIcon: null,
      collapsibleState: 0,
      checkbox: null,
      accessibilityLabel: null,
    },
  ]);

  await close(session, facade);
});

test("a handle whose children fail is reported, not dropped", async (t) => {
  const { session, facade, exthost } = await pairedFixture(t, {
    exthostDispatch: ({ name, method }) =>
      name === "ExtHostTreeViews" && method === "$getChildren"
        ? [{ index: 0, message: "the provider threw" }]
        : undefined,
  });
  await exthost.rpc.call(
    NID.MainThreadTreeViews,
    "$registerTreeViewDataProvider",
    ["fixture.tree", {}],
  );
  await session.client.waitFor((message) => message.method === TREE_REGISTER);

  session.client.send({
    jsonrpc: "2.0",
    id: 13,
    method: "ttyx/treeView/getChildren",
    params: { viewId: "fixture.tree", handles: ["1/root"] },
  });
  const answer = await session.client.waitFor((message) => message.id === 13);
  assert.deepEqual(answer.result, {
    items: [],
    errors: [{ handle: "1/root", message: "the provider threw" }],
  });

  await close(session, facade);
});

test("a view the relay never registered is answered, not fatal", async (t) => {
  const { session, facade } = await pairedFixture(t);

  session.client.send({
    jsonrpc: "2.0",
    id: 14,
    method: "ttyx/treeView/getChildren",
    params: { viewId: "missing.view" },
  });
  const answer = await session.client.waitFor((message) => message.id === 14);
  assert.equal(answer.error.code, -32603);
  assert.match(answer.error.message, /missing\.view/);
  assert.equal(session.client.closed, false);

  await close(session, facade);
});

test("the editor reports what it shows, and activates items", async (t) => {
  const { session, facade, exthost } = await pairedFixture(t);
  await exthost.rpc.call(
    NID.MainThreadTreeViews,
    "$registerTreeViewDataProvider",
    ["fixture.tree", {}],
  );
  await session.client.waitFor((message) => message.method === TREE_REGISTER);

  session.client.send({
    jsonrpc: "2.0",
    method: "ttyx/treeView/setExpanded",
    params: { viewId: "fixture.tree", handle: "1/root", expanded: true },
  });
  const expanded = await waitFor(
    () =>
      exthost.calls.find(
        (entry) =>
          entry.name === "ExtHostTreeViews" && entry.method === "$setExpanded",
      ),
    { message: "the expansion to reach the extension host" },
  );
  assert.deepEqual(expanded.args, ["fixture.tree", "1/root", true]);

  session.client.send({
    jsonrpc: "2.0",
    method: "ttyx/treeView/setSelection",
    params: {
      viewId: "fixture.tree",
      selectedHandles: ["1/root"],
      focusedHandle: "1/root",
    },
  });
  const selected = await waitFor(
    () =>
      exthost.calls.find(
        (entry) =>
          entry.name === "ExtHostTreeViews" &&
          entry.method === "$setSelectionAndFocus",
      ),
    { message: "the selection to reach the extension host" },
  );
  assert.deepEqual(selected.args, ["fixture.tree", ["1/root"], "1/root"]);

  session.client.send({
    jsonrpc: "2.0",
    method: "ttyx/treeView/setVisible",
    params: { viewId: "fixture.tree", visible: true },
  });
  const visible = await waitFor(
    () =>
      exthost.calls.find(
        (entry) =>
          entry.name === "ExtHostTreeViews" && entry.method === "$setVisible",
      ),
    { message: "the visibility to reach the extension host" },
  );
  assert.deepEqual(visible.args, ["fixture.tree", true]);

  session.client.send({
    jsonrpc: "2.0",
    method: "ttyx/treeView/setCheckboxState",
    params: {
      viewId: "fixture.tree",
      updates: [{ handle: "1/root", checked: true }],
    },
  });
  const checked = await waitFor(
    () =>
      exthost.calls.find(
        (entry) =>
          entry.name === "ExtHostTreeViews" &&
          entry.method === "$changeCheckboxState",
      ),
    { message: "the checkbox state to reach the extension host" },
  );
  assert.deepEqual(checked.args, [
    "fixture.tree",
    [{ treeItemHandle: "1/root", newState: true }],
  ]);

  session.client.send({
    jsonrpc: "2.0",
    method: "ttyx/treeView/activate",
    params: { command: { id: "fixture.command", arguments: ["a", 1] } },
  });
  const call = await waitFor(
    () =>
      exthost.calls.find(
        (entry) =>
          entry.name === "ExtHostCommands" &&
          entry.method === "$executeContributedCommand",
      ),
    { message: "the command to execute in the extension host" },
  );
  assert.deepEqual(call.args, ["fixture.command", "a", 1]);
  // The activation is relay traffic; the language facade never sees it.
  assert.equal(
    facade.client.messages.some(
      (message) => message.method === "ttyx/treeView/activate",
    ),
    false,
  );

  await close(session, facade);
});
