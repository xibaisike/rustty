import assert from "node:assert/strict";
import { createServer } from "node:net";
import test from "node:test";

import { startPipeSession } from "../pipe/session.js";
import { startFixtureRuntime } from "./relay-support.mjs";

/** A listener the pipe has no business connecting to. */
async function decoy() {
  const connections = [];
  const server = createServer((socket) => {
    connections.push(socket);
    socket.on("error", () => {});
    socket.destroy();
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    connections,
    port: server.address().port,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

/** A port nothing listens on. */
async function closedPort() {
  const server = createServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  await new Promise((resolve) => server.close(resolve));
  return port;
}

test("the pipe connects only to the configured runtime address", async (t) => {
  const runtime = await startFixtureRuntime();
  t.after(() => runtime.close());
  const elsewhere = await decoy();
  t.after(() => elsewhere.close());
  const other = await decoy();
  t.after(() => other.close());

  const session = await startPipeSession({
    runtime: { host: runtime.host, port: runtime.port },
  });
  t.after(() => session.dispose());

  assert.equal(
    runtime.connections.length,
    2,
    "the management and the extension-host connection",
  );
  for (const socket of runtime.connections) {
    assert.equal(socket.localAddress, runtime.host);
    assert.equal(socket.localPort, runtime.port);
  }
  assert.equal(session.authority, runtime.authority);
  assert.equal(elsewhere.connections.length, 0);
  assert.equal(other.connections.length, 0);
});

test("a session pointed at an address nothing listens on connects nowhere else", async (t) => {
  const runtime = await startFixtureRuntime();
  t.after(() => runtime.close());
  const elsewhere = await decoy();
  t.after(() => elsewhere.close());
  const port = await closedPort();

  await assert.rejects(
    startPipeSession({ runtime: { host: "127.0.0.1", port } }),
    /ECONNREFUSED|connect/,
  );

  assert.equal(runtime.connections.length, 0);
  assert.equal(elsewhere.connections.length, 0);
});
