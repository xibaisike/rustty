import assert from "node:assert/strict";
import { connect } from "node:net";
import test from "node:test";

import { decodeUtf8, encodeUtf8, NID, Rpc, Wire } from "@ttyx/vscode-protocol";
import { startPipe } from "../pipe/index.js";
import { startFixtureRuntime, waitFor } from "./relay-support.mjs";

const READY = 2;
const INITIALIZED = 1;

/** The browser end of one session: the leg's own bytes, framed by a wire. */
async function connectLeg(port) {
  const socket = connect({ host: "127.0.0.1", port });
  socket.setNoDelay(true);
  const wire = new Wire(socket, "browser");
  const scan = JSON.parse(decodeUtf8(await wire.next("control", 10000)));
  const ready = await wire.next("regular", 10000);
  assert.deepEqual([...ready], [READY], "the runtime reported readiness");
  wire.send(
    encodeUtf8(
      JSON.stringify({
        version: "1.151.0",
        remote: { authority: scan.authority },
      }),
    ),
  );
  const initialized = await wire.next("regular", 10000);
  assert.deepEqual(
    [...initialized],
    [INITIALIZED],
    "the runtime acknowledged the initialization data",
  );
  return { socket, wire, rpc: new Rpc(wire, { dispatch: () => undefined }) };
}

test("a closed forwarded leg ends only its own session, with the reason it closed for", async (t) => {
  const runtime = await startFixtureRuntime();
  t.after(() => runtime.close());
  const logs = [];
  const pipe = await startPipe({
    host: "127.0.0.1",
    port: 0,
    runtime: { host: runtime.host, port: runtime.port },
    log: (message) => logs.push(String(message)),
    timeouts: { connect: 5000, handshake: 5000, startup: 5000 },
  });
  t.after(() => pipe.close());

  const first = await connectLeg(pipe.port);
  const second = await connectLeg(pipe.port);
  t.after(() => {
    first.socket.destroy();
    second.socket.destroy();
  });
  await waitFor(() => pipe.sessions.size === 2, { message: "two sessions" });

  runtime.exthosts[0].socket.destroy();

  await waitFor(() => first.wire.closed, {
    message: "the first leg to close",
  });
  await waitFor(() => pipe.sessions.size === 1, {
    message: "one session left",
  });
  assert.ok(
    logs.some((line) =>
      /^VS Code pipe: .*the runtime closed the connection$/.test(line),
    ),
    `the pipe reported no reason:\n${logs.join("\n")}`,
  );

  // The other session still carries calls both ways.
  await second.rpc.call(
    NID.ExtHostWorkspace,
    "$initializeWorkspace",
    [{ id: "ttyx" }, true],
    { timeoutMs: 5000 },
  );
  assert.equal(runtime.exthosts[1].calls.length, 1);
  assert.equal(second.wire.closed, false);
});
