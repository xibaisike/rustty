#!/usr/bin/env node
/**
 * Runs ttyx's existing extension-backed language session — the reserved
 * `vscode` preset, ttyx's relay and the installed language facade — once with
 * the browser extension host disabled and once with it enabled, and asserts
 * that the session answers exactly the same frames in both.
 *
 * Usage:
 *   node scripts/verify-language-session.mjs
 *
 * TTYX_RUSTTY overrides the server binary, TTYX_CHROME the browser,
 * TTYX_VSCODE_SERVER the launcher the language session's runtime runs from.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { build } from "esbuild";
import { chromium } from "playwright-core";

const PAGE = fileURLToPath(
  new URL("../tests/browser/language-page.ts", import.meta.url),
);
const ROOT = fileURLToPath(new URL("../../..", import.meta.url));
const RUSTTY = process.env.TTYX_RUSTTY ?? join(ROOT, "target/debug/rustty");
const CHROME = process.env.TTYX_CHROME ?? "/usr/bin/google-chrome";
const LAUNCHER =
  process.env.TTYX_VSCODE_SERVER ??
  join(ROOT, "packages/vscode/server/server.mjs");
const NODE = process.execPath;

const FILE_NAME = "main.rs";
const FILE_TEXT = "fn main() {}\n";
const FACADE = "ttyx-language-facade";

const CREDENTIAL = "user:pass";
const TOKEN = Buffer.from(CREDENTIAL).toString("base64");
const ANSWER_TIMEOUT_MS = 60_000;
const READY_TIMEOUT_MS = 90_000;
const SETTLE_TIMEOUT_MS = 240_000;

/** The passes: the same language session, with the host off and on. */
const PASSES = [
  { name: "host disabled", host: false },
  { name: "host enabled", host: true },
];

/** The runtime's own command ids, which it mints per session. */
const GENERATED_ID =
  /^__vsc[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** The frames as they compare: everything but the ids the runtime generates. */
const comparable = (frames) =>
  frames.map((frame) => {
    const id = frame.params?.id;
    if (typeof id !== "string" || !GENERATED_ID.test(id)) return frame;
    return { ...frame, params: { ...frame.params, id: "<generated>" } };
  });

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
      if (last.state === "failed") {
        throw new Error(`the VS Code runtime failed: ${last.lastError}`);
      }
    } catch (cause) {
      if (
        cause instanceof Error &&
        cause.message.startsWith("the VS Code runtime")
      ) {
        throw cause;
      }
      // not listening yet
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error(
    `the VS Code runtime never became ready: ${JSON.stringify(last)}`,
  );
}

if (!existsSync(RUSTTY)) {
  console.error(`no ttyx server at ${RUSTTY}`);
  process.exit(1);
}
if (!existsSync(LAUNCHER)) {
  console.error(
    `no VS Code launcher at ${LAUNCHER}; build packages/vscode first`,
  );
  process.exit(1);
}

const root = await mkdtemp(join(tmpdir(), "ttyx-language-"));
await mkdir(join(root, "workspace"), { recursive: true });
const workspace = await realpath(join(root, "workspace"));
await writeFile(join(workspace, FILE_NAME), FILE_TEXT);

let browser;
let failure = null;
const transcripts = [];

try {
  const host = await build({
    entryPoints: [PAGE],
    bundle: true,
    format: "esm",
    platform: "browser",
    target: "es2022",
    write: false,
    logLevel: "silent",
  });

  browser = await chromium.launch({
    executablePath: CHROME,
    args: ["--no-sandbox"],
  });

  for (const pass of PASSES) {
    const staticDir = join(root, `static-${pass.host}`);
    const port = await freePort();
    await mkdir(staticDir, { recursive: true });
    await mkdir(join(root, `extensions-${pass.host}`), { recursive: true });
    await mkdir(join(root, `data-${pass.host}`), { recursive: true });
    await mkdir(join(root, `vsix-${pass.host}`), { recursive: true });
    await writeFile(join(staticDir, "host.js"), host.outputFiles[0].text);
    await writeFile(
      join(staticDir, "index.html"),
      '<!doctype html><meta charset="utf-8"><script type="module" src="/host.js"></script>',
    );

    const args = [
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
      join(root, `extensions-${pass.host}`),
      "--vscode-user-data-dir",
      join(root, `data-${pass.host}`),
      "--vscode-vsix-dir",
      join(root, `vsix-${pass.host}`),
      "--vscode-server",
      LAUNCHER,
      "--vscode-node",
      NODE,
    ];
    if (pass.host) args.push("--browser-extension-host");
    const server = spawn(RUSTTY, args, {
      stdio: ["ignore", "inherit", "inherit"],
    });

    try {
      const state = await waitForRuntime(port);
      assert.equal(
        state.browserExtensionHost,
        pass.host,
        `the server reports the host ${pass.host ? "enabled" : "disabled"}`,
      );
      assert.equal(
        state.pipeAddress !== null,
        pass.host,
        "the node-kind pipe exists exactly when the host is enabled",
      );
      const installed = state.installResults.find((result) =>
        result.file.includes(FACADE),
      );
      assert.ok(
        installed?.ok,
        `the language facade is installed: ${JSON.stringify(state.installResults)}`,
      );

      const context = await browser.newContext({
        httpCredentials: { username: "user", password: "pass" },
      });
      await context.setExtraHTTPHeaders({ authorization: `Basic ${TOKEN}` });
      const page = await context.newPage();
      const problems = [];
      page.on("console", (message) => {
        if (message.type() === "error") problems.push(message.text());
      });
      page.on("pageerror", (error) => problems.push(String(error)));
      await page.goto(`http://127.0.0.1:${port}/`);
      await page.waitForFunction(
        () => typeof window.verifyLanguageSession === "function",
      );
      const result = await Promise.race([
        page.evaluate((options) => window.verifyLanguageSession(options), {
          basePath: "",
          token: TOKEN,
          path: FILE_NAME,
          text: FILE_TEXT,
          timeoutMs: ANSWER_TIMEOUT_MS,
        }),
        new Promise((_resolve, reject) =>
          setTimeout(
            () => reject(new Error(`timed out after ${SETTLE_TIMEOUT_MS}ms`)),
            SETTLE_TIMEOUT_MS,
          ),
        ),
      ]);
      await context.close();

      console.log(`\n=== ${pass.name} ===`);
      for (const frame of result.frames)
        console.log(`frame: ${JSON.stringify(frame)}`);
      for (const problem of problems) console.log(`browser error: ${problem}`);

      assert.equal(result.error, null, `the session reported: ${result.error}`);
      const frames = result.frames;
      const answered = (id) =>
        frames.find((frame) => frame.id === id && frame.method === undefined);
      const ready = frames[0];
      assert.equal(
        ready.type,
        "ready",
        "the session starts with its ready frame",
      );
      assert.equal(
        ready.root,
        workspace,
        "the session opens the workspace root",
      );
      assert.equal(
        ready.fileRoot,
        workspace,
        "the session reports the file root",
      );
      assert.equal(
        answered(1).result.serverInfo.name,
        FACADE,
        "the installed facade answered the session",
      );
      assert.equal(
        answered(2).result,
        null,
        "a hover no installed extension provides answers empty",
      );
      assert.equal(
        answered(3).error.code,
        -32601,
        "a method the facade does not implement is refused",
      );
      assert.equal(answered(4).result, null, "the session shuts down");
      assert.equal(
        frames.at(-1).type,
        "exit",
        "the session ends with its exit frame",
      );
      transcripts.push(comparable(frames));
    } finally {
      server.kill("SIGTERM");
      await new Promise((resolve) => setTimeout(resolve, 500));
      server.kill("SIGKILL");
    }
  }

  assert.deepEqual(
    transcripts[1],
    transcripts[0],
    "the language session answered the same frames with the host enabled",
  );
} catch (error) {
  failure = error;
} finally {
  await browser?.close();
  await rm(root, { recursive: true, force: true });
}

if (failure) {
  console.error(failure);
  process.exit(1);
}
console.log(
  "\nthe language session behaved identically with the browser extension host disabled and enabled",
);
