/**
 * add-notebook-run-history LIVE acceptance (task 7.2): the persisted run
 * history end to end against the REAL stack (ttyd + file API + dsh engine).
 *
 * Flow: fresh workspace docs → real run to completion → the document's
 * per-cell history entry is on disk (terminal-state force-save) → page
 * RELOAD → the cell lists the run from the document index with zero
 * pre-fetch → pad the run file past the 2 MiB text limit → open the replay
 * (the loader falls back to paged range reads; output renders progressively,
 * then settles with the finalized footer) → delete the run through the
 * cell's confirm UI → the file is gone, the document entry is removed, and
 * the finalized markdown cell survives.
 *
 * Usage: node dev/acceptance-run-history.mjs   (harness on :7999 → ttyd :7681)
 */
import { appendFileSync, existsSync, readFileSync, statSync } from "node:fs";

import {
  chromium,
  cleanWorkspaceDocs,
  DOC_PATH,
  finish,
  openHarness,
  readDoc,
  sidecarPath,
  startPreseededRun,
  waitForNode,
  waitForRunPhase,
} from "./acceptance-lib.mjs";

const TEXT_LIMIT_BYTES = 2 * 1024 * 1024;

cleanWorkspaceDocs();

const browser = await chromium.launch();
const page = await browser.newPage();
// watchConsole's exemptions PLUS the loader's honest fallback trigger: a 413
// on the text probe for a run file past the text limit IS the designed path
// (paged range reads follow), not a page fault.
const errors = [];
page.on("console", (message) => {
  if (message.type() !== "error") return;
  const text = message.text();
  const url = message.location()?.url ?? "";
  if (/favicon/i.test(`${text} ${url}`)) return;
  if (/status of 404/.test(text) && url.includes("/api/files/")) return;
  if (/status of 413/.test(text) && url.includes("/api/files/")) return;
  errors.push(`console: ${text} @ ${url}`);
});
page.on("pageerror", (error) => {
  errors.push(`pageerror: ${String(error)}`);
  if (error instanceof Error && error.stack) errors.push(`pageerror-stack: ${error.stack}`);
});
// (page errors are recorded with stacks above)

const results = { ok: false };
try {
  // ---------- 1. real run to completion ----------
  await openHarness(page);
  const { runId } = await startPreseededRun(page);
  results.runId = runId;
  const finalRun = await waitForRunPhase(page, runId, ["completed", "failed"]);
  results.finalPhase = finalRun.phase;
  if (finalRun.phase !== "completed") throw new Error(`run ended as ${finalRun.phase}`);

  // The sidecar exists AND the document indexes it (terminal force-save).
  results.sidecarBytes = statSync(sidecarPath(runId)).size;
  await waitForNode(
    () => readDoc().includes(`"path":"runs/${runId}.ndjson"`) && readDoc().includes('"outcome":"done"'),
    { label: "document history entry" },
  );
  results.docEntryRecorded = true;

  // ---------- 2. reload: history restores from the document ----------
  await openHarness(page); // fresh page load over the persisted workspace
  const cellId = await page.evaluate("Object.keys(window.__xkHarness.cellStatuses())[0]");
  await waitForNode(() => true, { label: "noop" }).catch(() => undefined);
  const history = await page.evaluate(`window.__xkHarness.history(${JSON.stringify(cellId)})`);
  results.historyAfterReload = history;
  if (history.length !== 1 || history[0].runId !== runId || history[0].phase !== "completed") {
    throw new Error(`history mismatch after reload: ${JSON.stringify(history)}`);
  }
  if (typeof history[0].endedAt !== "string") throw new Error("history entry lost its endedAt");

  // The history list rendered without pre-fetching run content: no replay
  // runs exist before the user opens one.
  const replaysBefore = await page.evaluate(
    "Object.keys(window.__xkHarness.runs()).filter((id) => id.startsWith('replay:'))",
  );
  results.lazyNoPrefetch = replaysBefore.length === 0;
  if (!results.lazyNoPrefetch) throw new Error("replay runs exist before any open");

  // ---------- 3. >2 MiB run file → paged range fallback replay ----------
  // Pad the recorded file past the server's text limit with copies of its
  // own first status line (valid NDJSON; post-terminal appends are inert to
  // the finalized outcome but exercise the paged loader honestly).
  const text = readFileSync(sidecarPath(runId), "utf8");
  const firstLine = text.split("\n")[0];
  const padLine = text.split("\n").find((line) => line.includes('"type":"status"')) ?? firstLine;
  const padding = `${padLine}\n`;
  while (statSync(sidecarPath(runId)).size <= TEXT_LIMIT_BYTES + 4096) {
    appendFileSync(sidecarPath(runId), padding);
  }
  results.paddedBytes = statSync(sidecarPath(runId)).size;

  // Open the replay through the CELL UI (the real user path): expand the
  // history, click the entry's View affordance.
  await page.locator('button[aria-label^="run history"]').first().click();
  const rowForView = page.locator(`.xk-run-history-entry[data-run-id="${runId}"]`);
  await rowForView.waitFor({ timeout: 10_000 });
  await rowForView.locator('button[aria-label^="View run"]').click();
  const replayId = `replay:runs/${runId}.ndjson`;
  await page.waitForSelector(`[data-replay-id="${replayId}"]`, { timeout: 15_000 });
  await page.waitForFunction(
    `(() => { const run = window.__xkHarness.runs()[${JSON.stringify(replayId)}]; return !!run && run.phase !== "streaming"; })()`,
    null,
    { timeout: 120_000, polling: 500 },
  );
  const replayed = await page.evaluate(`window.__xkHarness.runs()[${JSON.stringify(replayId)}]`);
  results.replayPhase = replayed.phase; // completed (the recorded run-end lands)
  results.replayEvents = replayed.eventCount;
  if (replayed.phase !== "completed") throw new Error(`replay ended as ${replayed.phase}`);
  if (replayed.eventCount <= finalRun.eventCount) {
    throw new Error("replay event count did not cover the padded file");
  }
  // The replay renders the FINAL serialization (status footer) in the cell.
  const replayText = await page.locator(`[data-replay-id="${replayId}"]`).innerText();
  results.replayFooter = replayText.includes("run: completed");
  if (!results.replayFooter) throw new Error("replay footer missing");

  // ---------- 4. delete the run through the cell UI (confirm flow) ----------
  // (the history list is already expanded from the replay step)
  const row = page.locator(`.xk-run-history-entry[data-run-id="${runId}"]`);
  await row.waitFor({ timeout: 10_000 });
  await row.locator('button[aria-label^="Delete run"]').click(); // arm
  await row.locator('button[aria-label^="Delete run"]').click(); // confirm
  await waitForNode(() => !existsSync(sidecarPath(runId)), { label: "sidecar deleted" });
  // The INDEX entry is gone (encoded form) — the finalized markdown cell's
  // own text may still mention the file path (it is preserved by design).
  await waitForNode(() => !readDoc().includes(`"path":"runs/${runId}.ndjson"`), {
    label: "doc entry removed",
  });
  results.fileDeleted = true;
  results.docEntryRemoved = true;
  const historyAfter = await page.evaluate(`window.__xkHarness.history(${JSON.stringify(cellId)})`);
  results.historyEmptyAfterDelete = historyAfter.length === 0;
  if (!results.historyEmptyAfterDelete) throw new Error("history not empty after delete");
  // The finalized markdown cell survives the deletion (design D7).
  const finalizedKept = await page.evaluate(
    `Object.values(window.__xkHarness.runs()).length === 0` // live + replay cleared
      + ` && document.querySelectorAll('section[data-mode="finalized"]').length === 1`,
  );
  results.finalizedCellPreserved = finalizedKept === true;

  results.ok =
    results.docEntryRecorded === true &&
    results.lazyNoPrefetch === true &&
    results.replayPhase === "completed" &&
    results.replayFooter === true &&
    results.fileDeleted === true &&
    results.docEntryRemoved === true &&
    results.historyEmptyAfterDelete === true &&
    results.finalizedCellPreserved === true;
} catch (error) {
  results.error = error instanceof Error ? error.message : String(error);
} finally {
  await browser.close();
}

finish(results, errors);
