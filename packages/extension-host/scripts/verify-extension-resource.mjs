#!/usr/bin/env node
/**
 * Runs the shipped worker bundle against a ttyx server started with
 * `--browser-extension-host`, with one installed extension, and asserts that
 * the worker kind fetched the extension's own code through the authenticated
 * resource route and ran it.
 *
 * Usage:
 *   node scripts/verify-extension-resource.mjs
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
  new URL("../tests/browser/extension-resource-page.ts", import.meta.url),
);
const ROOT = fileURLToPath(new URL("../../..", import.meta.url));
const RUSTTY = process.env.TTYX_RUSTTY ?? join(ROOT, "target/debug/rustty");
const CHROME = process.env.TTYX_CHROME ?? "/usr/bin/google-chrome";
const NODE = process.execPath;

/** The installed extension the worker kind has to fetch and run. */
const EXTENSION_DIRECTORY = "ttyx.probe-1.0.0";

const CREDENTIAL = "user:pass";
const TOKEN = Buffer.from(CREDENTIAL).toString("base64");
const SETTLE_TIMEOUT_MS = 60_000;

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

const PROBE = `const vscode = require("vscode");
vscode.commands.registerCommand("ttyx.probe", () => undefined);
exports.activate = function activate() {};
`;

const MANIFEST = JSON.stringify({
  name: "probe",
  publisher: "ttyx",
  version: "1.0.0",
  engines: { vscode: "^1.100.0" },
  browser: "./dist/browser.js",
  activationEvents: ["onStartupFinished"],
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

const root = await mkdtemp(join(tmpdir(), "ttyx-ext-resource-"));
const staticDir = join(root, "static");
const extensionsDir = join(root, "extensions");
const packageDir = join(root, "package");
const port = await freePort();
let server;
let browser;
let failure = null;

try {
  await mkdir(join(staticDir), { recursive: true });
  await mkdir(join(extensionsDir, EXTENSION_DIRECTORY, "dist"), {
    recursive: true,
  });
  await mkdir(join(packageDir, "server"), { recursive: true });
  await mkdir(join(root, "data"), { recursive: true });
  await mkdir(join(root, "vsix"), { recursive: true });
  await writeFile(
    join(extensionsDir, EXTENSION_DIRECTORY, "package.json"),
    MANIFEST,
  );
  await writeFile(
    join(extensionsDir, EXTENSION_DIRECTORY, "dist/browser.js"),
    PROBE,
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
  // The page carries the session; the browser does not attach it to a worker's
  // own requests, which is what the credential-carrying fetch shim is for.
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
    () => typeof window.verifyExtensionResource === "function",
  );
  const result = await Promise.race([
    page.evaluate((options) => window.verifyExtensionResource(options), {
      extensionDirectory: EXTENSION_DIRECTORY,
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
  console.log(`frames from the bundle: ${result.frames.length}`);
  console.log(`session ended: ${result.ended}`);
  console.log(
    `performance marks: ${result.marks.map((mark) => mark.name).join(", ") || "none"}`,
  );
  for (const call of [...result.unsupported, ...result.drift]) {
    console.log(
      `unimplemented call: ${call.service}.${call.method} x${call.count}`,
    );
  }
  for (const problem of problems) console.log(`browser error: ${problem}`);
  for (const failure of result.failures)
    console.log(`worker error: ${failure}`);

  assert.equal(result.error, null, `the host reported: ${result.error}`);
  const registered = [...result.unsupported, ...result.drift].find(
    (call) =>
      call.service === "MainThreadCommands" &&
      call.method === "$registerCommand",
  );
  assert.ok(
    registered,
    "the worker fetched and ran the installed extension's code through the resource route",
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
console.log("the worker kind fetched its own extension code through the route");
