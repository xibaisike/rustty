#!/usr/bin/env node
/**
 * Runs the shipped worker bundle against a ttyx server started with
 * `--browser-extension-host`, with two installed extensions, and asserts that
 * the one declaring `onStartupFinished` activates without the host asking for
 * it, and that the one declaring `onCommand` is activated before the host runs
 * the command it contributes.
 *
 * Usage:
 *   node scripts/verify-activation.mjs
 *
 * TTYX_RUSTTY overrides the server binary, TTYX_CHROME the browser.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { build } from "esbuild";
import { chromium } from "playwright-core";

const PAGE = fileURLToPath(
  new URL("../tests/browser/activation-page.ts", import.meta.url),
);
const ROOT = fileURLToPath(new URL("../../..", import.meta.url));
const RUSTTY = process.env.TTYX_RUSTTY ?? join(ROOT, "target/debug/rustty");
const CHROME = process.env.TTYX_CHROME ?? "/usr/bin/google-chrome";
const NODE = process.execPath;

/** The installed extension that declares `onStartupFinished`. */
const STARTUP_DIRECTORY = "ttyx.startup-1.0.0";
/** The installed extension that declares `onCommand` for a command. */
const COMMAND_DIRECTORY = "ttyx.command-1.0.0";

const STARTUP_COMMAND = "ttyx.startup.activated";
const CONTRIBUTED_COMMAND = "ttyx.command.run";
const ARGUMENT = "from the host";

const CREDENTIAL = "user:pass";
const TOKEN = Buffer.from(CREDENTIAL).toString("base64");
const SETTLE_TIMEOUT_MS = 120_000;

/** A launcher that answers readiness and exits for the CLI calls. */
const FAKE_LAUNCHER = `import http from "node:http";
const args = process.argv.slice(2);
const at = args.indexOf("--bind-addr");
if (at < 0) process.exit(0);
const [host, port] = args[at + 1].split(":");
http
  .createServer((request, response) => {
    response.writeHead(request.url === "/healthz" ? 204 : 404).end();
  })
  .listen(Number(port), host);
`;

const source = (command, body) => `const vscode = require("vscode");
exports.activate = function activate() {
  vscode.commands.registerCommand(${JSON.stringify(command)}, ${body});
};
`;

const manifest = (name, activationEvents) =>
  JSON.stringify({
    name,
    publisher: "ttyx",
    version: "1.0.0",
    engines: { vscode: "^1.100.0" },
    browser: "./dist/browser.js",
    activationEvents,
  });

async function freePort() {
  const server = createServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  await new Promise((resolve) => server.close(resolve));
  return port;
}

async function waitForServer(port) {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(
        `http://127.0.0.1:${port}/api/vscode/status`,
        {
          headers: { authorization: `Basic ${TOKEN}` },
        },
      );
      if (response.ok) return;
    } catch {
      // not listening yet
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error("the ttyx server never became reachable");
}

if (!existsSync(RUSTTY)) {
  console.error(`no ttyx server at ${RUSTTY}`);
  process.exit(1);
}

const root = await mkdtemp(join(tmpdir(), "ttyx-activation-"));
const staticDir = join(root, "static");
const extensionsDir = join(root, "extensions");
const packageDir = join(root, "package");
const port = await freePort();
let server;
let browser;
let failure = null;

try {
  await mkdir(staticDir, { recursive: true });
  await mkdir(join(extensionsDir, STARTUP_DIRECTORY, "dist"), {
    recursive: true,
  });
  await mkdir(join(extensionsDir, COMMAND_DIRECTORY, "dist"), {
    recursive: true,
  });
  await mkdir(join(packageDir, "server"), { recursive: true });
  await mkdir(join(root, "data"), { recursive: true });
  await mkdir(join(root, "vsix"), { recursive: true });
  await writeFile(
    join(extensionsDir, STARTUP_DIRECTORY, "package.json"),
    manifest("startup", ["onStartupFinished"]),
  );
  await writeFile(
    join(extensionsDir, STARTUP_DIRECTORY, "dist/browser.js"),
    source(STARTUP_COMMAND, '() => "startup"'),
  );
  await writeFile(
    join(extensionsDir, COMMAND_DIRECTORY, "package.json"),
    manifest("command", [`onCommand:${CONTRIBUTED_COMMAND}`]),
  );
  await writeFile(
    join(extensionsDir, COMMAND_DIRECTORY, "dist/browser.js"),
    source(CONTRIBUTED_COMMAND, '(argument) => "ran " + argument'),
  );
  await writeFile(join(packageDir, "server/server.mjs"), FAKE_LAUNCHER);
  await symlink(
    join(ROOT, "packages/vscode/node_modules"),
    join(packageDir, "node_modules"),
  );

  const host = await build({
    entryPoints: [PAGE],
    bundle: true,
    format: "esm",
    platform: "browser",
    target: "es2022",
    write: false,
    logLevel: "silent",
  });
  await writeFile(join(staticDir, "host.js"), host.outputFiles[0].text);
  await writeFile(
    join(staticDir, "index.html"),
    '<!doctype html><meta charset="utf-8"><script type="module" src="/host.js"></script>',
  );

  server = spawn(
    RUSTTY,
    [
      "--interface",
      "127.0.0.1",
      "--port",
      String(port),
      "--static-dir",
      staticDir,
      "--index",
      join(staticDir, "index.html"),
      "--credential",
      CREDENTIAL,
      "--vscode-extensions-dir",
      extensionsDir,
      "--vscode-user-data-dir",
      join(root, "data"),
      "--vscode-vsix-dir",
      join(root, "vsix"),
      "--vscode-server",
      join(packageDir, "server/server.mjs"),
      "--vscode-node",
      NODE,
      "--browser-extension-host",
    ],
    { stdio: ["ignore", "inherit", "inherit"] },
  );
  await waitForServer(port);

  browser = await chromium.launch({
    executablePath: CHROME,
    args: ["--no-sandbox"],
  });
  const context = await browser.newContext();
  const page = await context.newPage();
  const problems = [];
  context.on("response", (response) => {
    if (response.status() >= 400) {
      console.log(`response ${response.status()} ${response.url()}`);
    }
  });
  context.on("requestfailed", (request) => {
    console.log(
      `request failed ${request.url()} ${request.failure()?.errorText}`,
    );
  });
  page.on("console", (message) => {
    if (message.type() === "error") problems.push(message.text());
  });
  page.on("pageerror", (error) => problems.push(String(error)));

  await page.goto(`http://127.0.0.1:${port}/`);
  await page.waitForFunction(
    () => typeof window.verifyActivation === "function",
  );
  const result = await Promise.race([
    page.evaluate((options) => window.verifyActivation(options), {
      startupDirectory: STARTUP_DIRECTORY,
      commandDirectory: COMMAND_DIRECTORY,
      startupCommand: STARTUP_COMMAND,
      contributedCommand: CONTRIBUTED_COMMAND,
      basePath: "",
      token: TOKEN,
    }),
    new Promise((_resolve, reject) =>
      setTimeout(
        () => reject(new Error(`timed out after ${SETTLE_TIMEOUT_MS}ms`)),
        SETTLE_TIMEOUT_MS,
      ),
    ),
  ]);

  console.log(`server: ${RUSTTY} on 127.0.0.1:${port}`);
  console.log(`session ended: ${result.ended}`);
  console.log(
    `performance marks: ${result.marks.map((mark) => mark.name).join(", ") || "none"}`,
  );
  for (const call of result.hostCalls) {
    console.log(
      `host call: ${call.nid}.${call.method} ${JSON.stringify(call.args)}`,
    );
  }
  for (const rewrite of result.rewrites) {
    console.log(
      `rewrite: ${JSON.stringify(rewrite.uri)} -> ${JSON.stringify(rewrite.url)}`,
    );
  }
  for (const call of result.inbound) {
    if (call.method !== "$onExtensionActivationError") continue;
    console.log(`activation error: ${JSON.stringify(call.args)}`);
  }
  for (const call of [...result.unsupported, ...result.drift]) {
    console.log(
      `unimplemented call: ${call.service}.${call.method} x${call.count}`,
    );
  }
  for (const problem of problems) console.log(`browser error: ${problem}`);
  for (const failure of result.failures)
    console.log(`worker error: ${failure}`);

  assert.equal(result.error, null, `the host reported: ${result.error}`);
  assert.ok(
    result.registered.includes(STARTUP_COMMAND),
    "the extension declaring onStartupFinished activated and registered its command",
  );
  assert.ok(
    !result.registered.includes(CONTRIBUTED_COMMAND),
    "the extension declaring onCommand had not activated before the host ran its command",
  );
  assert.deepEqual(
    result.callsBeforeExecution.map((call) => call.method),
    ["$initializeConfiguration", "$initializeWorkspace"],
    "the host sent no activation call before the startup extension activated",
  );
  assert.equal(
    result.executionError,
    null,
    `the host's own execution failed: ${result.executionError}`,
  );
  assert.equal(
    result.executed,
    `ran ${ARGUMENT}`,
    "the contributed command ran in the extension host and its result reached the host",
  );
  const activation = result.hostCalls.findIndex(
    (call) => call.method === "$activateByEvent",
  );
  const execution = result.hostCalls.findIndex(
    (call) => call.method === "$executeContributedCommand",
  );
  assert.ok(activation >= 0, "the host asked the extension host to activate");
  assert.deepEqual(result.hostCalls[activation].args, [
    `onCommand:${CONTRIBUTED_COMMAND}`,
  ]);
  assert.ok(
    execution > activation,
    "the command ran only after the activation call was answered",
  );
} catch (error) {
  failure = error;
} finally {
  await browser?.close();
  server?.kill("SIGTERM");
  await new Promise((resolve) => setTimeout(resolve, 500));
  server?.kill("SIGKILL");
  await rm(root, { recursive: true, force: true });
}

if (failure) {
  console.error(failure);
  process.exit(1);
}
console.log(
  "the startup extension activated on its own and the onCommand extension activated before its command ran",
);
