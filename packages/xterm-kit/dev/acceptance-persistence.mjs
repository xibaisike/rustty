/**
 * Task 8.1 LIVE acceptance: document save → reopen round-trip through the
 * REAL files API, and the live no-secrets check.
 *
 * Flow: fresh workspace docs → real run to completion (finalized output +
 * sessionId) → hand edit the output cell → add a text cell + context block →
 * explicit Save → node-side document checks (keyRef present; the REAL
 * credential value from ~/.dsh/.credentials.yaml appears NOWHERE — checked
 * in memory, never printed) → FRESH page (server-side restore only) →
 * assert cells, order, prompts, config refs, sessionId, finalized output,
 * and the hand edit all restored → zero console errors.
 *
 * Usage: node dev/acceptance-persistence.mjs   (ttyd running on :7999)
 */
import { readFileSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

import {
  chromium,
  cleanWorkspaceDocs,
  DOC_PATH,
  finish,
  openHarness,
  readDoc,
  startPreseededRun,
  waitForNode,
  waitForRunPhase,
  watchConsole,
  WS_DIR,
} from "./acceptance-lib.mjs";

cleanWorkspaceDocs();

/** The real secret — loaded for the absence check only, NEVER printed. */
function realCredentialValue() {
  const text = readFileSync(join(homedir(), ".dsh", ".credentials.yaml"), "utf8");
  const match = /DEEPSEEK_API_KEY:\s*(\S+)/.exec(text);
  if (!match) throw new Error("credential not found (cannot run the absence check)");
  return match[1];
}

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage();
const consoleErrors = watchConsole(page);

try {
  const secret = realCredentialValue();

  await openHarness(page);
  const { runId } = await startPreseededRun(page);
  const run = await waitForRunPhase(page, runId, ["completed", "failed", "cancelled"], 300_000);
  if (run.phase !== "completed") throw new Error(`run ended ${run.phase}`);
  await page.waitForSelector('section[data-mode="finalized"]', { timeout: 30_000 });

  // hand edit the finalized output (Edit → prepend marker → Save)
  const output = page.locator('section[data-mode="finalized"]').first();
  await output.locator("button", { hasText: "Edit" }).click();
  const editor = output.locator('textarea[aria-label="markdown source"]');
  const original = await editor.inputValue();
  await editor.fill(`# HAND EDIT 8.1\n\n${original}`);
  await output.locator("button", { hasText: "Save" }).click();
  await page.waitForSelector('section[data-hand-edited="true"]', { timeout: 10_000 });

  // a plain text cell + a context block (config refs must round-trip too)
  await page.locator("button", { hasText: "Text cell" }).click();
  const textCells = page.locator('section[data-mode="finalized"]');
  const textCellCount = await textCells.count();
  const lastTextCell = textCells.nth(textCellCount - 1);
  await lastTextCell.locator("button", { hasText: "Edit" }).click();
  await lastTextCell.locator('textarea[aria-label="markdown source"]').fill("## persistence marker cell");
  await lastTextCell.locator("button", { hasText: "Save" }).click();
  await page.locator('[aria-label="context block"]').fill("CONTEXT: persistence acceptance.");

  // explicit save affordance
  await page.locator('[data-testid="save-notebook"]').click();
  await page.waitForFunction(
    `document.querySelector('[data-testid="save-state"]')?.textContent?.startsWith("saved") === true`,
    null,
    { timeout: 15_000 },
  );
  const saveState = await page.locator('[data-testid="save-state"]').textContent();
  const sessionIds = await page.evaluate("window.__xkHarness.sessionIds()");

  // ---- node-side document checks (no browser involved) ----
  await waitForNode(() => readDoc().includes("HAND EDIT 8.1"), { timeoutMs: 15_000, label: "hand edit in doc" });
  const docText = readDoc();
  const docChecks = {
    hasKeyRef: docText.includes('keyRef: "DEEPSEEK_API_KEY"'),
    hasPrompt: docText.includes("list files, then reply ok"),
    hasHandEdit: docText.includes("# HAND EDIT 8.1"),
    hasFinalizedFooter: docText.includes("run: completed"),
    hasContextBlock: docText.includes("CONTEXT: persistence acceptance."),
    hasMarkerCell: docText.includes("## persistence marker cell"),
    hasSessionId: /sessionId: "session-[0-9a-f-]{36}"/.test(docText),
    noActiveRunBinding: !docText.includes("activeRunId"),
    // THE live no-secrets check: the real credential value appears nowhere
    secretAbsent: !docText.includes(secret),
    secretAbsentFromSidecars: !listSidecarTexts().some((text) => text.includes(secret)),
  };

  // ---- reopen in a FRESH page: restore is server-side only ----
  const page2 = await browser.newPage();
  const consoleErrors2 = watchConsole(page2);
  await openHarness(page2);
  const restored = await page2.evaluate(
    `({ statuses: window.__xkHarness.cellStatuses(), sessions: window.__xkHarness.sessionIds(), dirty: window.__xkHarness.persistence.dirty(), version: window.__xkHarness.persistence.version() })`,
  );
  const promptValue = await page2
    .locator('section[data-cell-kind="agent"] textarea')
    .first()
    .inputValue();
  const contextValue = await page2.locator('[aria-label="context block"]').inputValue();
  const keyRefValue = await page2.locator('[aria-label="key reference"]').inputValue();
  const modelValue = await page2.locator('[aria-label="model"]').inputValue();
  const handEditRendered = await page2
    .locator('section[data-hand-edited="true"]')
    .first()
    .textContent();
  const finalizedFooter = (await page2.locator('section[data-mode="finalized"]').first().textContent()) ?? "";
  const markerCell = await page2.locator("h2", { hasText: "persistence marker cell" }).count();
  const sessionChip = await page2.locator("[data-session-id]").first().getAttribute("data-session-id");
  const outlineEmpty = await page2.locator(".xk-outline-empty").count(); // MVP: historic outlines not re-derived

  finish(
    {
      ok:
        Object.values(docChecks).every(Boolean) === true &&
        promptValue === "list files, then reply ok" &&
        contextValue === "CONTEXT: persistence acceptance." &&
        keyRefValue === "DEEPSEEK_API_KEY" &&
        modelValue === "qwen3.8-max" &&
        (handEditRendered ?? "").includes("HAND EDIT 8.1") &&
        finalizedFooter.includes("run: completed") &&
        markerCell === 1 &&
        sessionChip !== null &&
        sessionChip === Object.values(sessionIds).find(Boolean) &&
        Object.values(restored.statuses).every((status) => status === "idle") &&
        restored.dirty === false &&
        consoleErrors2.length === 0,
      task: "8.1-live-roundtrip",
      runId,
      runSummary: run,
      saveState,
      docPath: DOC_PATH,
      wsDir: WS_DIR,
      docChecks, // secret value itself is never part of the evidence
      restored: {
        promptValue,
        contextValue,
        keyRefValue,
        modelValue,
        handEditRendered: (handEditRendered ?? "").slice(0, 60),
        sessionChip,
        statuses: restored.statuses,
        dirty: restored.dirty,
        version: restored.version,
        outlineEmpty,
      },
    },
    [...consoleErrors, ...consoleErrors2],
  );
} catch (error) {
  finish({ ok: false, task: "8.1-live-roundtrip", error: String(error?.stack ?? error) }, consoleErrors);
} finally {
  await browser.close();
}

function listSidecarTexts() {
  const dir = join(WS_DIR, "runs");
  try {
    return readdirSync(dir)
      .filter((name) => name.endsWith(".ndjson"))
      .map((name) => readFileSync(join(dir, name), "utf8"));
  } catch {
    return [];
  }
}
