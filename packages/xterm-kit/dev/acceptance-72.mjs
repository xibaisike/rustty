/**
 * Task 7.2 acceptance: a REAL run of "list files, then reply ok" through the
 * dev harness (browser → AgentChannel → ttyd server → dsh headless engine),
 * streaming into the markdown cell, finalizing, and the persisted sidecar
 * byte-identical to the server's run log.
 *
 * Usage: node dev/acceptance-72.mjs   (ttyd already running on :7999)
 */
import {
  BASE,
  chromium,
  cleanWorkspaceDocs,
  compareSidecarToLog,
  finish,
  listLogDir,
  openHarness,
  readDoc,
  sidecarIsCleanNdjson,
  sidecarPath,
  logPath,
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
  const { runId, prompt } = await startPreseededRun(page);
  if (prompt !== "list files, then reply ok") throw new Error(`unexpected preseeded prompt: ${prompt}`);

  // Live streaming evidence: the streaming region shows the agent header and grows.
  await page.waitForSelector('section[data-mode="streaming"] h1', { timeout: 120_000 });
  const headerDuringStream = await page
    .locator('section[data-mode="streaming"] h1')
    .first()
    .textContent();
  const midStream = await page.evaluate(
    `window.__xkHarness.sidecar(${JSON.stringify(runId)})`,
  );

  // Run to completion (real LLM + tools; generous timeout).
  const run = await waitForRunPhase(page, runId, ["completed", "failed", "cancelled"]);
  if (run.phase !== "completed") throw new Error(`run ended ${run.phase}: ${JSON.stringify(run)}`);

  // Finalized markdown cell present with the status footer.
  await page.waitForSelector('section[data-mode="finalized"]', { timeout: 30_000 });
  const finalizedText = await page
    .locator('section[data-mode="finalized"]')
    .first()
    .textContent();
  const doneBadge = await page.locator('.xk-status-badge[data-status="done"]').count();

  // Sidecar fully flushed (controller flushes on exit; poll to be safe).
  await page.waitForFunction(
    `(() => { const s = window.__xkHarness.sidecar(${JSON.stringify(runId)}); return !!s && s.pendingLength === 0 && s.persistedLength === s.receivedLength && s.persistedLength > 0; })()`,
    null,
    { timeout: 30_000, polling: 500 },
  );
  const finalSidecar = await page.evaluate(
    `window.__xkHarness.sidecar(${JSON.stringify(runId)})`,
  );

  // THE 7.2 check: sidecar file === server log, byte for byte.
  const comparison = compareSidecarToLog(runId);
  const ndjson = sidecarIsCleanNdjson(runId);

  // Task 8.1 rides along: the auto-save lands the finalized output in
  // notebook.md and clears the activeRunId binding.
  await waitForNode(
    () => readDoc().includes("run: completed") && !readDoc().includes("activeRunId"),
    { timeoutMs: 30_000, label: "doc auto-saved with finalized output, binding cleared" },
  );
  const docText = readDoc();
  const docSaved =
    docText.includes("run: completed") &&
    !docText.includes("activeRunId") &&
    docText.includes('keyRef: "DEEPSEEK_API_KEY"') &&
    docText.includes("list files, then reply ok");

  finish(
    {
      ok:
        comparison.identical === true &&
        run.phase === "completed" &&
        doneBadge >= 1 &&
        /run: completed · engine: dsh-headless 0\.2\.1-rc\.2 · session: session-/.test(finalizedText ?? "") &&
        ndjson.toolCalls >= 1 &&
        ndjson.toolCalls === run.toolBlocks && // sidecar lines == model blocks (no gap/dup in the model path)
        finalSidecar.persistedLength === comparison.logBytes &&
        docSaved === true,
      task: "7.2",
      base: BASE,
      runId,
      prompt,
      headerDuringStream,
      midStreamSidecar: midStream,
      runSummary: run,
      finalSidecar,
      finalizedFooterOk: /run: completed/.test(finalizedText ?? ""),
      finalizedHasSession: /session: session-[0-9a-f-]{36}/.test(finalizedText ?? ""),
      byteComparison: comparison,
      sidecarNdjson: ndjson,
      paths: { sidecar: sidecarPath(runId), log: logPath(runId) },
      logDir: listLogDir(),
    },
    consoleErrors,
  );
} catch (error) {
  finish({ ok: false, task: "7.2", error: String(error?.stack ?? error) }, consoleErrors);
} finally {
  await browser.close();
}
