import assert from "node:assert/strict";
import test from "node:test";

import { NID } from "@ttyx/vscode-protocol";
import {
  connectFacade,
  connectSession,
  folderUri,
  startRelayFixture,
  waitFor,
} from "./relay-support.mjs";

const SET_ENTRY_ARGS = [
  7, // entryId
  "fixture.language.item", // id
  "fixture.language", // extensionId
  "Fixture item", // name
  "$(check) Ready", // text
  { value: "All good", isTrusted: false }, // tooltip (MarkdownString)
  false, // hasTooltipProvider
  { id: "fixture.command", title: "Run" }, // command (internal DTO)
  undefined, // color
  { id: "statusBarItem.warningBackground" }, // backgroundColor
  true, // isLeftAligned
  42, // priority
  undefined, // accessibilityInformation
];

async function pairedFixture(t, options = {}) {
  const fixture = await startRelayFixture(t, options);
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

test("$setEntry is normalized and forwarded to the editor", async (t) => {
  const { session, facade, exthost } = await pairedFixture(t);

  await exthost.rpc.call(NID.MainThreadStatusBar, "$setEntry", SET_ENTRY_ARGS);
  const frame = await session.client.waitFor(
    (message) => message.method === "ttyx/statusBar/setEntry",
  );
  assert.deepEqual(frame.params, {
    entryId: 7,
    id: "fixture.language.item",
    extensionId: "fixture.language",
    name: "Fixture item",
    text: "$(check) Ready",
    tooltip: { markdown: "All good", trusted: false, trustedCommands: null },
    command: { id: "fixture.command", title: "Run" },
    backgroundColor: "statusBarItem.warningBackground",
    alignment: "left",
    priority: 42,
  });

  session.client.close();
  facade.client.close();
  await session.client.whenClosed();
});

test("a trusted tooltip keeps its markdown, and a plain color string survives", async (t) => {
  const { session, facade, exthost } = await pairedFixture(t);

  const args = [...SET_ENTRY_ARGS];
  args[5] = {
    value: '[Open Logs](command:fixture.command "Logs")',
    isTrusted: true,
  };
  args[8] = "#ff8800";
  await exthost.rpc.call(NID.MainThreadStatusBar, "$setEntry", args);
  const frame = await session.client.waitFor(
    (message) => message.method === "ttyx/statusBar/setEntry",
  );
  assert.deepEqual(frame.params.tooltip, {
    markdown: '[Open Logs](command:fixture.command "Logs")',
    trusted: true,
    trustedCommands: null,
  });
  assert.equal(frame.params.color, "#ff8800");

  args[5] = {
    value: "[Run](command:fixture.command)",
    isTrusted: { enabledCommands: ["fixture.command", 7] },
  };
  await exthost.rpc.call(NID.MainThreadStatusBar, "$setEntry", args);
  const scoped = await session.client.waitFor(
    (message) =>
      message.method === "ttyx/statusBar/setEntry" &&
      message.params.entryId === 7 &&
      message.params.tooltip?.trusted === false,
  );
  assert.deepEqual(scoped.params.tooltip, {
    markdown: "[Run](command:fixture.command)",
    trusted: false,
    trustedCommands: ["fixture.command"],
  });

  session.client.close();
  facade.client.close();
  await session.client.whenClosed();
});

test("$disposeEntry forwards the entry id to the editor", async (t) => {
  const { session, facade, exthost } = await pairedFixture(t);

  await exthost.rpc.call(NID.MainThreadStatusBar, "$disposeEntry", [7]);
  const frame = await session.client.waitFor(
    (message) => message.method === "ttyx/statusBar/disposeEntry",
  );
  assert.deepEqual(frame.params, { entryId: 7 });

  session.client.close();
  facade.client.close();
  await session.client.whenClosed();
});

test("activating an item executes its command in the extension host", async (t) => {
  const { session, facade, exthost } = await pairedFixture(t);

  session.client.send({
    jsonrpc: "2.0",
    method: "ttyx/statusBar/activate",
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
      (message) => message.method === "ttyx/statusBar/activate",
    ),
    false,
  );

  session.client.close();
  facade.client.close();
  await session.client.whenClosed();
});

test("a command that fails in the extension host leaves the session alive", async (t) => {
  const { fixture, session, facade, exthost } = await pairedFixture(t, {
    runtimeOptions: {
      exthostDispatch: ({ method }) =>
        method === "$executeContributedCommand"
          ? Promise.reject(new Error("the command threw"))
          : undefined,
    },
  });

  session.client.send({
    jsonrpc: "2.0",
    method: "ttyx/statusBar/activate",
    params: { command: { id: "fixture.command" } },
  });
  await waitFor(
    () =>
      exthost.calls.find(
        (entry) =>
          entry.name === "ExtHostCommands" &&
          entry.method === "$executeContributedCommand",
      ),
    { message: "the command to execute in the extension host" },
  );
  await waitFor(
    () =>
      fixture.logs.some((line) =>
        line.includes("ttyx/statusBar/activate failed: the command threw"),
      ),
    { message: "the failure to be logged" },
  );

  // The session still answers: a failed activation costs the extension its
  // command, never the editor its language server.
  session.client.send({
    jsonrpc: "2.0",
    id: 9,
    method: "ttyx/commands/execute",
    params: { id: "fixture.command" },
  });
  const answer = await session.client.waitFor((message) => message.id === 9);
  assert.equal(answer.error.code, -32603);

  session.client.close();
  facade.client.close();
  await session.client.whenClosed();
});
