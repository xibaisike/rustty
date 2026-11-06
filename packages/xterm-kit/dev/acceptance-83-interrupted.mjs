/**
 * Task 8.3 LIVE acceptance — interrupted-run recovery across a REAL server
 * restart. Two phases (the orchestrating shell restarts ttyd in between):
 *
 *   MODE=start  : fresh docs → start a real run → wait until the doc carries
 *                 the activeRunId binding and the run is streaming → record
 *                 {runId, cellId, sessionId} to dev/.acceptance-83-state.json
 *                 → close the browser (the run keeps executing server-side;
 *                 watcher-independence per PROTOCOL.md).
 *   [shell: kill ttyd, relaunch → run registry empty, engine child dies with it]
 *   MODE=verify : open the harness → doc binding + listRuns() → run GONE →
 *                 cell badge `interrupted` with the sessionId KEPT → click
 *                 Run → the re-run's engine session event carries the SAME
 *                 sessionId (--session-id resume path proven end to end) →
 *                 the re-run completes → evidence JSON.
 *
 * Usage: MODE=start|verify node dev/acceptance-83-interrupted.mjs
 */
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

import {
  chromium,
  cleanWorkspaceDocs,
  finish,
  openHarness,
  readDoc,
  startPreseededRun,
  waitForNode,
  waitForRunPhase,
  watchConsole,
} from "./acceptance-lib.mjs";

const STATE_PATH = join(fileURLToPath(new URL(".", import.meta.url)), ".acceptance-83-state.json");
const MODE = process.env.MODE ?? "start";

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage();
const consoleErrors = watchConsole(page);

try {
  if (MODE === "start") {
    cleanWorkspaceDocs();
    await openHarness(page);
    const { runId } = await startPreseededRun(page);
    await page.waitForFunction(
      `(() => {
        const run = window.__xkHarness.runs()[${JSON.stringify(runId)}];
        const sidecar = window.__xkHarness.sidecar(${JSON.stringify(runId)});
        return !!run && run.phase === "streaming" && run.eventCount >= 1 && !!sidecar && sidecar.persistedLength > 0;
      })()`,
      null,
      { timeout: 180_000, polling: 500 },
    );
    await waitForNode(() => readDoc().includes(`activeRunId: "${runId}"`), {
      timeoutMs: 30_000,
      label: "doc carries the active-run binding",
    });
    const sessionIds = await page.evaluate("window.__xkHarness.sessionIds()");
    const cellId = Object.keys(sessionIds)[0];
    const sessionId = sessionIds[cellId];
    if (!sessionId) {
      // run-start not applied yet: wait for the session write-back
      await page.waitForFunction(
        `Object.values(window.__xkHarness.sessionIds()).some(Boolean)`,
        null,
        { timeout: 60_000, polling: 500 },
      );
    }
    const state = {
      runId,
      cellId,
      sessionId: (await page.evaluate("window.__xkHarness.sessionIds()"))[cellId],
    };
    if (!state.sessionId) throw new Error("no sessionId written back before phase A end");
    writeFileSync(STATE_PATH, JSON.stringify(state, null, 2));
    console.log("PHASE_A_STATE " + JSON.stringify(state));
    finish({ ok: true, task: "8.3-phase-A", ...state }, consoleErrors);
  } else if (MODE === "verify") {
    if (!existsSync(STATE_PATH)) throw new Error("missing phase-A state file");
    const state = JSON.parse(readFileSync(STATE_PATH, "utf8"));
    await openHarness(page);

    // The run is GONE from the restarted server's registry → interrupted.
    await page.waitForFunction(
      `(() => {
        const recovery = window.__xkHarness.recovery;
        return !!recovery && !!recovery.outcomes;
      })()`,
      null,
      { timeout: 30_000, polling: 250 },
    );
    const recovery = await page.evaluate("window.__xkHarness.recovery");
    const outcome = recovery.outcomes?.find((entry) => entry.binding?.runId === state.runId);
    const badge = await page.locator(`.xk-status-badge[data-status="interrupted"]`).count();
    const sessionChip = await page
      .locator("[data-session-id]")
      .first()
      .getAttribute("data-session-id");

    // Re-run from the interrupted cell → resume path carries the sessionId.
    const agentCell = page.locator('section[data-cell-kind="agent"]').first();
    await agentCell.locator("button", { hasText: "Run" }).click();
    const newRunId = await page
      .waitForFunction(
        "(() => { const active = window.__xkHarness.activeRun(); return active ? active.runId : null; })()",
        null,
        { timeout: 60_000, polling: 200 },
      )
      .then((handle) => handle.jsonValue());
    // The engine's session event for the RESUMED run reports the SAME session.
    await page.waitForFunction(
      `Object.values(window.__xkHarness.sessionIds()).includes(${JSON.stringify(state.sessionId)})`,
      null,
      { timeout: 120_000, polling: 500 },
    );
    const resumedSession = (await page.evaluate("window.__xkHarness.sessionIds()"))[state.cellId];
    const run = await waitForRunPhase(page, newRunId, ["completed", "failed", "cancelled"], 300_000);
    rmSync(STATE_PATH);

    finish(
      {
        ok:
          outcome?.result === "interrupted" &&
          badge >= 1 &&
          sessionChip === state.sessionId &&
          resumedSession === state.sessionId &&
          newRunId !== state.runId &&
          run.phase === "completed" &&
          recovery.bindings.some((binding) => binding.runId === state.runId),
        task: "8.3-live-interrupted",
        phaseA: state,
        recovery,
        badgeCount: badge,
        sessionChip,
        resumedSession,
        newRunId,
        rerunPhase: run.phase,
      },
      consoleErrors,
    );
  } else {
    throw new Error(`unknown MODE=${MODE}`);
  }
} catch (error) {
  finish({ ok: false, task: `8.3-${MODE}`, error: String(error?.stack ?? error) }, consoleErrors);
} finally {
  await browser.close();
}
