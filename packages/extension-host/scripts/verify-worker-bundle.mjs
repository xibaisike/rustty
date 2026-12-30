#!/usr/bin/env node
/**
 * Runs the shipped extension-host worker bundle in a headless browser against
 * the host core, with no extension installed, and asserts that the bundle
 * acknowledges the initialization data.
 *
 * Usage:
 *   node scripts/verify-worker-bundle.mjs [worker-bundle]
 *
 * The bundle defaults to the one packages/vscode depends on;
 * TTYX_WORKER_BUNDLE overrides it.
 */
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { build } from "esbuild";
import { chromium } from "playwright-core";

const PAGE = fileURLToPath(
  new URL("../tests/browser/worker-bundle-page.ts", import.meta.url),
);
const WORKER_BUNDLE = "out/vs/workbench/api/worker/extensionHostWorkerMain.js";
const bundleCandidates = [
  `../../vscode/node_modules/@rustty/vscode-server-worker-${process.platform}-${process.arch}/${WORKER_BUNDLE}`,
  `../../vscode/node_modules/@rustty/vscode-server-worker/${WORKER_BUNDLE}`,
];
const BUNDLE =
  process.argv[2] ??
  process.env.TTYX_WORKER_BUNDLE ??
  bundleCandidates
    .map((relative) => fileURLToPath(new URL(relative, import.meta.url)))
    .find(existsSync) ??
  fileURLToPath(new URL(bundleCandidates[0], import.meta.url));
const NLS_MESSAGES = join(dirname(BUNDLE), "../../../../nls.messages.json");

/** The one-byte frames the bundle exchanges before the call protocol. */
const READY = 2;
const INITIALIZED = 1;

const TIMEOUT_MS = 30_000;

const withTimeout = (work) =>
  Promise.race([
    work,
    new Promise((_resolve, reject) =>
      setTimeout(
        () => reject(new Error(`timed out after ${TIMEOUT_MS}ms`)),
        TIMEOUT_MS,
      ),
    ),
  ]);

if (!existsSync(BUNDLE)) {
  console.error(`no worker bundle at ${BUNDLE}`);
  process.exit(1);
}
if (!existsSync(NLS_MESSAGES)) {
  console.error(`no NLS messages at ${NLS_MESSAGES}`);
  process.exit(1);
}

const host = await build({
  entryPoints: [PAGE],
  bundle: true,
  format: "esm",
  platform: "browser",
  target: "es2022",
  write: false,
  logLevel: "silent",
});
const hostScript = host.outputFiles[0].text;
const workerScript = await readFile(BUNDLE);
const nlsMessages = await readFile(NLS_MESSAGES);

const routes = new Map([
  [
    "/",
    [
      "text/html",
      '<!doctype html><meta charset="utf-8"><script type="module" src="/host.js"></script>',
    ],
  ],
  ["/host.js", ["text/javascript", hostScript]],
  ["/worker.js", ["text/javascript", workerScript]],
  ["/nls.messages.json", ["application/json", nlsMessages]],
]);

const server = createServer((request, response) => {
  const route = routes.get(new URL(request.url, "http://localhost").pathname);
  if (!route) {
    response.writeHead(404).end();
    return;
  }
  response.writeHead(200, { "content-type": route[0] }).end(route[1]);
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const { port } = server.address();

const browser = await chromium.launch();
let failure = null;
try {
  const page = await browser.newPage();
  const problems = [];
  page.on("console", (message) => {
    if (message.type() === "error") problems.push(message.text());
  });
  page.on("pageerror", (error) => problems.push(String(error)));

  await page.goto(`http://127.0.0.1:${port}/`);
  await page.waitForFunction(
    () => typeof window.verifyWorkerBundle === "function",
  );
  const result = await withTimeout(
    page.evaluate(() => window.verifyWorkerBundle()),
  );

  console.log(`worker bundle: ${BUNDLE}`);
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

  const readyAt = result.frames.findIndex(
    (frame) => frame.length === 1 && frame[0] === READY,
  );
  const initializedAt = result.frames.findIndex(
    (frame) => frame.length === 1 && frame[0] === INITIALIZED,
  );
  assert.equal(result.error, null, `the host reported: ${result.error}`);
  assert.ok(readyAt >= 0, "the bundle reported readiness over its port");
  assert.ok(
    initializedAt > readyAt,
    "the bundle acknowledged the initialization data after it reported readiness",
  );
} catch (error) {
  failure = error;
} finally {
  await browser.close();
  server.close();
}

if (failure) {
  console.error(failure);
  process.exit(1);
}
console.log("the shipped worker bundle reached the initialized state");
