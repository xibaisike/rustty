import { expect, test, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createSession, typeInTerminal, waitForTerminalConnected } from './helpers';

test.setTimeout(60_000);

// Start each test from a clean server-side session list.
test.beforeEach(async ({ request }) => {
  const res = await request.get('/api/sessions?pageSize=100&pageNumber=1');
  if (res.ok()) {
    const data = await res.json();
    for (const s of data.sessions || []) {
      await request.delete(`/api/sessions/${encodeURIComponent(s.name)}`);
    }
  }
});

test.describe('Dual sidebar rails', () => {
  test('default placement resolves info on the right rail for a fresh profile', async ({ page }) => {
    await page.goto('/?mode=session&rendererType=dom');

    // Both sides are visible with their own content: the session sidebar
    // (left) and the context rail (right).
    await expect(page.locator('[data-session-sidebar]')).toBeVisible();
    await expect(page.getByRole('navigation', { name: 'Panel surfaces' })).toBeVisible();
    await expect(page.getByRole('region', { name: 'Sessions' })).toBeVisible();
    await expect(page.locator('[data-section="session"]')).toBeVisible();

    // Info is the right rail's fallback: no session yet => explicit placeholder.
    await expect(page.locator('[data-testid="info-no-session"]')).toBeVisible();

    // Right rail hosts info, files, search, git — in that order.
    const names = await page
      .locator('.ttyd-context-rail__item')
      .evaluateAll(els => els.map(e => e.getAttribute('aria-label')));
    expect(names).toEqual(['Info', 'Files', 'Search', 'Git']);
  });

  test('rails toggle independently via icons and keyboard', async ({ page }) => {
    const rail = page.getByRole('navigation', { name: 'Panel surfaces' });
    await page.goto('/?mode=session&rendererType=dom');
    await expect(page.locator('[data-section="session"]')).toBeVisible();

    // Collapsing the right rail leaves the left rail alone.
    await rail.getByRole('button', { name: 'Info' }).click();
    await expect(page.locator('[data-section="session"]')).toHaveCount(0);
    await expect(page.getByRole('region', { name: 'Sessions' })).toBeVisible();

    // Ctrl/Cmd+J toggles the right rail; Ctrl/Cmd+B toggles the left rail.
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+j' : 'Control+j');
    await expect(page.locator('[data-section="session"]')).toBeVisible();
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+b' : 'Control+b');
    await expect(page.getByRole('region', { name: 'Sessions' })).toHaveCount(0);
    await expect(page.locator('[data-section="session"]')).toBeVisible();
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+j' : 'Control+j');
    await expect(page.locator('[data-section="session"]')).toHaveCount(0);
    // Reopening restores the last-active panel (info) on that side.
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+j' : 'Control+j');
    await expect(page.locator('[data-section="session"]')).toBeVisible();
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+b' : 'Control+b');
    await expect(page.getByRole('region', { name: 'Sessions' })).toBeVisible();
  });

  test('per-side selection and collapse persist across reload', async ({ page }) => {
    await page.goto('/?mode=session&rendererType=dom');
    await expect(page.locator('[data-section="session"]')).toBeVisible();

    // Switch the right rail to Files and reload: selection persists per side.
    await page.getByRole('navigation', { name: 'Panel surfaces' }).getByRole('button', { name: 'Files' }).click();
    await expect(page.getByRole('tree', { name: 'Workspace files' })).toBeVisible();
    await expect(page.locator('[data-section="session"]')).toHaveCount(0);

    await page.reload();
    await expect(page.getByRole('tree', { name: 'Workspace files' })).toBeVisible();
    await expect(page.getByRole('region', { name: 'Sessions' })).toBeVisible();

    // Collapse the right rail and reload: collapse persists per side while the
    // left rail remains open.
    await page.getByRole('navigation', { name: 'Panel surfaces' }).getByRole('button', { name: 'Files' }).click();
    await expect(page.getByRole('tree', { name: 'Workspace files' })).toHaveCount(0);
    await page.reload();
    await expect(page.getByRole('tree', { name: 'Workspace files' })).toHaveCount(0);
    await expect(page.locator('[data-section="session"]')).toHaveCount(0);
    await expect(page.getByRole('region', { name: 'Sessions' })).toBeVisible();

    // Reopening restores the persisted last-active panel (files).
    await page.getByRole('navigation', { name: 'Panel surfaces' }).getByRole('button', { name: 'Files' }).click();
    await expect(page.getByRole('tree', { name: 'Workspace files' })).toBeVisible();

    // Legacy storage shape migrates into the left side only; the right
    // side's selection is the zone store's business now, persisted under
    // its own key.
    await page.evaluate(() => {
      window.localStorage.setItem('ttyd-sidebar-active', JSON.stringify('sessions'));
      window.localStorage.removeItem('ttyd-surface-zones');
    });
    await page.reload();
    await expect(page.getByRole('region', { name: 'Sessions' })).toBeVisible();
    await expect(page.locator('[data-section="session"]')).toBeVisible();
    // Fresh zone state: the default arrangement returns — the right zone
    // open on its default surface.
    await expect(page.getByRole('complementary', { name: 'Info zone' })).toBeVisible();
    const stored = await page.evaluate(() =>
      JSON.parse(window.localStorage.getItem('ttyd-sidebar-active') ?? 'null'),
    );
    expect(stored).toEqual({
      leftOpen: true,
      leftWidth: 280,
      rightOrder: [],
      rightHidden: [],
    });
  });

  test('narrow viewports collapse rails into an overlay dismissed by widening', async ({ page }) => {
    await page.setViewportSize({ width: 1024, height: 800 });
    await page.goto('/?mode=session&rendererType=dom');
    await expect(page.locator('[data-section="session"]')).toBeVisible();

    await page.setViewportSize({ width: 500, height: 800 });
    await expect(page.locator('[data-session-sidebar]')).toHaveCount(0);
    await expect(page.locator('.ttyd-sidebar-overlay')).toHaveCount(0);
    await expect(page.locator('.ttyd-hamburger')).toBeVisible();

    await page.locator('.ttyd-hamburger').click();
    await expect(page.locator('.ttyd-sidebar-overlay')).toBeVisible();
    await expect(page.locator('.ttyd-sidebar-overlay').getByRole('region', { name: 'Sessions' })).toBeVisible();

    await page.setViewportSize({ width: 1024, height: 800 });
    await expect(page.locator('.ttyd-sidebar-overlay')).toHaveCount(0);
    await expect(page.getByRole('region', { name: 'Sessions' })).toBeVisible();
    await expect(page.locator('[data-section="session"]')).toBeVisible();
  });
});

test.describe('Info panel acceptance', () => {
  // The backend git service is scoped to --file-root (the workspace), so the
  // dirty repo fixture lives under the app root; a plain /tmp directory
  // stands in for "outside any repository". One untracked file keeps the
  // change count deterministic.
  const here = path.dirname(fileURLToPath(import.meta.url));
  const repoDir = path.resolve(here, '.e2e-info-acc/repo');
  const plainDir = '/tmp/info-acc-plain';

  test.beforeAll(async () => {
    await rm(path.resolve(here, '.e2e-info-acc'), { recursive: true, force: true });
    await mkdir(repoDir, { recursive: true });
    await mkdir(plainDir, { recursive: true });
    await writeFile(path.join(repoDir, 'file.txt'), 'change\n');
    execFileSync('git', ['init', '-q', repoDir]);
  });

  test.afterAll(async () => {
    await rm(path.resolve(here, '.e2e-info-acc'), { recursive: true, force: true });
    await rm(plainDir, { recursive: true, force: true });
  });


  /** Type into whichever session terminal is currently visible. The shared
   * helpers bind `.first()`, which targets a hidden terminal once a second
   * session has been opened; and the xterm textarea never matches
   * `:visible`, so we focus by clicking the screen. */
  async function typeInVisibleTerminal(page: Page, text: string) {
    await page.locator('.xterm-screen:visible').click();
    await page.keyboard.type(text);
  }

  async function waitForVisibleTerminal(page: Page) {
    await expect(page.locator('.xterm-screen:visible')).toBeVisible({ timeout: 10_000 });
  }

  /**
   * Point the session's cwd at a real directory the shell enters, then emit
   * OSC 7 for the same path: shell-integration redraws report the real cwd
   * on hosts that have it, and the synthetic sequence covers hosts that do
   * not. Both sources agree, so the metadata cannot oscillate.
   */
  async function driveCwd(page: Page, dir: string) {
    await typeInVisibleTerminal(page, `cd ${dir}`);
    await page.keyboard.press('Enter');
    await typeInVisibleTerminal(page, `printf '\\033]7;file://${dir}\\a'`);
    await page.keyboard.press('Enter');
  }

  test('session info follows sessions across repo and non-repo directories', async ({ page }) => {
    // DOM renderer so terminal rows are queryable while typing cwd probes.
    await page.goto('/?mode=session&rendererType=dom');

    // Session A: a dirty repository. The spawned shell is reported by the
    // backend session-metadata frame as soon as the terminal attaches.
    await createSession(page, 'info-acc-a');
    await page.getByRole('button', { name: 'info-acc-a', exact: true }).click();
    await waitForTerminalConnected(page);

    await expect(page.locator('[data-testid="info-row-shell"]')).toContainText(/zsh|bash|sh|nu|fish/, {
      timeout: 10_000,
    });
    await expect(page.locator('[data-testid="info-row-cwd"]')).toContainText('packages/app', {
      timeout: 10_000,
    });

    await driveCwd(page, repoDir);

    await expect(page.locator('[data-testid="info-row-cwd"]')).toContainText('.e2e-info-acc/repo', {
      timeout: 10_000,
    });
    await expect(page.locator('[data-testid="info-row-branch"]')).toContainText(/main|master/, {
      timeout: 10_000,
    });
    await expect(page.locator('[data-testid="info-row-changes"]')).toContainText('1 changed', {
      timeout: 10_000,
    });

    // The copy affordance on the cwd row puts the path on the clipboard.
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.locator('[data-testid="info-row-cwd"]').click();
    await expect
      .poll(() => page.evaluate(() => navigator.clipboard.readText()))
      .toBe(repoDir);

    // Clicking the counts row opens the git changes view for the repository
    // without touching the left rail.
    await page.locator('[data-testid="info-row-changes"]').click();
    await expect(page.getByRole('region', { name: 'Git', exact: true })).toBeVisible({ timeout: 10_000 });
    await expect(page.getByRole('region', { name: 'Git', exact: true })).toContainText('file.txt', { timeout: 10_000 });
    await expect(page.getByRole('region', { name: 'Sessions' })).toBeVisible();
    await page.getByRole('navigation', { name: 'Panel surfaces' }).getByRole('button', { name: 'Info' }).click();

    // Session B: a directory outside any repository shows the explicit
    // not-a-repository state for branch and counts.
    await createSession(page, 'info-acc-b');
    await page.getByRole('button', { name: 'info-acc-b', exact: true }).click();
    await waitForVisibleTerminal(page);
    await driveCwd(page, plainDir);

    await expect(page.locator('[data-testid="info-row-cwd"]')).toContainText('/tmp/info-acc-plain', {
      timeout: 10_000,
    });
    await expect(page.locator('[data-testid="info-row-branch"]')).toContainText('Not a repository', {
      timeout: 10_000,
    });
    await expect(page.locator('[data-testid="info-row-changes"]')).toContainText('Not a repository', {
      timeout: 10_000,
    });

    // Switching back to session A restores its repository state in all rows.
    await page.getByRole('button', { name: 'info-acc-a', exact: true }).click();
    await expect(page.locator('[data-testid="info-row-cwd"]')).toContainText('.e2e-info-acc/repo', {
      timeout: 10_000,
    });
    await expect(page.locator('[data-testid="info-row-branch"]')).toContainText(/main|master/, {
      timeout: 10_000,
    });
    await expect(page.locator('[data-testid="info-row-changes"]')).toContainText('1 changed', {
      timeout: 10_000,
    });
  });
});
