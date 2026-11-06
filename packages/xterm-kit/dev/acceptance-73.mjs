/**
 * Task 7.3 — MVP-1 headline acceptance (design D9), task-5 revision: the
 * active-run binding now comes from the DOCUMENT (docCodec activeRunId) and
 * recovery flows through recoverRunsOnOpen → controller.attachExistingRun.
 * With a REAL run in progress, reload the browser mid-run: the cell shows
 * reconnecting, catches up from the PERSISTED sidecar offset, and streams to
 * completion; the finalized markdown and sidecar show NO GAP and NO
 * DUPLICATION against the server log.
 *
 * Usage: node dev/acceptance-73.mjs   (ttyd already running on :7999)
 */
import {
  chromium,
  cleanWorkspaceDocs,
  compareSidecarToLog,
  DOC_PATH,
  finish,
  logPath,
  openHarness,
  readDoc,
  sidecarIsCleanNdjson,
  sidecarPath,
  startPreseededRun,
  waitForNode,
  waitForRunPhase,
  watchConsole,
} from "./acceptance-lib.mjs";

cleanWorkspaceDocs(); // reproducible: fresh document + no stale sidecars

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage();
const consoleErrors = watchConsole(page);

try {
  await openHarness(page);
  const { runId } = await startPreseededRun(page);

  // Advance to a genuine MID-RUN point: run-start applied, sidecar has
  // persisted bytes (a debounce flush happened), run still streaming.
  await page.waitForFunction(
    `(() => {
      const run = window.__xkHarness.runs()[${JSON.stringify(runId)}];
      const sidecar = window.__xkHarness.sidecar(${JSON.stringify(runId)});
      return !!run && run.phase === "streaming" && run.eventCount >= 3 && !!sidecar && sidecar.persistedLength > 0;
    })()`,
    null,
    { timeout: 180_000, polling: 500 },
  );
  // The doc must carry the activeRunId binding ON DISK before the reload
  // (the harness force-flushes the auto-save when a new run appears).
  await waitForNode(() => readDoc().includes(`activeRunId: "${runId}"`), {
    timeoutMs: 30_000,
    label: "doc contains activeRunId binding",
  });
  await page.waitForFunction("window.__xkHarness.persistence.dirty() === false", null, { timeout: 15_000 });
  const preReload = await page.evaluate(
    `({ sidecar: window.__xkHarness.sidecar(${JSON.stringify(runId)}), run: window.__xkHarness.runs()[${JSON.stringify(runId)}] })`,
  );

  // RELOAD mid-run.
  await page.reload({ waitUntil: "load" });
  await page.waitForFunction("window.__xkHarnessReady === true", null, { timeout: 30_000 });

  // Recovery facts (doc binding → listRuns → attachExistingRun) are recorded
  // by the harness before it signals ready.
  const recovery = await page.evaluate("window.__xkHarness.recovery");
  if (!recovery) throw new Error("no recovery info after reload — doc binding was not picked up");
  if (recovery.bindings?.[0]?.runId !== runId) {
    throw new Error(`doc binding mismatch after reload: ${JSON.stringify(recovery.bindings)}`);
  }
  const outcome = recovery.outcomes?.[0];
  if (!outcome || outcome.result !== "attaching") {
    throw new Error(`recovery outcome not attaching: ${JSON.stringify(outcome)}`);
  }

  // Best-effort DOM observation of the reconnecting badge (attach is fast on
  // localhost; the deterministic assertion is recovery.reconnectingObserved).
  const badgeSeen = await page
    .locator('.xk-status-badge[data-status="reconnecting"]')
    .count()
    .catch(() => 0);

  // The resume offset must equal the PERSISTED length (>= what was acked
  // pre-reload; pagehide/debounce flushes may have advanced the file).
  if (!(outcome.sinceBytes >= preReload.sidecar.persistedLength)) {
    throw new Error(
      `resume offset ${outcome.sinceBytes} < pre-reload persisted ${preReload.sidecar.persistedLength}`,
    );
  }
  if (recovery.reconnectingObserved !== true) throw new Error("reconnecting state was never observed");

  // Catch up and stream to completion.
  const run = await waitForRunPhase(page, runId, ["completed", "failed", "cancelled"]);
  if (run.phase !== "completed") throw new Error(`post-reload run ended ${run.phase}`);

  // Exactly ONE finalized output cell for the run; no duplicated structure.
  await page.waitForSelector('section[data-mode="finalized"]', { timeout: 30_000 });
  const finalizedCount = await page.locator('section[data-mode="finalized"]').count();
  const finalizedText = (await page.locator('section[data-mode="finalized"]').first().textContent()) ?? "";
  const h1Count = await page.locator('section[data-mode="finalized"] h1').count();
  // Tool blocks render as ToolCallBlock COMPONENTS (the "> [tool:" markdown
  // markers are consumed by the renderer), so count the rendered sections.
  const toolMarkerCount = await page.locator('section[data-mode="finalized"] [data-tool-call]').count();
  const runSummary = await page.evaluate(`window.__xkHarness.runs()[${JSON.stringify(runId)}]`);

  // After finalization the auto-save clears the binding from the doc.
  await waitForNode(() => docBindingCleared(runId), { timeoutMs: 30_000, label: "doc binding cleared" });
  function docBindingCleared(id) {
    const text = readDoc();
    return !text.includes(`activeRunId: "${id}"`) && text.includes("run: completed");
  }

  // Sidecar fully flushed, then THE no-gap/no-duplication check: the client
  // file equals the server log byte for byte (any missed or doubled frame
  // breaks identity), and every line is clean NDJSON.
  await page.waitForFunction(
    `(() => { const s = window.__xkHarness.sidecar(${JSON.stringify(runId)}); return !!s && s.pendingLength === 0 && s.persistedLength === s.receivedLength; })()`,
    null,
    { timeout: 30_000, polling: 500 },
  );
  const finalSidecar = await page.evaluate(`window.__xkHarness.sidecar(${JSON.stringify(runId)})`);
  const comparison = compareSidecarToLog(runId);
  const ndjson = sidecarIsCleanNdjson(runId);

  finish(
    {
      ok:
        comparison.identical === true &&
        finalizedCount === 1 &&
        h1Count === 1 &&
        toolMarkerCount >= 1 &&
        toolMarkerCount === runSummary.toolBlocks && // finalized markers == model blocks
        ndjson.toolCalls === runSummary.toolBlocks && // sidecar lines == model blocks (no dup from replay overlap)
        runSummary.finalizedCellId !== null &&
        recovery.reconnectingObserved === true &&
        outcome.sinceBytes >= preReload.sidecar.persistedLength &&
        // post-recovery the sidecar counter only tracks bytes appended AFTER
        // the reload; the seed came from the file. seed + appended == log.
        outcome.sinceBytes + finalSidecar.persistedLength === comparison.logBytes &&
        finalSidecar.persistedLength === finalSidecar.receivedLength &&
        /run: completed/.test(finalizedText),
      task: "7.3",
      runId,
      docPath: DOC_PATH,
      preReload,
      recovery: { ...recovery, badgeSeenInDom: badgeSeen },
      postReload: {
        runSummary,
        finalizedCount,
        h1Count,
        toolMarkerCount,
        finalSidecar,
      },
      byteComparison: comparison,
      sidecarNdjson: ndjson,
      paths: { sidecar: sidecarPath(runId), log: logPath(runId) },
    },
    consoleErrors,
  );
} catch (error) {
  finish({ ok: false, task: "7.3", error: String(error?.stack ?? error) }, consoleErrors);
} finally {
  await browser.close();
}
