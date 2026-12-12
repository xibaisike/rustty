import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";

import {
  connectFacade,
  connectSession,
  folderUri,
  startRelayFixture,
  waitFor,
} from "./relay-support.mjs";

test("a paired facade and the editor exchange frames in both directions", async (t) => {
  const fixture = await startRelayFixture(t);
  const root = fixture.workspace;
  const session = connectSession(fixture.relay.address, root);
  const facade = connectFacade(
    fixture.relay.address,
    folderUri(fixture.runtime, root),
  );
  await facade.paired;
  // The facade may speak before the session answers; the answer comes first.
  facade.client.send({
    jsonrpc: "2.0",
    method: "window/logMessage",
    params: { type: 3, message: "early" },
  });
  const answered = await session.client.waitFor((message) => message.id === 1);
  const result = await session.session;
  assert.equal(result.root, root);
  const early = await session.client.waitFor(
    (message) => message.method === "window/logMessage",
  );
  assert.ok(
    session.client.messages.indexOf(answered) <
      session.client.messages.indexOf(early),
  );

  session.client.send({
    jsonrpc: "2.0",
    id: 2,
    method: "initialize",
    params: { capabilities: {} },
  });
  const request = await facade.client.waitFor((message) => message.id === 2);
  assert.deepEqual(request, {
    jsonrpc: "2.0",
    id: 2,
    method: "initialize",
    params: { capabilities: {} },
  });

  facade.client.send({
    jsonrpc: "2.0",
    id: 2,
    result: { capabilities: { hoverProvider: true } },
  });
  const response = await session.client.waitFor((message) => message.id === 2);
  assert.deepEqual(response, {
    jsonrpc: "2.0",
    id: 2,
    result: { capabilities: { hoverProvider: true } },
  });

  facade.client.send({
    jsonrpc: "2.0",
    method: "textDocument/publishDiagnostics",
    params: { uri: `file://${join(root, "a.rs")}`, diagnostics: [] },
  });
  const diagnostics = await session.client.waitFor(
    (message) => message.method === "textDocument/publishDiagnostics",
  );
  assert.deepEqual(diagnostics.params.diagnostics, []);

  session.client.send({
    jsonrpc: "2.0",
    method: "textDocument/didOpen",
    params: {
      textDocument: {
        uri: `file://${join(root, "a.rs")}`,
        languageId: "fixture",
        version: 1,
        text: "x",
      },
    },
  });
  const forwarded = await facade.client.waitFor(
    (message) => message.method === "textDocument/didOpen",
  );
  assert.equal(forwarded.params.textDocument.text, "x");

  session.client.close();
  facade.client.close();
  await session.client.whenClosed();
});

test("editor frames sent before the facade pairs are held and relayed in order", async (t) => {
  const fixture = await startRelayFixture(t);
  const root = fixture.workspace;
  const session = connectSession(fixture.relay.address, root);
  session.client.send({
    jsonrpc: "2.0",
    id: 2,
    method: "initialize",
    params: { capabilities: {} },
  });
  session.client.send({
    jsonrpc: "2.0",
    method: "textDocument/didOpen",
    params: {
      textDocument: {
        uri: `file://${join(root, "a.rs")}`,
        languageId: "fixture",
        version: 1,
        text: "x",
      },
    },
  });

  const facade = connectFacade(
    fixture.relay.address,
    folderUri(fixture.runtime, root),
  );
  await facade.paired;
  const initialize = await facade.client.waitFor((message) => message.id === 2);
  const opened = await facade.client.waitFor(
    (message) => message.method === "textDocument/didOpen",
  );
  assert.equal(opened.params.textDocument.text, "x");
  assert.ok(
    facade.client.messages.indexOf(initialize) <
      facade.client.messages.indexOf(opened),
  );
  await session.session;

  session.client.close();
  facade.client.close();
  await session.client.whenClosed();
});

test("a facade whose root matches no session is rejected and closed", async (t) => {
  const fixture = await startRelayFixture(t);
  const root = fixture.workspace;
  const other = join(fixture.root, "elsewhere");
  await mkdir(other, { recursive: true });
  const session = connectSession(fixture.relay.address, root);

  const stranger = connectFacade(
    fixture.relay.address,
    folderUri(fixture.runtime, other),
  );
  await assert.rejects(stranger.paired, /no session is waiting/);
  await stranger.client.whenClosed();

  const facade = connectFacade(
    fixture.relay.address,
    folderUri(fixture.runtime, root),
  );
  await facade.paired;
  const result = await session.session;
  assert.equal(result.root, root);
  assert.equal(fixture.relay.sessions.size, 1);
  assert.equal(
    session.client.messages.some((message) => message.method === "ttyx/exit"),
    false,
  );

  session.client.close();
  facade.client.close();
  await session.client.whenClosed();
});

test("a facade that disconnects ends the session and its extension host", async (t) => {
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

  facade.client.close();
  const exit = await session.client.waitFor(
    (message) => message.method === "ttyx/exit",
  );
  assert.match(exit.params.reason, /language facade disconnected/);
  await session.client.whenClosed();
  await waitFor(() => exthost.closed, {
    message: "the extension host connection to close",
  });
  assert.equal(fixture.relay.sessions.size, 0);
});
