/**
 * Live-run continuity across surface moves and tab switches
 * (add-agent-notebook-mvp, task 10.2 — surface-zones delta "A moved
 * notebook keeps streaming").
 *
 * Real backend + the keyless dsh-headless-named replay engine (~11s paced NDJSON
 * run): start a run, move its tab mid-stream between hosts and switch it
 * behind another tab, and assert the output KEEPS GROWING in place, the
 * pane is never remounted, the model never resets (sessionId chip stable,
 * badge streaming→done), and the server-side log grew throughout (GET
 * /api/agent/runs/:id logLen — run survival independent of watchers).
 * Final logLen equals the fixture byte size exactly: verbatim pipeline.
 */
import { test, expect, request } from '@playwright/test';
import { stat } from 'node:fs/promises';
import path from 'node:path';

import { createSession, waitForTerminalConnected } from './helpers';
import {
  agentDoc,
  appUrl,
  moveNotebookTab,
  notebookPane,
  notebookTab,
  openNotebookFromFiles,
  removeWorkspaceDir,
  seedWorkspaceFile,
  terminalTab,
  workspaceAbs,
} from './notebook-helpers';

test.setTimeout(90_000);

const WORK = 'e2e-notebooks-run';
const LIVE = `${WORK}/live.md`;
const FIXTURE = 'e2e/fixtures/notebook-run.ndjson';

test.beforeAll(async () => {
  await removeWorkspaceDir(WORK);
  await seedWorkspaceFile(
    LIVE,
    agentDoc('list files, then reply ok', { cwd: workspaceAbs(), engine: 'dsh-headless' }),
  );
});

test.afterAll(async () => {
  await removeWorkspaceDir(WORK);
  const ctx = await request.newContext({ baseURL: 'http://localhost:9210' });
  const list = await ctx.get('/api/sessions?pageSize=100&pageNumber=1').catch(() => null);
  if (list?.ok()) {
    const body = (await list.json()) as { sessions?: { name: string }[] };
    for (const session of body.sessions ?? []) {
      if (session.name.startsWith('nb-live')) {
        await ctx.delete(`/api/sessions/${encodeURIComponent(session.name)}`).catch(() => undefined);
      }
    }
  }
  await ctx.dispose();
});

test('a live run keeps streaming across a host move and a tab-behind switch', async ({ page }) => {
  await page.goto(appUrl(page));

  // A center terminal FIRST: the mixed strip target and the "behind" tab.
  // (Created before the run so the mid-run phase is pure moving/switching.)
  await createSession(page, 'nb-live-behind');
  await waitForTerminalConnected(page);

  // Open the run notebook; the doc's frontmatter engine is the replay engine.
  await openNotebookFromFiles(page, [WORK], 'live.md');
  const pane = notebookPane(page, LIVE);
  await expect(pane.locator('section[data-state="ready"]')).toBeVisible({ timeout: 15_000 });
  await expect(page.getByLabel('engine')).toHaveValue('dsh-headless');

  // Start the run.
  await pane.getByRole('button', { name: 'Run' }).click();
  const badge = pane.locator('.xk-status-badge');
  await expect(badge).toHaveAttribute('data-status', 'running', { timeout: 15_000 });
  const streaming = pane.getByRole('region', { name: 'streaming run output' });
  await expect(streaming).toBeVisible({ timeout: 15_000 });
  // The run-start event wrote the session id back to the cell (design D6).
  const chip = pane.locator('.xk-session-ref');
  await expect(chip).toHaveAttribute('data-session-id', 'session-e2e-notebook-1', {
    timeout: 15_000,
  });

  // Server-side run id + first logLen sample.
  let runId = '';
  await expect
    .poll(
      async () => {
        const res = await page.request.get('/api/agent/runs');
        const body = (await res.json()) as {
          runs?: { id: string; engine: string; state: string }[];
        };
        const run = (body.runs ?? []).find(
          (entry) => entry.engine === 'dsh-headless' && entry.state === 'running',
        );
        runId = run?.id ?? '';
        return runId !== '';
      },
      { timeout: 15_000, message: 'server lists the running replay-engine run' },
    )
    .toBe(true);

  const detail = async (): Promise<{ state: string; logLen: number; exitCode: number | null }> => {
    const res = await page.request.get(`/api/agent/runs/${runId}`);
    return (await res.json()) as { state: string; logLen: number; exitCode: number | null };
  };
  const logBefore = (await detail()).logLen;

  const streamLength = async (): Promise<number> =>
    ((await streaming.textContent().catch(() => null)) ?? '').length;
  const lengthBeforeMove = await streamLength();
  expect(lengthBeforeMove).toBeGreaterThan(0);

  // Stamp the pane: the move must carry the SAME element (no remount).
  const paneSel = `.ttyd-pane[data-pane-surface="notebook"][data-pane-id="${LIVE}"]`;
  await page.evaluate((selector) => {
    const element = document.querySelector(selector) as HTMLElement & { __e2e?: string };
    if (!element) throw new Error(`no pane for ${selector}`);
    element.__e2e = 'streaming-alive';
  }, paneSel);

  // --- MID-RUN HOST MOVE (right zone → center) ---
  await expect(badge).toHaveAttribute('data-status', 'running');
  await moveNotebookTab(page, 'right', LIVE, 'Move to center');
  await expect(notebookTab(page, 'center', LIVE)).toBeVisible({ timeout: 8_000 });
  await expect(pane).toHaveAttribute('data-pane-visible', 'true');
  // Output GROWS after the move — streaming continued in place.
  await expect
    .poll(streamLength, { timeout: 15_000, message: 'output grows after the host move' })
    .toBeGreaterThan(lengthBeforeMove);
  const stampAfterMove = await page.evaluate((selector) => {
    const element = document.querySelector(selector) as HTMLElement & { __e2e?: string } | null;
    return element?.__e2e ?? null;
  }, paneSel);
  expect(stampAfterMove).toBe('streaming-alive');

  // Server-side proof the log kept growing through the move window.
  const logAfterMove = (await detail()).logLen;
  expect(logAfterMove).toBeGreaterThan(logBefore);

  // --- TAB-BEHIND SWITCH (terminal tab over the notebook, then back) ---
  const lengthBeforeBehind = await streamLength();
  await terminalTab(page, 'center', 'nb-live-behind').click();
  await expect(notebookTab(page, 'center', LIVE)).toHaveAttribute('aria-selected', 'false');
  await expect(terminalTab(page, 'center', 'nb-live-behind')).toHaveAttribute(
    'aria-selected',
    'true',
  );
  // The hidden notebook pane stays mounted; the server log keeps growing
  // while nothing is visible (run survival independent of the shown tab).
  await page.waitForTimeout(2_000);
  const logWhileBehind = (await detail()).logLen;
  expect(logWhileBehind).toBeGreaterThan(logAfterMove);
  await notebookTab(page, 'center', LIVE).click();
  await expect(notebookTab(page, 'center', LIVE)).toHaveAttribute('aria-selected', 'true');
  await expect(pane).toHaveAttribute('data-pane-visible', 'true');
  // ...and the cell shows the newer output after switching back.
  await expect
    .poll(streamLength, { timeout: 15_000, message: 'output grows after switching back' })
    .toBeGreaterThan(lengthBeforeBehind);
  const stampAfterSwitch = await page.evaluate((selector) => {
    const element = document.querySelector(selector) as HTMLElement & { __e2e?: string } | null;
    return element?.__e2e ?? null;
  }, paneSel);
  expect(stampAfterSwitch).toBe('streaming-alive');

  // --- COMPLETION: no model reset anywhere along the way ---
  await expect(badge).toHaveAttribute('data-status', 'done', { timeout: 30_000 });
  await expect(chip).toHaveAttribute('data-session-id', 'session-e2e-notebook-1');
  // The streaming draft was finalized into its own markdown cell below.
  await expect(
    pane.locator('section[data-mode="finalized"]').first(),
  ).toBeVisible({ timeout: 15_000 });

  // Server: exited 0, and the log equals the fixture bytes EXACTLY — the
  // whole browser→server→engine→log pipeline is verbatim.
  await expect
    .poll(async () => (await detail()).state, { timeout: 15_000 })
    .toBe('exited');
  const final = await detail();
  expect(final.exitCode).toBe(0);
  const fixtureSize = (await stat(path.join(workspaceAbs(), FIXTURE))).size;
  expect(final.logLen).toBe(fixtureSize);
});
