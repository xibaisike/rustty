/**
 * Shared helpers for the MVP-1 acceptance scripts (tasks 7.2/7.3).
 * Playwright resolves from packages/app's node_modules (chromium-1223 is in
 * ~/.cache/ms-playwright); these scripts live in xterm-kit/dev per the lead's
 * scope note (never touch packages/app).
 */
import { createRequire } from "node:module";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";

const require = createRequire("/home/xibai/ttyx/packages/app/package.json");
export const { chromium } = require("playwright");

export const BASE = process.env.HARNESS_BASE ?? "http://127.0.0.1:7999";
export const WS_DIR = process.env.HARNESS_WS ?? "/home/xibai/nb-harness-ws";
export const LOG_DIR = process.env.HARNESS_LOGS ?? "/home/xibai/nb-harness-logs";
export const RUN_TIMEOUT_MS = Number(process.env.HARNESS_RUN_TIMEOUT ?? 300_000);
export const DOC_PATH = join(WS_DIR, "notebook.md");

export function sha256(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

/** Read the persisted notebook.md (throws when absent). */
export function readDoc() {
  return readFileSync(DOC_PATH, "utf8");
}

export function docExists() {
  return existsSync(DOC_PATH);
}

/**
 * Reset the workspace document state for a reproducible acceptance run:
 * removes notebook.md and the sidecars (server logs are KEPT as evidence —
 * recorded by hash in the acceptance file before cleanup of later runs).
 */
export function cleanWorkspaceDocs() {
  if (existsSync(DOC_PATH)) rmSync(DOC_PATH);
  const runsDir = join(WS_DIR, "runs");
  if (existsSync(runsDir)) {
    for (const name of readdirSync(runsDir)) {
      if (name.endsWith(".ndjson")) rmSync(join(runsDir, name));
    }
  }
}

/** Poll a node-side predicate (fs checks) until true or timeout. */
export async function waitForNode(predicate, { timeoutMs = 60_000, label = "condition" } = {}) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    let value;
    try {
      value = predicate();
    } catch {
      value = false;
    }
    if (value) return true;
    if (Date.now() > deadline) throw new Error(`waitForNode timed out: ${label}`);
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}

export function sidecarPath(runId) {
  return join(WS_DIR, "runs", `${runId}.ndjson`);
}

export function logPath(runId) {
  return join(LOG_DIR, `${runId}.log`);
}

/** Byte-identity comparison of sidecar vs server log (the strong D5 check). */
export function compareSidecarToLog(runId) {
  const sidecar = readFileSync(sidecarPath(runId));
  const log = readFileSync(logPath(runId));
  return {
    sidecarBytes: sidecar.length,
    logBytes: log.length,
    identical: sidecar.equals(log),
    sidecarSha256: sha256(sidecar),
    logSha256: sha256(log),
  };
}

/** Every sidecar line parses as NDJSON (stream stayed clean stdout). */
export function sidecarIsCleanNdjson(runId) {
  const text = readFileSync(sidecarPath(runId), "utf8");
  const lines = text.split("\n");
  if (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
  let toolCalls = 0;
  for (const line of lines) {
    JSON.parse(line); // throws → script fails loudly
    if (line.includes('"type":"tool_call"')) toolCalls += 1;
  }
  return { lines: lines.length, toolCalls };
}

export function listLogDir() {
  return readdirSync(LOG_DIR).map((name) => ({ name, size: statSync(join(LOG_DIR, name)).size }));
}

/**
 * Collect console errors + page errors, minus known-benign browser noise:
 * favicon probes, and 404s from the workspace files API — a missing
 * notebook.md/sidecar is the protocol's "absent" answer (open() probes with
 * a GET; recovery reads sidecars that may not exist), not a page fault.
 * Every kept entry records its URL for the evidence file.
 */
export function watchConsole(page) {
  const errors = [];
  page.on("console", (message) => {
    if (message.type() !== "error") return;
    const text = message.text();
    const url = message.location()?.url ?? "";
    if (/favicon/i.test(`${text} ${url}`)) return;
    if (/status of 404/.test(text) && url.includes("/api/files/")) return;
    errors.push(`console: ${text} @ ${url}`);
  });
  page.on("pageerror", (error) => errors.push(`pageerror: ${String(error)}`));
  return errors;
}

export async function openHarness(page) {
  await page.goto(`${BASE}/?ws=${encodeURIComponent(WS_DIR)}`, { waitUntil: "load" });
  await page.waitForFunction("window.__xkHarnessReady === true", null, { timeout: 30_000 });
}

export async function startPreseededRun(page) {
  const agentCell = page.locator('section[data-cell-kind="agent"]').first();
  await agentCell.waitFor({ timeout: 10_000 });
  const prompt = await agentCell.locator("textarea").first().inputValue();
  await agentCell.locator("button", { hasText: "Run" }).first().click();
  await page.waitForSelector('section[data-mode="streaming"]', { timeout: 60_000 });
  const runId = await page.waitForFunction(
    "(() => { const active = window.__xkHarness.activeRun(); return active ? active.runId : null; })()",
    null,
    { timeout: 60_000, polling: 200 },
  ).then((handle) => handle.jsonValue());
  return { runId, prompt };
}

export async function waitForRunPhase(page, runId, phases, timeoutMs = RUN_TIMEOUT_MS) {
  await page.waitForFunction(
    `(() => { const run = window.__xkHarness.runs()[${JSON.stringify(runId)}]; return !!run && ${JSON.stringify(phases)}.includes(run.phase); })()`,
    null,
    { timeout: timeoutMs, polling: 1000 },
  );
  return page.evaluate(`window.__xkHarness.runs()[${JSON.stringify(runId)}]`);
}

export function finish(results, errors) {
  const payload = { results, consoleErrors: errors };
  console.log("ACCEPTANCE_RESULT " + JSON.stringify(payload, null, 2));
  const ok = results.ok === true && errors.length === 0;
  console.log(ok ? "ACCEPTANCE_PASS" : "ACCEPTANCE_FAIL");
  process.exit(ok ? 0 : 1);
}
