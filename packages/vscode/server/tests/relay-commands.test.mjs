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

async function pairedFixture(t) {
  const fixture = await startRelayFixture(t);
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

test("a command the exthost registers reaches the editor", async (t) => {
  const { session, facade } = await pairedFixture(t);

  const frame = await session.client.waitFor(
    (message) => message.method === "ttyx/commands/register",
  );
  assert.deepEqual(frame.params, {
    id: "fixture.command",
    extensionId: "fixture.language",
  });

  await close(session, facade);
});

test("unregistering a command tells the editor", async (t) => {
  const { session, facade, exthost } = await pairedFixture(t);
  await session.client.waitFor(
    (message) => message.method === "ttyx/commands/register",
  );

  await exthost.rpc.call(NID.MainThreadCommands, "$unregisterCommand", [
    "fixture.command",
  ]);
  const frame = await session.client.waitFor(
    (message) => message.method === "ttyx/commands/unregister",
  );
  assert.deepEqual(frame.params, { id: "fixture.command" });

  await close(session, facade);
});

test("the editor executes a registered command in the extension host", async (t) => {
  const { session, facade, exthost } = await pairedFixture(t);

  session.client.send({
    jsonrpc: "2.0",
    id: 7,
    method: "ttyx/commands/execute",
    params: { id: "fixture.command", arguments: ["a", 1] },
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
  const answer = await session.client.waitFor((message) => message.id === 7);
  assert.deepEqual(answer, { jsonrpc: "2.0", id: 7, result: null });
  // The execution is relay traffic; the language facade never sees it.
  assert.equal(
    facade.client.messages.some(
      (message) => message.method === "ttyx/commands/execute",
    ),
    false,
  );

  await close(session, facade);
});

test("an id no extension registered is answered with an error", async (t) => {
  const { session, facade, exthost } = await pairedFixture(t);

  session.client.send({
    jsonrpc: "2.0",
    id: 8,
    method: "ttyx/commands/execute",
    params: { id: "fixture.missing" },
  });
  const answer = await session.client.waitFor((message) => message.id === 8);
  assert.equal(answer.error.code, -32603);
  assert.match(answer.error.message, /fixture\.missing/);
  assert.equal(
    exthost.calls.some(
      (entry) => entry.method === "$executeContributedCommand",
    ),
    false,
  );

  await close(session, facade);
});

test("the exthost's own $executeCommand delegates a contributed command back", async (t) => {
  const { session, facade, exthost } = await pairedFixture(t);

  const result = await exthost.rpc.call(
    NID.MainThreadCommands,
    "$executeCommand",
    ["fixture.command", ["x"]],
  );
  assert.equal(result, undefined);
  const call = await waitFor(
    () =>
      exthost.calls.find(
        (entry) =>
          entry.name === "ExtHostCommands" &&
          entry.method === "$executeContributedCommand",
      ),
    { message: "the command to execute in the extension host" },
  );
  assert.deepEqual(call.args, ["fixture.command", "x"]);

  await close(session, facade);
});
