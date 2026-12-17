#!/usr/bin/env node
/**
 * Runs the app's extension-host bootstrap against a ttyx server started with
 * `--browser-extension-host` and the real VS Code launcher, with one installed
 * extension per kind, and asserts both hosts acknowledged their initialization
 * data: the browser kind activates and creates an output channel through the
 * app's output port, the node kind activates and writes a file into the
 * workspace folder the hosts were initialized with.
 *
 * Usage:
 *   node scripts/verify-app-hosts.mjs
 *
 * TTYX_RUSTTY overrides the server binary, TTYX_CHROME the browser,
 * TTYX_VSCODE_SERVER the launcher the runtime runs from.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { build } from "esbuild";
import { chromium } from "playwright-core";

const PAGE = fileURLToPath(
  new URL("../../app/e2e/extension-hosts-page.ts", import.meta.url),
);
const ROOT = fileURLToPath(new URL("../../..", import.meta.url));
const RUSTTY = process.env.TTYX_RUSTTY ?? join(ROOT, "target/debug/rustty");
const CHROME = process.env.TTYX_CHROME ?? "/usr/bin/google-chrome";
const LAUNCHER =
  process.env.TTYX_VSCODE_SERVER ??
  join(ROOT, "packages/vscode/server/server.mjs");
const NODE = process.execPath;

const BROWSER_DIRECTORY = "ttyx.browser-1.0.0";
const NODE_DIRECTORY = "ttyx.node-1.0.0";
const BROWSER_ID = "ttyx.browser";
const NODE_ID = "ttyx.node";
const CHANNEL = "ttyx-verify";
const MARKER = "node-activated.txt";

const CREDENTIAL = "user:pass";
const TOKEN = Buffer.from(CREDENTIAL).toString("base64");
const READY_TIMEOUT_MS = 90_000;
const SETTLE_TIMEOUT_MS = 120_000;

const manifest = (name, kind, entry) =>
  JSON.stringify({
    name,
    publisher: "ttyx",
    version: "1.0.0",
    engines: { vscode: "^1.100.0" },
    extensionKind: [kind],
    ...(entry === "browser"
      ? { browser: "./dist/browser.js" }
      : { main: "./out/extension.js" }),
    activationEvents: ["onStartupFinished"],
  });

const BROWSER_SOURCE = `const vscode = require("vscode");
exports.activate = function activate() {
  const channel = vscode.window.createOutputChannel(${JSON.stringify(CHANNEL)});
  channel.appendLine("the browser kind activated");
};
`;

const NODE_SOURCE = `const vscode = require("vscode");
const fs = require("node:fs");
const path = require("node:path");
exports.activate = function activate() {
  const folder = vscode.workspace.workspaceFolders[0];
  fs.writeFileSync(
    path.join(folder.uri.fsPath, ${JSON.stringify(MARKER)}),
    "the node kind activated\\n",
  );
};
`;

async function freePort() {
  const server = createServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  await new Promise((resolve) => server.close(resolve));
  return port;
}

async function status(port) {
  const response = await fetch(`http://127.0.0.1:${port}/api/vscode/status`, {
    headers: { authorization: `Basic ${TOKEN}` },
  });
  if (!response.ok)
    throw new Error(`the status route answered ${response.status}`);
  return response.json();
}

async function waitForRuntime(port) {
  const deadline = Date.now() + READY_TIMEOUT_MS;
  let last = null;
  while (Date.now() < deadline) {
    try {
      last = await status(port);
      if (last.state === "running") return last;
      if (last.state === "failed")
        throw new Error(`the VS Code runtime failed: ${last.lastError}`);
    } catch (cause) {
      if (
        cause instanceof Error &&
        cause.message.startsWith("the VS Code runtime")
      )
        throw cause;
      // not listening yet
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error(
    `the VS Code runtime never became ready: ${JSON.stringify(last)}`,
  );
}

if (!existsSync(RUSTTY)) {
  console.error(`no ttyx server at ${RUSTTY}; run cargo build --bin rustty`);
  process.exit(1);
}
if (!existsSync(LAUNCHER)) {
  console.error(
    `no VS Code launcher at ${LAUNCHER}; build packages/vscode first`,
  );
  process.exit(1);
}

const root = await mkdtemp(join(tmpdir(), "ttyx-app-hosts-"));
const staticDir = join(root, "static");
const extensionsDir = join(root, "extensions");
const port = await freePort();
let server;
let browser;
let failure = null;

try {
  await mkdir(staticDir, { recursive: true });
  await mkdir(join(root, "data"), { recursive: true });
  await mkdir(join(root, "vsix"), { recursive: true });
  await mkdir(join(root, "workspace"), { recursive: true });
  const workspace = await realpath(join(root, "workspace"));

  await mkdir(join(extensionsDir, BROWSER_DIRECTORY, "dist"), {
    recursive: true,
  });
  await writeFile(
    join(extensionsDir, BROWSER_DIRECTORY, "package.json"),
    manifest("browser", "ui", "browser"),
  );
  await writeFile(
    join(extensionsDir, BROWSER_DIRECTORY, "dist/browser.js"),
    BROWSER_SOURCE,
  );
  await mkdir(join(extensionsDir, NODE_DIRECTORY, "out"), { recursive: true });
  await writeFile(
    join(extensionsDir, NODE_DIRECTORY, "package.json"),
    manifest("node", "workspace", "main"),
  );
  await writeFile(
    join(extensionsDir, NODE_DIRECTORY, "out/extension.js"),
    NODE_SOURCE,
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
    '<!doctype html><meta charset="utf-8"><body><script type="module" src="/host.js"></script></body>',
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
      "--file-root",
      workspace,
      "--vscode-extensions-dir",
      extensionsDir,
      "--vscode-user-data-dir",
      join(root, "data"),
      "--vscode-vsix-dir",
      join(root, "vsix"),
      "--vscode-server",
      LAUNCHER,
      "--vscode-node",
      NODE,
      "--browser-extension-host",
    ],
    { stdio: ["ignore", "inherit", "inherit"] },
  );
  const state = await waitForRuntime(port);
  assert.equal(state.browserExtensionHost, true, "the host opt-in is on");
  assert.notEqual(state.pipeAddress, null, "the node-kind pipe is listening");

  browser = await chromium.launch({
    executablePath: CHROME,
    args: ["--no-sandbox"],
  });
  // The node kind upgrades a WebSocket the browser opens itself, which carries
  // the session only when the browser holds the credential.
  const context = await browser.newContext({
    httpCredentials: { username: "user", password: "pass" },
  });
  await context.setExtraHTTPHeaders({ authorization: `Basic ${TOKEN}` });
  const page = await context.newPage();
  const problems = [];
  context.on("response", (response) => {
    if (response.status() >= 400)
      console.log(`response ${response.status()} ${response.url()}`);
  });
  page.on("requestfailed", (request) =>
    console.log(
      `request failed ${request.url()} ${request.failure()?.errorText}`,
    ),
  );
  page.on("console", (message) => {
    if (message.type() === "error") problems.push(message.text());
  });
  page.on("pageerror", (error) => problems.push(String(error)));

  await page.goto(`http://127.0.0.1:${port}/`);
  await page.waitForFunction(() => typeof window.verifyAppHosts === "function");
  const result = await Promise.race([
    page.evaluate(
      (options) => window.verifyAppHosts(options),
      { timeoutMs: SETTLE_TIMEOUT_MS, channel: CHANNEL },
    ),
    new Promise((_resolve, reject) =>
      setTimeout(
        () => reject(new Error(`timed out after ${SETTLE_TIMEOUT_MS}ms`)),
        SETTLE_TIMEOUT_MS + 5_000,
      ),
    ),
  ]);

  console.log(`server: ${RUSTTY} on 127.0.0.1:${port}`);
  console.log(`running: ${result.running.join(", ") || "none"}`);
  console.log(`worker partition: ${result.worker.join(", ")}`);
  console.log(`node partition: ${result.node.join(", ")}`);
  console.log(`output channels: ${result.channels.join(", ") || "none"}`);
  for (const entry of result.failures)
    console.log(`failure: ${entry.kind} — ${entry.reason}`);
  for (const problem of problems) console.log(`page problem: ${problem}`);

  assert.deepEqual(
    [...result.running].sort(),
    ["node", "worker"],
    "both kinds attached",
  );
  assert.deepEqual(result.failures, [], "no kind failed");
  assert.equal(result.unavailable, null, "the scan was obtained");
  assert.ok(result.worker.includes(BROWSER_ID), "the browser kind's extension");
  assert.ok(result.node.includes(NODE_ID), "the node kind's extension");
  assert.ok(
    result.channels.includes(CHANNEL),
    "the browser kind activated and created its output channel",
  );
  const marker = await readFile(join(workspace, MARKER), "utf8");
  assert.equal(
    marker,
    "the node kind activated\n",
    "the node kind activated in the workspace folder the hosts were given",
  );
  // Resource statuses the app handles (a logs directory both kinds create, a
  // favicon the bare page does not serve) are logged above, not asserted.
  console.log("both kinds acknowledged their initialization data");
} catch (cause) {
  failure = cause;
} finally {
  if (browser) await browser.close().catch(() => {});
  if (server) {
    server.kill("SIGTERM");
    await new Promise((resolve) => server.once("exit", resolve));
  }
  await rm(root, { recursive: true, force: true });
}

if (failure) {
  console.error(failure);
  process.exit(1);
}