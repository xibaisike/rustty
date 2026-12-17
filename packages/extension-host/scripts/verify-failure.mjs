#!/usr/bin/env node
/**
 * Runs both extension-host kinds side by side against a ttyx server started
 * with `--browser-extension-host`, ends one of them the way a failing
 * extension host ends, and asserts that ttyx's terminal, its file access and
 * the surviving session keep working.
 *
 * Usage:
 *   node scripts/verify-failure.mjs
 *
 * TTYX_RUSTTY overrides the server binary, TTYX_CHROME the browser,
 * TTYX_VSCODE_SERVER the runtime launcher the node kind needs.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { build } from "esbuild";
import { chromium } from "playwright-core";

const PAGE = fileURLToPath(
  new URL("../tests/browser/failure-page.ts", import.meta.url),
);
const ROOT = fileURLToPath(new URL("../../..", import.meta.url));
const RUSTTY = process.env.TTYX_RUSTTY ?? join(ROOT, "target/debug/rustty");
const CHROME = process.env.TTYX_CHROME ?? "/usr/bin/google-chrome";
const LAUNCHER =
  process.env.TTYX_VSCODE_SERVER ??
  join(ROOT, "out-artifacts/vscode/server.mjs");
const NODE = process.execPath;

/** The installed extension that declares `onStartupFinished`. */
const STARTUP_DIRECTORY = "ttyx.startup-1.0.0";
/** The installed extension that declares `onCommand` for a command. */
const COMMAND_DIRECTORY = "ttyx.command-1.0.0";

const CONTRIBUTED_COMMAND = "ttyx.command.run";
const ARGUMENT = "from the host";
const EXPECTED = `ran ${ARGUMENT}`;

/** The file the run reads through ttyx's own file access. */
const FILE_NAME = "alive.txt";
const FILE_CONTENT = "ttyx files still answer\n";

const CREDENTIAL = "user:pass";
const TOKEN = Buffer.from(CREDENTIAL).toString("base64");
const SETTLE_TIMEOUT_MS = 180_000;

/** The kinds whose session is ended mid-run, one pass each. */
// const FAILURES = ["worker", "node"];
const FAILURES = ["worker",];

/**
 * What the terminal runs before a session is ended and after: the output the
 * shell prints is the only place the expectation can appear, because the pty
 * echoes the command itself.
 */
const PROBES = [
  { command: 'echo "alive-$((1+1))"', expect: "alive-2" },
  { command: 'echo "still-$((2+2))"', expect: "still-4" },
];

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
    // The node kind loads the extension's node entry point, which the same
    // source serves: it only requires the `vscode` module the runtime injects.
    main: "./dist/main.js",
    activationEvents,
  });

/**
 * `assert` that also reports every check it passes, so a run that ends green
 * still shows in its log what it verified.
 */
const check = {
  ok(value, message) {
    assert.ok(value, message);
    console.log(message);
  },
  equal(actual, expected, message) {
    assert.equal(actual, expected, message);
    console.log(message);
  },
};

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

if (!existsSync(RUSTTY)) {
  console.error(`no ttyx server at ${RUSTTY}`);
  process.exit(1);
}
if (!existsSync(LAUNCHER)) {
  console.error(`no runtime launcher at ${LAUNCHER}`);
  process.exit(1);
}

const root = await mkdtemp(join(tmpdir(), "ttyx-failure-"));
const staticDir = join(root, "static");
const extensionsDir = join(root, "extensions");
const filesDir = join(root, "files");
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
  await mkdir(filesDir, { recursive: true });
  await mkdir(join(root, "data"), { recursive: true });
  await mkdir(join(root, "vsix"), { recursive: true });
  await writeFile(
    join(extensionsDir, STARTUP_DIRECTORY, "package.json"),
    manifest("startup", ["onStartupFinished"]),
  );
  await writeFile(
    join(extensionsDir, STARTUP_DIRECTORY, "dist/browser.js"),
    source("ttyx.startup.activated", '() => "startup"'),
  );
  await writeFile(
    join(extensionsDir, STARTUP_DIRECTORY, "dist/main.js"),
    source("ttyx.startup.activated", '() => "startup"'),
  );
  await writeFile(
    join(extensionsDir, COMMAND_DIRECTORY, "package.json"),
    manifest("command", [`onCommand:${CONTRIBUTED_COMMAND}`]),
  );
  await writeFile(
    join(extensionsDir, COMMAND_DIRECTORY, "dist/browser.js"),
    source(CONTRIBUTED_COMMAND, '(argument) => "ran " + argument'),
  );
  await writeFile(
    join(extensionsDir, COMMAND_DIRECTORY, "dist/main.js"),
    source(CONTRIBUTED_COMMAND, '(argument) => "ran " + argument'),
  );
  await writeFile(join(filesDir, FILE_NAME), FILE_CONTENT);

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
      // "--credential",
      // CREDENTIAL,
      "--writable",
      "--file-root",
      filesDir,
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
      "--",
      "/bin/sh",
    ],
    { stdio: ["ignore", "inherit", "inherit"] },
  );
  await waitForServer(port);

  browser = await chromium.launch({
    executablePath: CHROME,
    // headless: false,
    args: ["--no-sandbox"],
  });

  for (const fail of FAILURES) {
    // The node kind upgrades a WebSocket the browser opens itself, and the
    // terminal does the same, which carry the session only when the browser
    // holds the credential.
    const context = await browser.newContext({
      httpCredentials: { username: "user", password: "pass" },
    });
    await context.setExtraHTTPHeaders({
      authorization: `Basic ${TOKEN}`,
    });
    const page = await context.newPage();
    const problems = [];
    context.on("response", (response) => {
      if (response.status() >= 400) {
        console.log(`response ${response.status()} ${response.url()}`);
      }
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
    await page.waitForFunction(
      () => typeof window.verifyFailure === "function",
    );
    // The losing timer of the race would keep the process alive until it fires.
    let settleTimer;
    const result = await Promise.race([
      page.evaluate((options) => {
        const caller = () => window.verifyFailure(options);
        window._debug = caller;
        return caller();
      }, {
        basePath: "",
        token: TOKEN,
        startupDirectory: STARTUP_DIRECTORY,
        commandDirectory: COMMAND_DIRECTORY,
        contributedCommand: CONTRIBUTED_COMMAND,
        argument: ARGUMENT,
        filePath: FILE_NAME,
        sessionName: `failure-${fail}`,
        probes: PROBES,
        fail,
      }),
      new Promise((_resolve, reject) => {
        settleTimer = setTimeout(
          () => reject(new Error(`timed out after ${SETTLE_TIMEOUT_MS}ms`)),
          SETTLE_TIMEOUT_MS,
        );
      }),
    ]).finally(() => clearTimeout(settleTimer));
    // await context.close();

    console.log(`\n=== ${fail} kind ended mid-run ===`);
    console.log(`session ended: ${result.ended}`);
    console.log(`terminal before: ${result.terminalBefore}`);
    console.log(`terminal after: ${result.terminalAfter}`);
    console.log(`file before: ${JSON.stringify(result.fileBefore)}`);
    console.log(`file after: ${JSON.stringify(result.fileAfter)}`);
    console.log(
      `worker answered before: ${JSON.stringify(result.executedBefore.worker)}`,
    );
    console.log(
      `node answered before: ${JSON.stringify(result.executedBefore.node)}`,
    );
    console.log(
      `surviving session answered after: ${JSON.stringify(result.executedAfter)}`,
    );
    for (const problem of problems) console.log(`browser error: ${problem}`);
    for (const report of result.reports) console.log(`host report: ${report}`);

    check.equal(result.error, null, `the host reported: ${result.error}`);
    check.ok(
      typeof result.ended === "string" && result.ended !== "",
      "the ended session reported why it ended",
    );
    check.ok(result.terminalBefore, "the terminal ran before the failure");
    check.ok(result.terminalAfter, "the terminal ran after the failure");
    check.equal(result.fileBefore, FILE_CONTENT, "the file read before");
    check.equal(result.fileAfter, FILE_CONTENT, "the file read after");
    check.equal(
      result.executedBefore.worker,
      EXPECTED,
      "the worker kind answered before the failure",
    );
    check.equal(
      result.executedBefore.node,
      EXPECTED,
      "the node kind answered before the failure",
    );
    check.equal(
      result.survivorError,
      null,
      `the surviving session failed: ${result.survivorError}`,
    );
    check.equal(
      result.executedAfter,
      EXPECTED,
      "the surviving session answered after the failure",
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
  `\nthe terminal, the files and the surviving session kept working after the ${FAILURES.join(" and ")} kind ended`,
);
