import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";

import {
  decodeUtf8,
  encodeUtf8,
  NAME_BY_NID,
  NID,
  Rpc,
  Wire,
} from "@ttyx/vscode-protocol";
import { startPipeSession } from "../pipe/session.js";

const launcher = fileURLToPath(new URL("../server.mjs", import.meta.url));

const READY = 2;
const INITIALIZED = 1;

const COMMAND = "ttyx.fixture.activated";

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

/** The smallest extension the node kind can host: a `main` entry point. */
async function installFixtureExtension(extensions) {
  const directory = join(extensions, "ttyx.fixture-1.0.0");
  await mkdir(directory, { recursive: true });
  await writeFile(
    join(directory, "package.json"),
    `${JSON.stringify(
      {
        name: "fixture",
        publisher: "ttyx",
        version: "1.0.0",
        engines: { vscode: "^1.93.0" },
        main: "./extension.js",
        activationEvents: ["*"],
        contributes: { commands: [{ command: COMMAND, title: "Fixture" }] },
      },
      null,
      2,
    )}\n`,
  );
  await writeFile(
    join(directory, "extension.js"),
    [
      'const vscode = require("vscode");',
      "",
      "function activate() {",
      `  vscode.commands.registerCommand(${JSON.stringify(COMMAND)}, () => "activated");`,
      "}",
      "",
      "module.exports = { activate };",
      "",
    ].join("\n"),
  );
}

async function runtime(t) {
  const root = await mkdtemp(join(tmpdir(), "ttyx-node-extension-"));
  const extensions = join(root, "extensions");
  await mkdir(extensions, { recursive: true });
  await installFixtureExtension(extensions);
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
      extensions,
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

function extensionId(extension) {
  const identifier = extension?.identifier;
  if (typeof identifier === "string") return identifier;
  return identifier?.value;
}

test("the node kind hosts an extension that declares a main entry point", {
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
  const hosted = scan.extensions.find(
    (extension) => extensionId(extension) === "ttyx.fixture",
  );
  assert.ok(hosted, `the scan found no fixture extension:\n${server.output()}`);
  assert.equal(hosted.main, "./extension.js");

  const ready = await wire.next("regular", 60000);
  assert.deepEqual([...ready], [READY], "the runtime reported readiness");

  const activationEvents = {};
  const myExtensions = [];
  for (const extension of scan.extensions) {
    const id = extensionId(extension);
    if (!id) continue;
    activationEvents[id.toLowerCase()] = extension.activationEvents ?? [];
    myExtensions.push(id);
  }
  wire.send(
    encodeUtf8(
      JSON.stringify({
        autoStart: true,
        version: "1.151.0",
        quality: "stable",
        uiKind: 1,
        logLevel: 3,
        loggers: [],
        logsLocation: scan.environment.logsPath,
        consoleForward: { includeStack: false, logNative: false },
        remote: {
          authority: scan.authority,
          isRemote: true,
          connectionData: null,
        },
        telemetryInfo: {
          devDeviceId: "ttyx",
          firstSessionDate: new Date().toISOString(),
          machineId: "ttyx-node-extension",
          sessionId: "ttyx-node-extension-session",
          sqmId: "ttyx",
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
          activationEvents,
          allExtensions: scan.extensions,
          myExtensions,
        },
        workspace: {
          id: "node",
          name: "node",
          transient: false,
          configuration: null,
          isUntitled: false,
        },
      }),
    ),
  );

  const initialized = await wire.next("regular", 60000);
  assert.deepEqual(
    [...initialized],
    [INITIALIZED],
    "the runtime acknowledged the initialization data",
  );

  const calls = [];
  const rpc = new Rpc(wire, {
    dispatch: (nid, method, args) => {
      const name = NAME_BY_NID[nid] ?? `nid${nid}`;
      calls.push({ name, method, args });
      if (name === "MainThreadWindow" && method === "$getInitialState")
        return { isFocused: true, isActive: true };
      return undefined;
    },
  });
  // The runtime opens its activation barriers only once the host has handed it
  // the configuration model and the workspace.
  const emptyModel = { contents: {}, keys: [], overrides: [] };
  await rpc.call(
    NID.ExtHostConfiguration,
    "$initializeConfiguration",
    [
      {
        defaults: emptyModel,
        policy: emptyModel,
        application: emptyModel,
        userLocal: emptyModel,
        userRemote: emptyModel,
        workspace: emptyModel,
        folders: [],
        configurationScopes: [],
      },
    ],
    { timeoutMs: 60000 },
  );
  await rpc.call(
    NID.ExtHostWorkspace,
    "$initializeWorkspace",
    [
      {
        id: "node",
        name: "node",
        transient: false,
        configuration: null,
        isUntitled: false,
        folders: [],
      },
      true,
    ],
    { timeoutMs: 60000 },
  );

  const deadline = Date.now() + 60000;
  for (;;) {
    const activation = calls.find(
      (call) =>
        call.name === "MainThreadCommands" &&
        call.method === "$registerCommand" &&
        Array.isArray(call.args) &&
        call.args[0] === COMMAND,
    );
    if (activation) break;
    if (Date.now() > deadline)
      assert.fail(
        `the fixture extension never registered its command:\n${calls
          .map((call) => `${call.name}.${call.method}`)
          .join("\n")}\n${server.output()}`,
      );
    await delay(50);
  }
});
