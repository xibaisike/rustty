import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";

import { decodeUtf8, encodeUtf8, NID, Rpc, Wire } from "@ttyx/vscode-protocol";
import { PIPE_SCAN_MESSAGE, startPipeSession } from "../pipe/session.js";

const launcher = fileURLToPath(new URL("../server.mjs", import.meta.url));

const READY = 2;
const INITIALIZED = 1;

/** A `WireTransport` over the pipe's leg, which is what the browser host sees. */
function legTransport(leg) {
  const data = [];
  const close = [];
  const error = [];
  return {
    on(event, listener) {
      if (event === "data") data.push(listener);
      else if (event === "close") close.push(listener);
      else error.push(listener);
      return this;
    },
    write: (chunk) => leg.write(chunk),
    destroy: () => leg.close(),
    feed: (chunk) => {
      for (const listener of data) listener(chunk);
    },
    closed: () => {
      for (const listener of close) listener();
    },
    errored: (cause) => {
      for (const listener of error) listener(cause);
    },
  };
}

async function freePort() {
  const reservation = createServer();
  reservation.listen(0, "127.0.0.1");
  await once(reservation, "listening");
  const { port } = reservation.address();
  await new Promise((resolve) => reservation.close(resolve));
  return port;
}

async function runtime(t) {
  const root = await mkdtemp(join(tmpdir(), "ttyx-pipe-"));
  const port = await freePort();
  const child = spawn(
    process.execPath,
    [
      launcher,
      "--bind-addr",
      `127.0.0.1:${port}`,
      "--user-data-dir",
      join(root, "data"),
      "--extensions-dir",
      join(root, "extensions"),
      "--disable-telemetry",
      "--disable-update-check",
    ],
    { cwd: tmpdir(), stdio: ["ignore", "pipe", "pipe"] },
  );
  let output = "";
  child.stdout.on("data", (chunk) => {
    output += chunk.toString();
  });
  child.stderr.on("data", (chunk) => {
    output += chunk.toString();
  });
  const ended = once(child, "exit");
  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null)
      child.kill("SIGKILL");
    await ended;
    await rm(root, { recursive: true, force: true });
  });
  const deadline = Date.now() + 60000;
  for (;;) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/healthz`, {
        signal: AbortSignal.timeout(500),
      });
      await response.arrayBuffer();
      if (response.status === 200) break;
    } catch {
      // not listening yet
    }
    if (Date.now() > deadline)
      assert.fail(`the runtime never became healthy:\n${output}`);
    await delay(50);
  }
  return { port, output: () => output };
}

test("the pipe reaches the initialized state against the shipped runtime and one call round-trips", {
  timeout: 180000,
}, async (t) => {
  const server = await runtime(t);
  const session = await startPipeSession({
    runtime: { host: "127.0.0.1", port: server.port },
  });
  t.after(() => session.dispose());

  const transport = legTransport(session.leg);
  const wire = new Wire(transport, "browser");
  session.leg.onData((chunk) => transport.feed(chunk));
  session.leg.onClose(() => transport.closed());

  const scan = JSON.parse(decodeUtf8(await wire.next("control", 30000)));
  assert.equal(scan.type, PIPE_SCAN_MESSAGE);
  assert.equal(scan.authority, session.authority);
  assert.ok(Array.isArray(scan.extensions));
  assert.deepEqual(scan.extensions, session.extensions);

  const ready = await wire.next("regular", 60000);
  assert.deepEqual([...ready], [READY], "the runtime reported readiness");

  const initData = {
    autoStart: true,
    version: "1.151.0",
    quality: "stable",
    uiKind: 1,
    logLevel: 3,
    loggers: [],
    logsLocation: scan.environment.logsPath,
    consoleForward: { includeStack: false, logNative: false },
    remote: { authority: scan.authority, isRemote: true, connectionData: null },
    telemetryInfo: {
      devDeviceId: "ttyx",
      firstSessionDate: new Date().toISOString(),
      machineId: "ttyx-pipe",
      sessionId: "ttyx-pipe-session",
      sqmId: "ttyx-pipe",
    },
    environment: {
      appHost: "web",
      appLanguage: "en",
      appName: "ttyx",
      appRoot: scan.environment.appRoot,
      appUriScheme: "vscode",
      globalStorageHome: scan.environment.globalStorageHome,
      workspaceStorageHome: scan.environment.workspaceStorageHome,
      isExtensionTelemetryLoggingOnly: false,
      useHostProxy: false,
    },
    extensions: {
      activationEvents: {},
      allExtensions: scan.extensions,
      myExtensions: [],
    },
    workspace: {
      id: "pipe",
      name: "pipe",
      transient: false,
      configuration: null,
      isUntitled: false,
    },
  };
  wire.send(encodeUtf8(JSON.stringify(initData)));

  const initialized = await wire.next("regular", 60000);
  assert.deepEqual(
    [...initialized],
    [INITIALIZED],
    "the runtime acknowledged the initialization data",
  );

  const rpc = new Rpc(wire, { dispatch: () => undefined });
  await rpc.call(
    NID.ExtHostWorkspace,
    "$initializeWorkspace",
    [
      {
        id: "pipe",
        name: "pipe",
        transient: false,
        configuration: null,
        isUntitled: false,
        folders: [],
      },
      true,
    ],
    { timeoutMs: 60000 },
  );
});
