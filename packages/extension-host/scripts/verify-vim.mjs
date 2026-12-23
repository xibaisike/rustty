#!/usr/bin/env node
/**
 * Runs an installed extension against a ttyx server started with
 * `--browser-extension-host`, in the worker kind and in the node kind, with
 * every service the host implements wired to a port held in memory, and
 * asserts that the extension activates on its own and drives the editor. Every
 * unimplemented call the run produced is printed, which is the record the
 * unsupported-policy spike reviews.
 *
 * Usage:
 *   TTYX_VIM_DIR=<extracted extension directory> node scripts/verify-vim.mjs [worker|node]
 *
 * TTYX_RUSTTY overrides the server binary, TTYX_CHROME the browser,
 * TTYX_VSCODE_SERVER the runtime launcher the node kind needs.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { build } from "esbuild";
import { chromium } from "playwright-core";

const PAGE = fileURLToPath(
  new URL("../tests/browser/vim-page.ts", import.meta.url),
);
const ROOT = fileURLToPath(new URL("../../..", import.meta.url));
const RUSTTY = process.env.TTYX_RUSTTY ?? join(ROOT, "target/debug/rustty");
const CHROME = process.env.TTYX_CHROME ?? "/usr/bin/google-chrome";
const LAUNCHER =
  process.env.TTYX_VSCODE_SERVER ??
  join(ROOT, "out-artifacts/vscode/server.mjs");
const VIM = process.env.TTYX_VIM_DIR;
const NODE = process.execPath;

const KINDS = process.argv[2] ? [process.argv[2]] : ["worker", "node"];

/** The directory the extension is installed under, as the scan names it. */
const EXTENSION_DIRECTORY = "vscodevim.vim-1.33.1";
/** The identifier the extension host reports its activations under. */
const EXTENSION_ID = "vscodevim.vim";

const DOCUMENT_PATH = "notes.txt";
const DOCUMENT_TEXT = "one\ntwo";
const KEYSTROKES = ["i", "h", "e", "l", "l", "o"];

const CREDENTIAL = "user:pass";
const TOKEN = Buffer.from(CREDENTIAL).toString("base64");
const SETTLE_TIMEOUT_MS = 180_000;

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
        { headers: { authorization: `Basic ${TOKEN}` } },
      );
      if (response.ok) return;
    } catch {
      // not listening yet
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error("the ttyx server never became reachable");
}

if (!VIM || !existsSync(join(VIM, "package.json"))) {
  console.error(
    "TTYX_VIM_DIR must name an extracted extension directory holding package.json",
  );
  process.exit(1);
}
if (!existsSync(RUSTTY)) {
  console.error(`no ttyx server at ${RUSTTY}`);
  process.exit(1);
}
if (!existsSync(LAUNCHER)) {
  console.error(`no runtime launcher at ${LAUNCHER}`);
  process.exit(1);
}

const manifest = JSON.parse(await readFile(join(VIM, "package.json"), "utf8"));
const root = await mkdtemp(join(tmpdir(), "ttyx-vim-"));
const staticDir = join(root, "static");
const extensionsDir = join(root, "extensions");
const port = await freePort();
let server;
let browser;
let failure = null;
const records = new Map();

try {
  await mkdir(staticDir, { recursive: true });
  await mkdir(extensionsDir, { recursive: true });
  await mkdir(join(root, "data"), { recursive: true });
  await mkdir(join(root, "vsix"), { recursive: true });
  await cp(VIM, join(extensionsDir, EXTENSION_DIRECTORY), { recursive: true });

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
      LAUNCHER,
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

  for (const kind of KINDS) {
    // The node kind upgrades a WebSocket the browser opens itself, which
    // carries the session only when the browser holds the credential.
    const context = await browser.newContext({
      httpCredentials: { username: "user", password: "pass" },
    });
    // A browser hands its own credential to a WebSocket handshake only out of
    // its cache, which the upgrade below does not get to consult here.
    await context.setExtraHTTPHeaders({
      authorization: `Basic ${TOKEN}`,
    });
    const page = await context.newPage();
    const problems = [];
    page.on("console", (message) => {
      if (message.type() === "error") problems.push(message.text());
    });
    page.on("pageerror", (error) => problems.push(String(error)));

    await page.goto(`http://${CREDENTIAL}@127.0.0.1:${port}/`);
    await page.waitForFunction(() => typeof window.verifyVim === "function");
    const result = await Promise.race([
      page.evaluate((options) => window.verifyVim(options), {
        kind,
        basePath: "",
        token: TOKEN,
        extensionDirectory: EXTENSION_DIRECTORY,
        manifest,
        documentPath: DOCUMENT_PATH,
        documentText: DOCUMENT_TEXT,
        keystrokes: KEYSTROKES,
      }),
      new Promise((_resolve, reject) =>
        setTimeout(
          () => reject(new Error(`timed out after ${SETTLE_TIMEOUT_MS}ms`)),
          SETTLE_TIMEOUT_MS,
        ),
      ),
    ]);
    await context.close();

    console.log(`\n=== ${kind} kind ===`);
    console.log(`session ended: ${result.ended}`);
    console.log(`activated: ${result.activated}`);
    console.log(
      `performance marks: ${result.marks.map((mark) => mark.name).join(", ") || "none"}`,
    );
    console.log(`commands registered: ${result.registered.length}`);
    console.log(`status bar: ${result.statusBar.join(" | ") || "none"}`);
    console.log(`output channels: ${result.channels.join(", ") || "none"}`);
    console.log(`document: ${JSON.stringify(result.text)}`);
    for (const edit of result.edits) {
      console.log(
        `edit: ${edit.id} version ${edit.versionId} (editor ${edit.portVersion}) ${edit.applied ? "applied" : "refused"} ${JSON.stringify(edit.edits)}`,
      );
    }
    for (const typing of result.typed) {
      console.log(
        `typed: ${JSON.stringify(typing.text)} over ${JSON.stringify(typing.selections)}`,
      );
    }
    for (const call of result.selectionCalls) {
      console.log(`set selections: ${JSON.stringify(call)}`);
    }
    for (const [call, count] of Object.entries(result.inbound)) {
      console.log(`extension host call: ${call} x${count}`);
    }
    for (const call of result.hostCalls) {
      console.log(`host call: ${call.nid}.${call.method}`);
    }
    for (const error of result.activationErrors) {
      console.log(`activation error: ${error.id}: ${error.message}`);
    }
    for (const error of result.keystrokeErrors) {
      console.log(`keystroke error: ${error}`);
    }
    for (const call of [...result.unsupported, ...result.drift]) {
      console.log(
        `unimplemented call: ${call.service}.${call.method} (${call.kind ?? "undeclared"}) x${call.count}`,
      );
    }
    for (const message of result.unexpected) {
      console.log(`unexpected error: ${message}`);
    }
    for (const message of result.console) {
      console.log(`console: ${message}`);
    }
    for (const problem of problems) console.log(`browser error: ${problem}`);
    for (const failure of result.failures)
      console.log(`worker error: ${failure}`);

    records.set(kind, result);
    assert.equal(result.error, null, `the host reported: ${result.error}`);
    assert.ok(
      result.activated,
      "the extension activated and registered `type`",
    );
    assert.deepEqual(
      result.activationErrors.filter((error) => error.id === EXTENSION_ID),
      [],
      `the extension host reported no failed activation of ${EXTENSION_ID}`,
    );
    assert.deepEqual(
      result.keystrokeErrors,
      [],
      "every keystroke ran in the extension host",
    );
    assert.notEqual(
      result.text,
      DOCUMENT_TEXT,
      "the extension's keystrokes changed the document the editor holds",
    );
  }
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
  `\nthe extension activated and drove the editor in ${[...records.keys()].join(" and ")} kind`,
);
