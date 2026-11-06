/**
 * Notebook dock integration (add-agent-notebook-mvp, task 10.1 — spec
 * deltas: surface-zones "Multi-instance surface tabs" / "Keep-alive zone
 * panes", terminal-workspace "Center terminal and tab strip").
 *
 * Real backend, real dock: two same-basename notebook documents open into
 * mixed strips (center + zone) with the shared folder-tail disambiguation,
 * a host move carries the SAME pane element (no remount), reload restores
 * the placement (persisted zone store + notebook tabs surviving sanitize),
 * and "New notebook" proves the cwd option-(ii) chain: ?ws= URL parameter →
 * document frontmatter → the ConfigBar Workspace field.
 */
import { test, expect, request } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { createSession, waitForTerminalConnected } from './helpers';
import {
  agentDoc,
  appUrl,
  ensureFilesPanel,
  markdownDoc,
  moveNotebookTab,
  notebookPane,
  notebookTab,
  openNotebookFromFiles,
  removeWorkspaceDir,
  seedWorkspaceFile,
  terminalTab,
  workspaceAbs,
} from './notebook-helpers';

test.setTimeout(60_000);

const WORK = 'e2e-notebooks-work';
const ALPHA = `${WORK}/alpha.md`;
const BETA = `${WORK}/beta.md`;
const NESTED_ALPHA = `${WORK}/nested/alpha.md`;

test.beforeAll(async () => {
  await removeWorkspaceDir(WORK);
  await seedWorkspaceFile(ALPHA, agentDoc('summarize the workspace', { cwd: workspaceAbs() }));
  await seedWorkspaceFile(BETA, agentDoc('second notebook prompt', { cwd: workspaceAbs() }));
  await seedWorkspaceFile(
    NESTED_ALPHA,
    markdownDoc('# Nested output\n\nhand-written finalized note.\n'),
  );
});

test.afterAll(async () => {
  await removeWorkspaceDir(WORK);
  // Tidy the sessions this spec created (server-side, cross-test hygiene).
  const ctx = await request.newContext({ baseURL: 'http://localhost:9210' });
  const list = await ctx.get('/api/sessions?pageSize=100&pageNumber=1').catch(() => null);
  if (list?.ok()) {
    const body = (await list.json()) as { sessions?: { name: string }[] };
    for (const session of body.sessions ?? []) {
      if (session.name.startsWith('nb-dock')) {
        await ctx.delete(`/api/sessions/${encodeURIComponent(session.name)}`).catch(() => undefined);
      }
    }
  }
  await ctx.dispose();
});

test.beforeEach(async ({ page }) => {
  await page.goto(appUrl(page));
});

test('two same-basename notebooks: mixed strips + folder-tail labels', async ({ page }) => {
  // A center terminal so the center strip is genuinely MIXED later.
  await createSession(page, 'nb-dock-mix');
  await waitForTerminalConnected(page);

  await openNotebookFromFiles(page, [WORK], 'alpha.md');
  await expect(notebookTab(page, 'right', ALPHA)).toBeVisible({ timeout: 10_000 });
  // The document really opened (agent cell prompt from the seeded doc).
  await expect(
    notebookPane(page, ALPHA).locator('section[data-state="ready"]'),
  ).toBeVisible({ timeout: 10_000 });

  await openNotebookFromFiles(page, [WORK, 'nested'], 'alpha.md');
  await expect(notebookTab(page, 'right', NESTED_ALPHA)).toBeVisible({ timeout: 10_000 });
  // Finalized markdown of the nested doc renders as real markdown.
  await expect(
    notebookPane(page, NESTED_ALPHA).getByRole('heading', { level: 1, name: 'Nested output' }),
  ).toBeVisible();

  // Shared label-disambiguation rule: same basename → folder tails.
  await expect(notebookTab(page, 'right', NESTED_ALPHA)).toContainText('nested/alpha.md');
  const rootTab = notebookTab(page, 'right', ALPHA);
  await expect(rootTab).toContainText('alpha.md');
  const rootLabel = (await rootTab.textContent()) ?? '';
  expect(rootLabel).not.toContain('nested/alpha.md');

  // Move the root notebook into the center: one strip, two surfaces.
  await moveNotebookTab(page, 'right', ALPHA, 'Move to center');
  const centerStrip = page.locator('[data-zone-tabs="center"]');
  await expect(notebookTab(page, 'center', ALPHA)).toBeVisible({ timeout: 8000 });
  await expect(terminalTab(page, 'center', 'nb-dock-mix')).toBeVisible();
  await expect(centerStrip.locator('[data-zone-tab]')).toHaveCount(2);
  // The moved notebook is what the center shows.
  await expect(notebookPane(page, ALPHA)).toHaveAttribute('data-pane-visible', 'true');
  // The right zone keeps the nested notebook tab.
  await expect(notebookTab(page, 'right', NESTED_ALPHA)).toBeVisible();
});

test('a host move carries the SAME pane element: no remount', async ({ page }) => {
  await openNotebookFromFiles(page, [WORK], 'beta.md');
  await expect(notebookTab(page, 'right', BETA)).toBeVisible({ timeout: 10_000 });
  const paneSel = `.ttyd-pane[data-pane-surface="notebook"][data-pane-id="${BETA}"]`;
  await expect(page.locator(`${paneSel} section[data-state="ready"]`)).toBeVisible({
    timeout: 10_000,
  });

  // Stamp a JS property on the pane DOM node: it survives if and only if the
  // element is carried (portalled), never if React remounted the pane.
  await page.evaluate((selector) => {
    const element = document.querySelector(selector) as HTMLElement & { __e2e?: string };
    if (!element) throw new Error(`no pane for ${selector}`);
    element.__e2e = 'alive-before-move';
  }, paneSel);

  await moveNotebookTab(page, 'right', BETA, 'Move to center');
  await expect(notebookTab(page, 'center', BETA)).toBeVisible({ timeout: 8000 });
  await expect(page.locator(paneSel)).toHaveAttribute('data-pane-visible', 'true');
  const stamp = await page.evaluate((selector) => {
    const element = document.querySelector(selector) as HTMLElement & { __e2e?: string } | null;
    return element?.__e2e ?? null;
  }, paneSel);
  expect(stamp).toBe('alive-before-move');
  // Still the opened document (ready state, not a reload flash).
  await expect(page.locator(`${paneSel} section[data-state="ready"]`)).toBeVisible();

  // And back again — the same element both ways.
  await moveNotebookTab(page, 'center', BETA, 'Move to right zone');
  await expect(notebookTab(page, 'right', BETA)).toBeVisible({ timeout: 8000 });
  const stamp2 = await page.evaluate((selector) => {
    const element = document.querySelector(selector) as HTMLElement & { __e2e?: string } | null;
    return element?.__e2e ?? null;
  }, paneSel);
  expect(stamp2).toBe('alive-before-move');
});

test('reload restores notebook tab placement and reopens the documents', async ({ page }) => {
  await createSession(page, 'nb-dock-reload');
  await waitForTerminalConnected(page);
  await openNotebookFromFiles(page, [WORK], 'alpha.md');
  await expect(notebookTab(page, 'right', ALPHA)).toBeVisible({ timeout: 10_000 });
  await moveNotebookTab(page, 'right', ALPHA, 'Move to center');
  await expect(notebookTab(page, 'center', ALPHA)).toBeVisible({ timeout: 8000 });

  await page.reload();

  // The persisted zone store rehydrates: the notebook tab is back in the
  // CENTER strip beside the (still-alive) terminal, and the document
  // reopened from the server through the surface loader.
  await expect(notebookTab(page, 'center', ALPHA)).toBeVisible({ timeout: 20_000 });
  await expect(terminalTab(page, 'center', 'nb-dock-reload')).toBeVisible({ timeout: 20_000 });
  await expect(
    notebookPane(page, ALPHA).locator('section[data-state="ready"]'),
  ).toBeVisible({ timeout: 20_000 });
  // The right zone did not adopt the notebook again.
  await expect(notebookTab(page, 'right', ALPHA)).toHaveCount(0);
});

test('New notebook seeds cwd from ?ws= into frontmatter and the ConfigBar field', async ({ page }) => {
  await ensureFilesPanel(page);
  const tree = page.getByRole('tree', { name: 'Workspace files' });
  // Select (and expand) the work dir so the new doc lands inside it.
  const dirRow = tree.locator('[role="treeitem"]').filter({ hasText: WORK }).first();
  await expect(dirRow).toBeVisible({ timeout: 8000 });
  await dirRow.click();
  await expect(dirRow).toHaveAttribute('aria-selected', 'true');

  await page.getByRole('button', { name: 'New notebook' }).click();

  const created = `${WORK}/untitled-notebook.md`;
  await expect(notebookTab(page, 'right', created)).toBeVisible({ timeout: 10_000 });
  await expect(
    notebookPane(page, created).locator('section[data-state="ready"]'),
  ).toBeVisible({ timeout: 10_000 });

  // Option (ii) end of the chain: the ConfigBar Workspace field shows the
  // ?ws= default that creation persisted into the frontmatter.
  const workspaceInput = page.getByLabel('workspace directory');
  await expect(workspaceInput).toHaveValue(workspaceAbs(), { timeout: 8000 });

  // Middle of the chain: the document on disk carries the frontmatter cwd.
  const onDisk = await readFile(path.join(workspaceAbs(), created), 'utf8');
  expect(onDisk).toContain(`cwd: ${JSON.stringify(workspaceAbs())}`);
  expect(onDisk).toContain('engine: "dsh-headless"');
  expect(onDisk).toContain('ttyxNotebook: 0');
});
