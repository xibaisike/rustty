import { expect, test, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createSession, waitForTerminalConnected } from './helpers';

test.setTimeout(60_000);

// Fresh server-side session list per test (same convention as the info tests).
test.beforeEach(async ({ request }) => {
  const res = await request.get('/api/sessions?pageSize=100&pageNumber=1');
  if (res.ok()) {
    const data = await res.json();
    for (const s of data.sessions || []) {
      await request.delete(`/api/sessions/${encodeURIComponent(s.name)}`);
    }
  }
});

const here = path.dirname(fileURLToPath(import.meta.url));
const repoDir = path.resolve(here, '.e2e-rail-badge/repo');

test.beforeAll(async () => {
  await rm(path.resolve(here, '.e2e-rail-badge'), { recursive: true, force: true });
  await mkdir(repoDir, { recursive: true });
  await writeFile(path.join(repoDir, 'file.txt'), 'change\n');
  execFileSync('git', ['init', '-q', repoDir]);
});

test.afterAll(async () => {
  await rm(path.resolve(here, '.e2e-rail-badge'), { recursive: true, force: true });
});

const rail = (page: Page) => page.getByRole('navigation', { name: 'Panel surfaces' });
const railItem = (page: Page, name: string | RegExp) =>
  rail(page).getByRole('toolbar').getByRole('button', { name });

/** Type into the visible session terminal. */
async function typeInVisibleTerminal(page: Page, text: string) {
  await page.locator('.xterm-screen:visible').click();
  await page.keyboard.type(text);
}

async function driveCwd(page: Page, dir: string) {
  await typeInVisibleTerminal(page, `cd ${dir}`);
  await page.keyboard.press('Enter');
  await typeInVisibleTerminal(page, `printf '\\033]7;file://${dir}\\a'`);
  await page.keyboard.press('Enter');
}

test.describe('Context rail (port-context-panel-rail)', () => {
  test('the rail presents panels with descriptions on hover', async ({ page }) => {
    await page.goto('/?mode=session&rendererType=dom');

    await expect(rail(page)).toBeVisible();
    for (const name of ['Info', 'Files', 'Search', 'Git']) {
      await expect(railItem(page, name)).toBeVisible();
    }

    // Tonal active state: the default panel (Info) is pressed with the
    // accent-tone fill class and carries no border indicator.
    const info = railItem(page, 'Info');
    await expect(info).toHaveAttribute('aria-pressed', 'true');
    await expect(info).toHaveClass(/ttyd-context-rail__item--active/);
    await expect(info).toHaveCSS('border-left-width', '0px');

    // Hover reveals the two-line tooltip (label + description), opening
    // toward the workspace.
    await railItem(page, 'Git').hover();
    const tip = page.locator('[data-slot="tooltip-content"]');
    await expect(tip).toBeVisible();
    await expect(tip).toContainText('Git');
    await expect(tip).toContainText('Review and manage uncommitted changes.');
  });

  test('the git badge counts changed files and suppresses under the Info panel', async ({ page }) => {
    await page.goto('/?mode=session&rendererType=dom');
    await createSession(page, 'rail-badge-a');
    await page.getByRole('button', { name: 'rail-badge-a', exact: true }).click();
    await waitForTerminalConnected(page);

    await driveCwd(page, repoDir);

    // Move the right rail off Info so the badge is allowed to show at all.
    await railItem(page, 'Files').click();

    // The rail subscribes on its own: the accessible name grows the count
    // and the chip renders it.
    await expect
      .poll(
        () => railItem(page, /^Git/).getAttribute('aria-label'),
        { timeout: 15_000, message: 'expected the git rail icon to report one changed file' },
      )
      .toMatch(/^Git, 1 changed file/);
    await expect(rail(page).locator('.ttyd-context-rail__badge')).toHaveText('1');

    // Back to Info — the same count is on screen there, so the chip and the
    // count in the name retreat ("two live counts for one fact").
    await railItem(page, 'Info').click();
    await expect(rail(page).locator('.ttyd-context-rail__badge')).toHaveCount(0);
    await expect(railItem(page, 'Git')).toBeVisible();
  });

  test('dragging a rail icon reorders the rail across reload', async ({ page }) => {
    await page.goto('/?mode=session&rendererType=dom');
    await expect(railItem(page, 'Info')).toBeVisible();

    const box = await railItem(page, 'Info').boundingBox();
    const target = await railItem(page, 'Search').boundingBox();
    expect(box && target).toBeTruthy();
    await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2);
    await page.mouse.down();
    // Cross the 8px activation distance, then drop over the third icon.
    await page.mouse.move(box!.x + box!.width / 2, box!.y + 20, { steps: 4 });
    await page.mouse.move(target!.x + target!.width / 2, target!.y + target!.height / 2, {
      steps: 12,
    });
    await page.mouse.up();

    const order = async () =>
      rail(page)
        .locator('.ttyd-context-rail__item')
        .evaluateAll((els) => els.map((e) => e.getAttribute('aria-label')));
    await expect(order()).resolves.toEqual(['Files', 'Search', 'Info', 'Git']);

    await page.reload();
    await expect(railItem(page, 'Files')).toBeVisible();
    expect(await order()).toEqual(['Files', 'Search', 'Info', 'Git']);
  });

  test('the configure dialog hides panels, digits follow, and state survives reload', async ({ page }) => {
    await page.goto('/?mode=session&rendererType=dom');

    await rail(page).getByRole('button', { name: 'Configure panels' }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole('checkbox', { name: 'Info' })).toBeVisible();
    await expect(dialog.getByRole('checkbox', { name: 'Git' })).toBeVisible();

    // Hide Search.
    await dialog.getByRole('checkbox', { name: 'Search' }).click();
    await expect(railItem(page, 'Search')).toHaveCount(0);

    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);

    // Visible order is [Info, Files, Git]: digit 3 lands on Git, not Search.
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+3' : 'Control+3');
    await expect(page.getByRole('region', { name: 'Git', exact: true })).toBeVisible();

    // Hidden state survives a reload.
    await page.reload();
    await expect(railItem(page, 'Search')).toHaveCount(0);

    // Show all restores the full rail.
    await rail(page).getByRole('button', { name: 'Configure panels' }).click();
    await dialog.getByRole('button', { name: 'Show all' }).click();
    await expect(railItem(page, 'Search')).toBeVisible();
  });

  test('holding Ctrl/Cmd reveals order numbers; the digit chord never reaches the PTY', async ({ page }) => {
    await page.goto('/?mode=session&rendererType=dom');

    // Count data-plane WS frames (xterm writes input as binary frames;
    // JSON control frames like resize are ignored).
    await page.evaluate(() => {
      const w = window as unknown as { __inputFrames: number };
      w.__inputFrames = 0;
      const origSend = WebSocket.prototype.send;
      WebSocket.prototype.send = function (data: unknown) {
        if (
          String(this.url).includes('/ws') &&
          (data instanceof ArrayBuffer || ArrayBuffer.isView(data as object))
        ) {
          w.__inputFrames += 1;
        }
        return (origSend as (d: unknown) => void).call(this, data);
      };
    });

    await createSession(page, 'rail-pty-safe');
    await page.getByRole('button', { name: 'rail-pty-safe', exact: true }).click();
    await waitForTerminalConnected(page);

    // Focus the terminal itself.
    await page.locator('.xterm-screen:visible').click();
    await page.waitForTimeout(300);
    const baseline = await page.evaluate(() => (window as unknown as { __inputFrames: number }).__inputFrames);

    // Hold the modifier → order chips appear on the rail.
    await page.keyboard.down(process.platform === 'darwin' ? 'Meta' : 'Control');
    await expect(rail(page).locator('.ttyd-context-rail__number').first()).toBeVisible({
      timeout: 2_000,
    });
    await expect(rail(page).locator('.ttyd-context-rail__number')).toHaveText(['1', '2', '3', '4']);

    // Digit press switches the panel and consumes the reveal.
    await page.keyboard.press('2');
    await expect(page.getByRole('tree', { name: 'Workspace files' })).toBeVisible();
    await expect(rail(page).locator('.ttyd-context-rail__number')).toHaveCount(0);
    await page.keyboard.up(process.platform === 'darwin' ? 'Meta' : 'Control');

    // No chord bytes were written to the PTY.
    await page.waitForTimeout(300);
    const after = await page.evaluate(() => (window as unknown as { __inputFrames: number }).__inputFrames);
    expect(after).toBe(baseline);
  });
});
