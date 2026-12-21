#!/usr/bin/env node
/**
 * Runs the shipped worker bundle against a ttyx server started with
 * `--browser-extension-host`, with one installed extension that edits a
 * document through `vscode.workspace.applyEdit`, and asserts that the edit
 * lands in the document the host holds and that the extension's own call
 * answered true.
 *
 * Usage:
 *   node scripts/verify-workspace-edit.mjs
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
  new URL("../tests/browser/workspace-edit-page.ts", import.meta.url),
);
const ROOT = fileURLToPath(new URL("../../..", import.meta.url));
const RUSTTY = process.env.TTYX_RUSTTY ?? join(ROOT, "target/debug/rustty");
const CHROME = process.env.TTYX_CHROME ?? "/usr/bin/google-chrome";
const NODE = process.execPath;

/** The installed extension that edits a document. */
const EXTENSION_DIRECTORY = "ttyx.workspaceEdit-1.0.0";

/** The command the extension answers with what its own edit call returned. */
const RESULT_COMMAND = "ttyx.workspaceEdit.result";

/** The document the extension edits, as the host holds it. */
const DOCUMENT = {
  $mid: 1,
  scheme: "vscode-remote",
  authority: "ttyx",
  path: "/workspace/notes.txt",
  query: "",
  fragment: "",
};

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

/** The extension: it replaces a character of the first line of a document. */
const SOURCE = `const vscode = require("vscode");
exports.activate = async function activate() {
  const uri = vscode.Uri.parse("vscode-remote://ttyx/workspace/notes.txt");
  const edit = new vscode.WorkspaceEdit();
  edit.replace(uri, new vscode.Range(0, 3, 0, 3), "!");
  const applied = await vscode.workspace.applyEdit(edit);
  vscode.commands.registerCommand(${JSON.stringify(
    RESULT_COMMAND,
  )}, () => applied);
};
`;

const manifest = JSON.stringify({
  name: "workspaceEdit",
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

const root = await mkdtemp(join(tmpdir(), "ttyx-workspace-edit-"));
const staticDir = join(root, "static");
const extensionsDir = join(root, "extensions");
const packageDir = join(root, "package");
const port = await freePort();
let server;
let browser;
let failure = null;

try {
  await mkdir(staticDir, { recursive: true });
  await mkdir(join(extensionsDir, EXTENSION_DIRECTORY, "dist"), {
    recursive: true,
  });
  await mkdir(join(packageDir, "server"), { recursive: true });
  await mkdir(join(root, "data"), { recursive: true });
  await mkdir(join(root, "vsix"), { recursive: true });
  await writeFile(
    join(extensionsDir, EXTENSION_DIRECTORY, "package.json"),
    manifest,
  );
  await writeFile(
    join(extensionsDir, EXTENSION_DIRECTORY, "dist/browser.js"),
    SOURCE,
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
    () => typeof window.verifyWorkspaceEdit === "function",
  );
  const result = await Promise.race([
    page.evaluate((options) => window.verifyWorkspaceEdit(options), {
      directory: EXTENSION_DIRECTORY,
      document: DOCUMENT,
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
  console.log(`the extension's own call answered: ${result.applied}`);
  console.log(`the document reads: ${JSON.stringify(result.text)}`);
  for (const call of [...result.unsupported, ...result.drift]) {
    console.log(`unimplemented call: ${call.service}.${call.method}`);
  }
  for (const failure of result.failures)
    console.log(`worker error: ${failure}`);
  for (const mark of result.marks) {
    console.log(`mark: ${mark.name}`);
  }
  for (const call of result.inbound) {
    console.log(`inbound call: ${call.nid}.${call.method}`);
  }
  for (const rewrite of result.rewrites) {
    console.log(
      `rewrite: ${JSON.stringify(rewrite.uri)} -> ${JSON.stringify(rewrite.url)}`,
    );
  }
  for (const edit of result.bulkEdits) {
    console.log(`bulk edit: ${JSON.stringify(edit)}`);
  }
  for (const problem of problems) console.log(`browser error: ${problem}`);

  assert.equal(result.error, null, `the host reported: ${result.error}`);
  assert.equal(
    result.applied,
    true,
    "the extension's own applyEdit call answered true",
  );
  assert.equal(
    result.text,
    "one!\ntwo",
    "the edit landed in the document the host holds",
  );
  assert.deepEqual(
    result.unsupported.filter((call) => call.service === "MainThreadBulkEdits"),
    [],
    "the bulk edit call was answered by the host",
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
  "the extension's workspace edit landed in the document the host holds",
);
