import { test, expect, type Page } from '@playwright/test';
import { writeFileSync, readFileSync, existsSync } from 'node:fs';
import path from 'node:path';

// Real monaco end-to-end against the kit editor surface (the e2e serving
// pipeline copies the artifact; the seam lazy-loads it through
// document.baseURI). Covers the kit spec scenarios jsdom cannot: real AMD
// load, real typing, the save chord, and the etag conflict roundtrip.
const SCRATCH_REL = 'fixtures/editor-scratch.txt';
const SCRATCH_ABS = path.resolve(import.meta.dirname, SCRATCH_REL);
const TSX_ABS = path.resolve(import.meta.dirname, 'fixtures/editor-scratch.ts');
const SEED = 'alpha\n';

test.describe('Monaco file editor', () => {
  test.beforeEach(async ({ page }) => {
    writeFileSync(SCRATCH_ABS, SEED, 'utf-8');
    await page.goto('/?mode=session&rendererType=dom');
    await page.getByRole('button', { name: 'Files' }).click();
    await expect(page.getByRole('tree', { name: 'Workspace files' })).toBeVisible();
  });

  async function openScratchFile(page: Page, name: string) {
    const tree = page.getByRole('tree', { name: 'Workspace files' });
    // The e2e root is the app package; the scratch file lives under e2e/fixtures.
    await tree.getByRole('treeitem', { name: 'e2e', exact: true }).click();
    await tree.getByRole('treeitem', { name: 'fixtures', exact: true }).click();
    await tree.getByRole('treeitem', { name: new RegExp('^' + name.replaceAll('.', '\\.')) }).click();
    // Editor surface mounts the real runtime (AMD → workers included).
    await expect(page.locator('.monaco-editor').first()).toBeVisible();
  }

  test('opens a file, types, saves with Ctrl+S, then reloads after a conflict', async ({ page }) => {
    test.setTimeout(30_000);
    await openScratchFile(page, 'editor-scratch.txt');
    await expect(page.locator('.view-lines').first()).toContainText('alpha');

    // Type: dirty indicator appears, save chord persists it. Monaco 0.57
    // takes input through a native EditContext host: click the view to focus
    // it, and use insertText (direct textupdate) for a committed edit.
    await page.locator('.monaco-editor .view-lines').first().click();
    await page.keyboard.press('Control+Home');
    await page.keyboard.insertText('x');
    await expect(page.locator('[aria-label="Unsaved changes"]')).toBeVisible();

    const saveRequest = page.waitForRequest(
      request => request.method() === 'PUT' && request.url().includes('/api/files/text'),
    );
    await page.keyboard.press('Control+s');
    await saveRequest;
    await expect(page.locator('[aria-label="Unsaved changes"]')).toHaveCount(0);
    expect(readFileSync(SCRATCH_ABS, 'utf-8')).toBe('xalpha\n');

    // Conflict: rewrite externally, edit in-editor, save → conflict bar.
    writeFileSync(SCRATCH_ABS, 'server-side\n', 'utf-8');
    await page.keyboard.insertText('y');
    await expect(page.locator('[aria-label="Unsaved changes"]')).toBeVisible();
    const [conflictResponse] = await Promise.all([
      page.waitForResponse(
        response => response.request().method() === 'PUT' && response.url().includes('/api/files/text'),
      ),
      page.getByRole('button', { name: 'Save' }).click(),
    ]);
    expect(conflictResponse.status()).toBe(409);
    await expect(page.getByText('File changed on the server.')).toBeVisible();

    // Reload path revives the surface from the server.
    await page.getByRole('button', { name: 'Reload' }).click();
    await expect(page.locator('.view-lines').first()).toContainText('server-side');
  });

  test('mounts the runtime for a .ts file without surfacing the kit error chrome', async ({ page }) => {
    test.setTimeout(20_000);
    writeFileSync(TSX_ABS, 'const x: number = 1;\n', 'utf-8');
    try {
      await openScratchFile(page, 'editor-scratch.ts');
      await expect(page.locator('.view-lines').first()).toContainText('const');
      // AMD error paths would surface as the kit error chrome.
      await expect(page.getByText('The editor could not be loaded')).toHaveCount(0);
      // The ts worker speaks via MonacoEnvironment's blob bootstrap: with the
      // artifact served under document.baseURI it must resolve — assert no
      // failed chunk/worker requests surfaced in the network log.
      const failures = await page.evaluate(() => window.performance.getEntries()
        .filter(entry => entry.name.includes('monaco/'))
        .filter(entry => {
          const status = (entry as PerformanceResourceTiming & { responseStatus?: number }).responseStatus;
          return typeof status === 'number' && status >= 400;
        })
        .length);
      expect(failures).toBe(0);
    } finally {
      if (existsSync(TSX_ABS)) writeFileSync(TSX_ABS, 'const x: number = 1;\n', 'utf-8');
    }
  });
});
