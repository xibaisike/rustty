import assert from "node:assert/strict";
import { createServer } from "node:net";
import test from "node:test";

import {
  CLIENT_URI,
  facade,
  fakeUri,
  fakeVscode,
  REMOTE_URI,
  range,
  waitFor,
} from "./facade-support.mjs";

const { MessageDecoder, encodeMessage } = facade.framing;
const { PAIR_ID, PAIR_METHOD, PairingError, pairWithRelay, parseAddress } =
  facade.pairing;
const { startFacade } = facade.activate;
const { capabilities } = facade.server;

const ROOT = "vscode-remote://127.0.0.1:8080/tmp/crate";

async function relay(t, { respond = () => null, hangUp = false } = {}) {
  const received = [];
  const sockets = new Set();
  let announceClose;
  const closed = new Promise((resolve) => {
    announceClose = resolve;
  });
  const server = createServer((socket) => {
    sockets.add(socket);
    const decoder = new MessageDecoder();
    socket.on("data", (chunk) => {
      for (const message of decoder.push(chunk)) {
        received.push(message);
        const answer = respond(message);
        if (answer) socket.write(encodeMessage(answer));
        if (hangUp) socket.destroy();
      }
    });
    socket.on("close", () => {
      sockets.delete(socket);
      announceClose();
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(async () => {
    for (const socket of sockets) socket.destroy();
    await new Promise((resolve) => server.close(resolve));
  });
  return {
    address: `127.0.0.1:${server.address().port}`,
    received,
    closed,
    send(message) {
      for (const socket of sockets) socket.write(encodeMessage(message));
    },
  };
}

test("the facade pairs with the relay that serves its workspace root", async (t) => {
  const server = await relay(t, {
    respond: (message) => ({
      jsonrpc: "2.0",
      id: message.id,
      result: { accepted: true },
    }),
  });

  const stream = await pairWithRelay({ address: server.address, root: ROOT });
  t.after(() => stream.close());

  assert.equal(server.received.length, 1);
  assert.deepEqual(server.received[0], {
    jsonrpc: "2.0",
    id: PAIR_ID,
    method: PAIR_METHOD,
    params: { root: ROOT },
  });

  stream.send({ jsonrpc: "2.0", id: 7, method: "ttyx/ping" });
  await waitFor(() => server.received.length === 2);
  assert.deepEqual(server.received[1], {
    jsonrpc: "2.0",
    id: 7,
    method: "ttyx/ping",
  });
});

test("the facade closes when the relay rejects an unmatched root", async (t) => {
  const server = await relay(t, {
    respond: (message) => ({
      jsonrpc: "2.0",
      id: message.id,
      error: {
        code: -32600,
        message:
          "no relay session serves vscode-remote://127.0.0.1:8080/tmp/other",
      },
    }),
  });

  await assert.rejects(
    pairWithRelay({
      address: server.address,
      root: "vscode-remote://127.0.0.1:8080/tmp/other",
    }),
    (error) =>
      error instanceof PairingError &&
      error.message ===
        "no relay session serves vscode-remote://127.0.0.1:8080/tmp/other",
  );
  await server.closed;
});

test("the facade closes when the relay hangs up before pairing", async (t) => {
  const server = await relay(t, { hangUp: true });

  await assert.rejects(
    pairWithRelay({ address: server.address, root: ROOT }),
    (error) =>
      error instanceof PairingError &&
      error.message === "relay closed the connection before pairing",
  );
  await server.closed;
});

test("no connection is attempted without a relay address", async () => {
  let attempted = 0;
  const connect = () => {
    attempted += 1;
    throw new Error("must not connect");
  };

  const session = await startFacade({
    vscode: fakeVscode({ folders: [{ uri: fakeUri(ROOT) }] }),
    context: { subscriptions: [] },
    version: "1.103.0",
    env: {},
    connect,
  });

  assert.equal(session, undefined);
  assert.equal(attempted, 0);
});

test("no connection is attempted without a workspace folder", async () => {
  let attempted = 0;
  const connect = () => {
    attempted += 1;
    throw new Error("must not connect");
  };

  const session = await startFacade({
    vscode: fakeVscode({ folders: [] }),
    context: { subscriptions: [] },
    version: "1.103.0",
    env: { TTYX_LSP_FACADE: "127.0.0.1:1" },
    connect,
  });

  assert.equal(session, undefined);
  assert.equal(attempted, 0);
});

test("a rejected pairing leaves no session behind", async (t) => {
  const server = await relay(t, {
    respond: (message) => ({
      jsonrpc: "2.0",
      id: message.id,
      error: { code: -32600, message: "no relay session serves this root" },
    }),
  });
  const vscode = fakeVscode({ folders: [{ uri: fakeUri(ROOT) }] });

  const session = await startFacade({
    vscode,
    context: { subscriptions: [] },
    version: "1.103.0",
    env: { TTYX_LSP_FACADE: server.address },
  });

  assert.equal(session, undefined);
  assert.equal(vscode.diagnosticListenerCount(), 0);
  assert.ok(
    vscode
      .outputChannels()[0]
      .lines.some((line) =>
        line.includes("failed: no relay session serves this root"),
      ),
    vscode.outputChannels()[0].lines.join("\n"),
  );
  await server.closed;
});

test("the facade logs its session to a `facade` output channel", async (t) => {
  const server = await relay(t, {
    respond: (message) =>
      message.method === PAIR_METHOD
        ? { jsonrpc: "2.0", id: message.id, result: { accepted: true } }
        : null,
  });
  const vscode = fakeVscode({
    folders: [{ uri: fakeUri(ROOT) }],
    documents: [{ uri: fakeUri(REMOTE_URI) }],
  });

  const session = await startFacade({
    vscode,
    context: { subscriptions: [] },
    version: "1.103.0",
    env: { TTYX_LSP_FACADE: server.address },
  });
  t.after(() => session?.dispose());

  const [channel] = vscode.outputChannels();
  assert.equal(channel.name, "facade");

  server.send({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} });
  await waitFor(() => server.received.length === 2);
  assert.ok(
    channel.lines.some((line) => line.includes("paired with the relay")),
    channel.lines.join("\n"),
  );
  assert.ok(
    channel.lines.some((line) => line.includes("initialize (facade 1.103.0)")),
    channel.lines.join("\n"),
  );

  session.dispose();
  assert.ok(
    channel.lines.some((line) => line.includes("session closed")),
    channel.lines.join("\n"),
  );
});

test("a session that never starts says why in its channel", async () => {
  const vscode = fakeVscode({ folders: [] });

  const session = await startFacade({
    vscode,
    context: { subscriptions: [] },
    version: "1.103.0",
    env: { TTYX_LSP_FACADE: "127.0.0.1:1" },
    connect: () => {
      throw new Error("must not connect");
    },
  });

  assert.equal(session, undefined);
  const [channel] = vscode.outputChannels();
  assert.equal(channel.name, "facade");
  assert.ok(
    channel.lines.some((line) => line.includes("no workspace folder is open")),
    channel.lines.join("\n"),
  );
});

test("relay addresses are limited to host and port", () => {
  assert.deepEqual(parseAddress("127.0.0.1:9123"), {
    host: "127.0.0.1",
    port: 9123,
  });
  assert.deepEqual(parseAddress(" [::1]:9123 "), {
    host: "::1",
    port: 9123,
  });
  for (const address of [
    undefined,
    null,
    "",
    "127.0.0.1",
    "127.0.0.1:",
    "127.0.0.1:0",
    "127.0.0.1:65536",
    "127.0.0.1:abc",
    "::1:9123",
  ]) {
    assert.equal(parseAddress(address), null, String(address));
  }
});

test("an unusable relay address is rejected without connecting", async () => {
  let attempted = 0;
  await assert.rejects(
    pairWithRelay({
      address: "127.0.0.1",
      root: ROOT,
      connect: () => {
        attempted += 1;
        throw new Error("must not connect");
      },
    }),
    (error) => error instanceof PairingError,
  );
  assert.equal(attempted, 0);
});

test("a paired session serves the editor and ends when it is disposed", async (t) => {
  const server = await relay(t, {
    respond: (message) =>
      message.method === PAIR_METHOD
        ? { jsonrpc: "2.0", id: message.id, result: { accepted: true } }
        : null,
  });
  const vscode = fakeVscode({
    folders: [{ uri: fakeUri(ROOT) }],
    documents: [{ uri: fakeUri(REMOTE_URI) }],
    diagnostics: [{ range: range(0, 0, 0, 1), message: "known", severity: 0 }],
  });
  const subscriptions = [];

  const session = await startFacade({
    vscode,
    context: { subscriptions },
    version: "1.103.0",
    env: { TTYX_LSP_FACADE: server.address },
  });
  t.after(() => session?.dispose());

  assert.notEqual(session, undefined);
  assert.equal(subscriptions.length, 2);
  assert.equal(vscode.diagnosticListenerCount(), 1);

  server.send({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} });
  await waitFor(() => server.received.length === 2);
  assert.deepEqual(server.received[1].result.capabilities, capabilities());

  server.send({
    jsonrpc: "2.0",
    method: "textDocument/didOpen",
    params: {
      textDocument: { uri: CLIENT_URI, languageId: "rust", version: 1 },
    },
  });
  await waitFor(() => server.received.length === 3);
  assert.deepEqual(server.received[2], {
    jsonrpc: "2.0",
    method: "textDocument/publishDiagnostics",
    params: {
      uri: CLIENT_URI,
      diagnostics: [
        {
          range: {
            start: { line: 0, character: 0 },
            end: { line: 0, character: 1 },
          },
          message: "known",
          severity: 1,
        },
      ],
    },
  });

  session.dispose();
  await server.closed;
  assert.equal(vscode.diagnosticListenerCount(), 0);
});
