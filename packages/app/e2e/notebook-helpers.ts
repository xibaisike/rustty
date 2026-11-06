/**
 * Notebook e2e helpers (add-agent-notebook-mvp, tasks 10.1/10.2).
 *
 * The playwright webServer boots the REAL ttyd with
 * `--engines-config ./e2e/fixtures/notebook-engines.json` and `--file-root`
 * at this package dir, so seeded documents and engine spawns share one
 * absolute workspace root (`process.cwd()`, the file-explorer spec's
 * precedent). The e2e engine is registered AS "dsh-headless": it replays
 * DSH-contract NDJSON through a keyless /bin/sh pacer, and the client's
 * DshHeadlessAdapter (the only name in the controller's default adapter
 * registry) normalizes it — one name keeps both registries aligned.
 * Documents are hand-written in the codec's exact v0 shape
 * (src/persist/docCodec.ts) — the specs pin the FILE format, not a TS
 * helper's output.
 */
import { expect, type Page } from '@playwright/test';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

/** Absolute workspace root = server --file-root = run cwd (option ii ?ws=). */
export function workspaceAbs(): string {
  return process.cwd();
}

export function appUrl(page: Page): string {
  void page;
  return `/?mode=session&rendererType=dom&ws=${encodeURIComponent(workspaceAbs())}`;
}

/** A v0 notebook document with one agent cell (prompt fenced per codec). */
export function agentDoc(prompt: string, options: { cwd?: string; engine?: string } = {}): string {
  const cwdLine =
    options.cwd === undefined ? '' : `cwd: ${JSON.stringify(options.cwd)}\n`;
  return `---
ttyxNotebook: 0
engine: ${JSON.stringify(options.engine ?? 'dsh-headless')}
${cwdLine}cells:
  - id: "cell-1"
    kind: "agent"
---

<!-- ttyx:cell {"id":"cell-1","kind":"agent"} -->
~~~ttyx-prompt
${prompt}
~~~
`;
}

/** A v0 notebook document with one finalized-markdown cell. */
export function markdownDoc(markdown: string): string {
  return `---
ttyxNotebook: 0
engine: "dsh-headless"
cells:
  - id: "cell-1"
    kind: "markdown"
---

<!-- ttyx:cell {"id":"cell-1","kind":"markdown"} -->
${markdown}
`;
}

export async function seedWorkspaceFile(relPath: string, text: string): Promise<void> {
  const full = path.join(workspaceAbs(), relPath);
  await mkdir(path.dirname(full), { recursive: true });
  await writeFile(full, text, 'utf8');
}

export async function removeWorkspaceDir(relDir: string): Promise<void> {
  await rm(path.join(workspaceAbs(), relDir), { recursive: true, force: true });
}

// --- locators (dock DOM contract: HostTabsRow / SurfacePanes) ---

export const notebookTab = (page: Page, host: string, docPath: string) =>
  page.locator(`[data-zone-tabs="${host}"] [data-zone-tab="notebook::${docPath}"]`);

export const terminalTab = (page: Page, host: string, session: string) =>
  page.locator(`[data-zone-tabs="${host}"] [data-zone-tab="terminal::${session}"]`);

export const notebookPane = (page: Page, docPath: string) =>
  page.locator(`.ttyd-pane[data-pane-surface="notebook"][data-pane-id="${docPath}"]`);

// --- flows ---

export async function ensureFilesPanel(page: Page): Promise<void> {
  const tree = page.getByRole('tree', { name: 'Workspace files' });
  if (!(await tree.isVisible().catch(() => false))) {
    await page.getByRole('button', { name: 'Files' }).click();
  }
  await expect(tree).toBeVisible();
}

/**
 * Open `<dirs...>/<fileName>` as a notebook through the real UX: Files rail →
 * expand directories → right-click the row → "Open as notebook".
 *
 * Row targeting: the tree is a FLAT sibling row list with rows carrying
 * `aria-level` (depth+1), so a file row is scoped to the CHILDREN level of
 * the last expanded directory among its following siblings. That is exact
 * even when two directories hold same-basename files at different depths,
 * and it cannot race the children fetch: a child row exists only once
 * loaded, and same-level lookalikes (an uncle file) are filtered by level.
 */
export async function openNotebookFromFiles(
  page: Page,
  dirs: string[],
  fileName: string,
): Promise<void> {
  await ensureFilesPanel(page);
  const tree = page.getByRole('tree', { name: 'Workspace files' });
  let lastDirRow = null as ReturnType<typeof tree.locator> | null;
  for (const dir of dirs) {
    const row = tree.locator('[role="treeitem"]').filter({ hasText: dir }).first();
    await expect(row).toBeVisible({ timeout: 8000 });
    if ((await row.getAttribute('aria-expanded')) !== 'true') {
      await row.click();
      await expect(row).toHaveAttribute('aria-expanded', 'true', { timeout: 8000 });
    }
    lastDirRow = row;
  }
  const level = lastDirRow ? Number(await lastDirRow.getAttribute('aria-level')) + 1 : 1;
  const fileRow = lastDirRow
    ? lastDirRow
        .locator(`~ [role="treeitem"][aria-level="${level}"]`)
        .filter({ hasText: fileName })
        .first()
    : tree
        .locator(`[role="treeitem"][aria-level="${level}"]`)
        .filter({ hasText: fileName })
        .first();
  await expect(fileRow).toBeVisible({ timeout: 8000 });
  await fileRow.click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Open as notebook' }).click();
}

/** Right-click a notebook strip tab and use its host-move menu entry. */
export async function moveNotebookTab(
  page: Page,
  host: string,
  docPath: string,
  menuLabel: 'Move to center' | 'Move to left zone' | 'Move to right zone' | 'Move to bottom zone',
): Promise<void> {
  await notebookTab(page, host, docPath).click({ button: 'right' });
  await page.getByRole('menuitem', { name: menuLabel }).click();
}
