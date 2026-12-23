#!/usr/bin/env node
/**
 * Runs the real `vscode-file-path-header` extension in ttyx's node extension
 * host against a ttyx server started with `--browser-extension-host` and the
 * real VS Code launcher, and asserts that the header the extension adds to a
 * TypeScript file under the workspace's `src` directory lands in the document
 * the app's editor holds.
 *
 * The extension only works on documents it can read as real files, so this
 * also proves the node kind's host is initialized with the workspace by its
 * file URIs and that its workspace edit reaches the editor.
 *
 * Usage:
 *   node scripts/verify-file-path-header.mjs
 *
 * TTYX_FILE_PATH_HEADER overrides the extension's source directory, TTYX_RUSTTY
 * the server binary, TTYX_CHROME the browser, TTYX_VSCODE_SERVER the launcher
 * the runtime runs from.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { copyFile, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { build } from "esbuild";
import { chromium } from "playwright-core";

const PAGE = fileURLToPath(
  new URL("../../app/e2e/file-path-header-page.ts", import.meta.url),
);
const ROOT = fileURLToPath(new URL("../../..", import.meta.url));
const RUSTTY = process.env.TTYX_RUSTTY ?? join(ROOT, "target/debug/rustty");
const CHROME = process.env.TTYX_CHROME ?? "/usr/bin/google-chrome";
const LAUNCHER =
  process.env.TTYX_VSCODE_SERVER ??
  join(ROOT, "packages/vscode/server/server.mjs");
const SOURCE =
  process.env.TTYX_FILE_PATH_HEADER ??
  "/mnt/wsl-data/github/vscode-file-path-header";
const NODE = process.execPath;

const CREDENTIAL = "user:pass";
const TOKEN = Buffer.from(CREDENTIAL).toString("base64");
const READY_TIMEOUT_MS = 90_000;
const SETTLE_TIMEOUT_MS = 120_000;

/** The document the extension edits, as the app's editor registry names it. */
const PATH = "src/main.ts";
const LANGUAGE = "typescript";
const TEXT = "export const answer = 42;\n";
/** The header the extension inserts above the file's own first line. */
const EXPECTED = `// ${PATH}\n${TEXT}`;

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

/** Installs the extension's manifest and its built code into the scan. */
async function installExtension(extensionsDir) {
  const manifest = JSON.parse(
    await readFile(join(SOURCE, "package.json"), "utf8"),
  );
  const directory = join(
    extensionsDir,
    `${manifest.publisher}.${manifest.name}-${manifest.version}`,
  );
  await mkdir(join(directory, "dist"), { recursive: true });
  await copyFile(
    join(SOURCE, "package.json"),
    join(directory, "package.json"),
  );
  await copyFile(
    join(SOURCE, "package.nls.json"),
    join(directory, "package.nls.json"),
  );
  await build({
    entryPoints: [join(SOURCE, "src/extension.ts")],
    bundle: true,
    format: "cjs",
    platform: "node",
    target: "node20",
    external: ["vscode"],
    outfile: join(directory, "dist/extension.cjs"),
    logLevel: "silent",
  });
  return directory;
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
if (!existsSync(join(SOURCE, "package.json"))) {
  console.error(`no extension source at ${SOURCE}`);
  process.exit(1);
}

const root = await mkdtemp(join(tmpdir(), "ttyx-file-path-header-"));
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
  await mkdir(join(root, "workspace", "src"), { recursive: true });
  const workspace = await realpath(join(root, "workspace"));
  await writeFile(join(workspace, PATH), TEXT);

  await mkdir(extensionsDir, { recursive: true });
  const installed = await installExtension(extensionsDir);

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
    else if (message.text().includes("[extensionHost]"))
      console.log(`page: ${message.text()}`);
  });
  page.on("pageerror", (error) => problems.push(String(error)));

  await page.goto(`http://127.0.0.1:${port}/`);
  await page.waitForFunction(
    () => typeof window.verifyFilePathHeader === "function",
  );
  const result = await Promise.race([
    page.evaluate(
      (options) => window.verifyFilePathHeader(options),
      {
        timeoutMs: SETTLE_TIMEOUT_MS,
        path: PATH,
        languageId: LANGUAGE,
        text: TEXT,
        expected: EXPECTED,
      },
    ),
    new Promise((_resolve, reject) =>
      setTimeout(
        () => reject(new Error(`timed out after ${SETTLE_TIMEOUT_MS}ms`)),
        SETTLE_TIMEOUT_MS + 5_000,
      ),
    ),
  ]);

  console.log(`server: ${RUSTTY} on 127.0.0.1:${port}`);
  console.log(`extension: ${installed}`);
  console.log(`running: ${result.running.join(", ") || "none"}`);
  console.log(`output channels: ${result.channels.join(", ") || "none"}`);
  console.log(`worker partition: ${result.partition.worker.join(", ")}`);
  console.log(`node partition: ${result.partition.node.join(", ")}`);
  for (const entry of result.partition.unhosted)
    console.log(`unhosted: ${entry.id} — ${entry.reason}`);
  for (const entry of result.failures)
    console.log(`failure: ${entry.kind} — ${entry.reason}`);
  console.log(`the document reads: ${JSON.stringify(result.text)}`);
  for (const problem of problems) console.log(`page problem: ${problem}`);

  assert.equal(result.unavailable, null, "the scan was obtained");
  assert.deepEqual(result.failures, [], "no kind failed");
  assert.deepEqual([...result.running], ["node"], "the node kind attached");
  assert.ok(
    result.channels.includes("File Path Header"),
    "the extension activated",
  );
  assert.equal(
    result.text,
    EXPECTED,
    "the extension's header landed in the document the editor holds",
  );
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
console.log("the node-hosted extension updated the file's header");
