#!/usr/bin/env node
/**
 * Runs the real `name-path-copier` extension in ttyx's node extension host
 * against a ttyx server started with `--browser-extension-host` and the real
 * VS Code launcher, and asserts that the kit's `EditorHeader` — mounted by the
 * kit's own `CodeEditor` — shows the icon actions the extension contributes to
 * `editor/title`, and that selecting one runs the extension's command.
 *
 * Usage:
 *   node scripts/verify-editor-path-copier.mjs
 *
 * TTYX_EDITOR_PATH_COPIER overrides the extension's source directory,
 * TTYX_RUSTTY the server binary, TTYX_CHROME the browser, TTYX_VSCODE_SERVER
 * the launcher the runtime runs from.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import {
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  writeFile,
} from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { build } from "esbuild";
import { chromium } from "playwright-core";

const APP = fileURLToPath(new URL("../../app/", import.meta.url));
const PAGE = join(APP, "e2e/editor-path-copier-page.tsx");
const ROOT = fileURLToPath(new URL("../../..", import.meta.url));
const RUSTTY = process.env.TTYX_RUSTTY ?? join(ROOT, "target/debug/rustty");
const CHROME = process.env.TTYX_CHROME ?? "/usr/bin/google-chrome";
const LAUNCHER =
  process.env.TTYX_VSCODE_SERVER ??
  join(ROOT, "packages/vscode/server/server.mjs");
const SOURCE =
  process.env.TTYX_EDITOR_PATH_COPIER ??
  "/mnt/wsl-data/github/editor-path-copier";
const NODE = process.execPath;

const CREDENTIAL = "user:pass";
const TOKEN = Buffer.from(CREDENTIAL).toString("base64");
const READY_TIMEOUT_MS = 90_000;
const SETTLE_TIMEOUT_MS = 120_000;

/** The document the header names, as the app's editor registry names it. */
const PATH = "src/main.ts";
const LANGUAGE = "typescript";
const TEXT = "export const answer = 42;\n";

/** The actions the extension's own defaults place, in the order it declares. */
const EXPECTED_ACTIONS = [
  { label: "Copy Absolute Path", icon: "#kit-file-list-3" },
  { label: "Copy Relative Path", icon: "#kit-file-list-3" },
  { label: "Copy File Name", icon: "#kit-file-2" },
];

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
  await mkdir(join(directory, "out"), { recursive: true });
  await copyFile(
    join(SOURCE, "package.json"),
    join(directory, "package.json"),
  );
  await build({
    entryPoints: [join(SOURCE, "src/extension.ts")],
    bundle: true,
    format: "cjs",
    platform: "node",
    target: "node20",
    external: ["vscode"],
    outfile: join(directory, "out/extension.js"),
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

const root = await mkdtemp(join(tmpdir(), "ttyx-editor-path-copier-"));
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
    // The kit carries its own react copy; every importer reads the app's, so
    // the kit's components and the app's hooks share one runtime.
    alias: {
      react: join(APP, "node_modules/react"),
      "react-dom": join(APP, "node_modules/react-dom"),
    },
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
    () => typeof window.verifyEditorPathCopier === "function",
  );
  const result = await Promise.race([
    page.evaluate(
      (options) => window.verifyEditorPathCopier(options),
      { timeoutMs: SETTLE_TIMEOUT_MS, path: PATH, languageId: LANGUAGE, text: TEXT },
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
  for (const entry of result.failures)
    console.log(`failure: ${entry.kind} — ${entry.reason}`);
  for (const action of result.actions)
    console.log(`header action: ${action.label} ${action.icon ?? "(no icon)"}`);

  assert.equal(result.unavailable, null, "the scan was obtained");
  assert.deepEqual(result.failures, [], "no kind failed");
  assert.deepEqual([...result.running], ["node"], "the node kind attached");
  // The header renders its own built-in verbs first; the contributed icons
  // follow them, in the order the extension declares.
  assert.deepEqual(
    result.actions.slice(-EXPECTED_ACTIONS.length).map((action) => ({
      label: action.label,
      icon: action.icon,
    })),
    EXPECTED_ACTIONS,
    "the header shows the extension's icon actions",
  );

  // The icon is the extension's own control: selecting it runs the command the
  // extension registered, which copies the path and says so.
  await page.click(
    `[data-slot="editor-header-action"][aria-label="Copy Absolute Path"]`,
  );
  const copied = `Copied absolute path: ${join(workspace, PATH)}`;
  const deadline = Date.now() + SETTLE_TIMEOUT_MS;
  let messages = [];
  while (Date.now() < deadline) {
    messages = await page.evaluate(() => window.editorPathCopierMessages());
    if (messages.length > 0) break;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  for (const message of messages) console.log(`extension message: ${message}`);
  assert.ok(
    messages.includes(copied),
    `the extension's command ran and reported ${JSON.stringify(copied)}`,
  );
  for (const problem of problems) console.log(`page problem: ${problem}`);
} catch (cause) {
  failure = cause;
} finally {
  if (browser) {
    const pages = browser.contexts().flatMap((entry) => entry.pages());
    for (const entry of pages) {
      await entry
        .evaluate(() => window.endEditorPathCopier?.())
        .catch(() => {});
    }
    await browser.close().catch(() => {});
  }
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
console.log("the editor header shows the extension's icon actions");
