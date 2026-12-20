import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { cp, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";

import { connectSession } from "./relay-support.mjs";

const launcher = fileURLToPath(new URL("../server.mjs", import.meta.url));
const facade = fileURLToPath(
  new URL("../../../../out-artifacts/vscode/extensions/ttyx-language-facade", import.meta.url),
);
const REGISTER = "ttyx/outputChannel/register";
const APPEND = "ttyx/outputChannel/append";

const env = { ...process.env };
for (const name of Object.keys(env)) {
  if (name === "NODE_PATH" || name.startsWith("VSCODE_")) delete env[name];
}

async function freePort() {
  const reservation = createServer();
  reservation.listen(0, "127.0.0.1");
  await once(reservation, "listening");
  const port = reservation.address().port;
  await new Promise((resolve) => reservation.close(resolve));
  return port;
}

/** A real launcher whose extension host runs the facade and a fixture that
 * opens a regular and a log-kind channel. */
async function runtime(t) {
  const root = await mkdtemp(join(tmpdir(), "ttyx-vscode-output-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const extensionsDir = join(root, "extensions");
  await cp(
    facade,
    join(extensionsDir, "ttyx.language-facade-1.151.0"),
    { recursive: true },
  );
  const fixture = join(extensionsDir, "ttyx-test.spike-output-0.0.1");
  await mkdir(fixture, { recursive: true });
  await writeFile(
    join(fixture, "package.json"),
    JSON.stringify({
      name: "spike-output",
      publisher: "ttyx-test",
      version: "0.0.1",
      displayName: "Output spike",
      engines: { vscode: "^1.151.0" },
      main: "./main.js",
      activationEvents: ["onStartupFinished"],
    }),
  );
  await writeFile(
    join(fixture, "main.js"),
    `const vscode = require("vscode");
exports.activate = () => {
  const log = vscode.window.createOutputChannel("Spike Log", { log: true });
  log.appendLine("spike log line");
  const out = vscode.window.createOutputChannel("Spike Out");
  out.appendLine("spike out line");
};`,
  );

  const httpPort = await freePort();
  const relayPort = await freePort();
  const child = spawn(
    process.execPath,
    [
      launcher,
      "--bind-addr",
      `127.0.0.1:${httpPort}`,
      "--lsp-bind-addr",
      `127.0.0.1:${relayPort}`,
      "--user-data-dir",
      join(root, "data"),
      "--extensions-dir",
      extensionsDir,
    ],
    { cwd: tmpdir(), env, detached: true, stdio: ["ignore", "pipe", "pipe"] },
  );
  let output = "";
  child.stdout.on("data", (data) => (output += data.toString()));
  child.stderr.on("data", (data) => (output += data.toString()));
  const ended = once(child, "exit");
  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null)
      child.kill("SIGKILL");
    await ended;
    try {
      process.kill(-child.pid, "SIGKILL");
    } catch (error) {
      if (error.code !== "ESRCH") throw error;
    }
  });
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`http://127.0.0.1:${httpPort}/healthz`, {
        signal: AbortSignal.timeout(500),
      });
      await response.arrayBuffer();
      if (response.status === 200) break;
    } catch {}
    if (child.exitCode !== null) break;
    await delay(50);
  }
  return {
    root,
    output: () => output,
    address: `127.0.0.1:${relayPort}`,
  };
}

test("a real extension host reports its log and every channel kind over the call protocol", {
  timeout: 120000,
}, async (t) => {
  const app = await runtime(t);
  const session = connectSession(app.address, app.root);
  t.after(() => session.client.close());
  await session.session;

  const channels = new Map();
  const appends = new Map();
  let consumed = 0;
  const collect = () => {
    for (; consumed < session.client.messages.length; consumed++) {
      const message = session.client.messages[consumed];
      const params = message.params ?? {};
      if (message.method === REGISTER) channels.set(params.id, params);
      if (message.method === APPEND)
        appends.set(params.id, (appends.get(params.id) ?? "") + params.text);
    }
  };
  const contentOf = (name) => {
    const id = [...channels.values()].find((channel) => channel.name === name)?.id;
    return id === undefined ? "" : (appends.get(id) ?? "");
  };
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline) {
    collect();
    const names = [...channels.values()].map((channel) => channel.name);
    if (
      contentOf("Spike Out").includes("spike out line") &&
      contentOf("Spike Log").includes("spike log line") &&
      names.some((name) => /Extension Host/.test(name))
    )
      break;
    await delay(100);
  }
  collect();
  const summary = [...channels.values()].map(
    (channel) => `${channel.name}${channel.log ? " [log]" : ""}: ${JSON.stringify((appends.get(channel.id) ?? "").slice(0, 80))}`,
  );
  t.diagnostic(`channels:\n${summary.join("\n")}`);
  const names = [...channels.values()].map((channel) => channel.name);
  assert.ok(names.includes("Spike Out"), `regular channel missing\n${app.output()}`);
  assert.ok(names.includes("Spike Log"), `log-kind channel missing\n${app.output()}`);
  const hostLog = [...channels.values()].find((channel) => /Extension Host/.test(channel.name));
  assert.ok(hostLog?.log === true, `extension host log channel missing\n${app.output()}`);
  assert.match(contentOf("Spike Out"), /spike out line/);
  assert.match(contentOf("Spike Log"), /spike log line/);
  assert.equal(hostLog.id, "remoteexthost");
});
