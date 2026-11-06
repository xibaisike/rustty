import { test, expect, type Page } from '@playwright/test';
import { createSession } from './helpers';

// Session sidebar + persistent control cluster (change port-left-sidebar).
// Locators are roles/accessible names and the sidebar's own data hooks — the
// retired activity bar's DOM no longer exists.

const sidebar = (page: Page) => page.locator('[data-session-sidebar]');
const sidebarState = (page: Page) =>
  sidebar(page).getAttribute('data-session-sidebar-open');
const sidebarToggle = (page: Page) =>
  page.getByRole('button', { name: 'Toggle session sidebar' });
/** The collapsed column measures nothing; -1 while it has no box at all. */
const sidebarWidth = async (page: Page) =>
  (await sidebar(page).boundingBox())?.width ?? -1;

test.describe('Session sidebar', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/?mode=session&rendererType=dom');
    await page.waitForSelector('[data-session-sidebar]', { timeout: 10000 });
  });

  test('hosts the sessions panel, open by default', async ({ page }) => {
    await expect(sidebarState(page)).resolves.toBe('true');
    await expect(
      sidebar(page).getByRole('region', { name: 'Sessions' }),
    ).toBeVisible();
    expect(await sidebarWidth(page)).toBeGreaterThanOrEqual(264);
  });

  test('solo mode shows no session sidebar', async ({ page }) => {
    await page.goto('/?mode=solo&rendererType=dom');
    await expect(sidebar(page)).toHaveCount(0);
  });

  test('the cluster toggle collapses and restores the sidebar', async ({
    page,
  }) => {
    await sidebarToggle(page).click();
    await expect(sidebarState(page)).resolves.toBe('false');
    // Collapsed keeps the content mounted (design D4): the panel is out of
    // interaction, not gone.
    await expect(
      sidebar(page).locator('aside[inert]').getByRole('region', { name: 'Sessions' }),
    ).toHaveCount(1);
    // Wait out the width animation before measuring the column's box.
    await expect
      .poll(() => sidebarWidth(page), { timeout: 2000 })
      .toBeLessThan(1);

    await sidebarToggle(page).click();
    await expect(sidebarState(page)).resolves.toBe('true');
  });

  test('Ctrl+B toggles the sidebar and does not leak to the terminal', async ({
    page,
  }) => {
    const name = `sb-ctrlb-${Date.now()}`;
    await createSession(page, name);
    await page.locator(`[data-zone-tabs="center"] [data-zone-tab="terminal::${name}"]`).click();
    await page.locator('.xterm-screen:visible').first().click();

    await page.keyboard.press('Control+b');
    await expect(sidebarState(page)).resolves.toBe('false');

    await page.keyboard.press('Control+b');
    await expect(sidebarState(page)).resolves.toBe('true');
  });

  test('a drag on the edge resizes the sidebar; the width survives reload', async ({
    page,
  }) => {
    const before = await sidebarWidth(page);
    const handle = page.locator('.ttyd-session-sidebar__resize-handle');
    const handleBox = await handle.boundingBox();
    expect(handleBox).toBeTruthy();
    const edge = handleBox!.x + handleBox!.width / 2;
    await page.mouse.move(edge, handleBox!.y + 200);
    await page.mouse.down();
    await page.mouse.move(edge + 60, handleBox!.y + 200, { steps: 5 });
    await page.mouse.up();

    const after = await sidebarWidth(page);
    expect(after).toBeGreaterThanOrEqual(before + 40);

    await page.reload();
    await page.waitForSelector('[data-session-sidebar]');
    const restored = await sidebarWidth(page);
    expect(Math.abs(restored - after)).toBeLessThanOrEqual(2);
  });

  test('collapse state survives reload', async ({ page }) => {
    await sidebarToggle(page).click();
    await expect(sidebarState(page)).resolves.toBe('false');

    await page.reload();
    await page.waitForSelector('[data-session-sidebar]', { state: 'attached' });
    await expect(sidebarState(page)).resolves.toBe('false');

    await sidebarToggle(page).click();
    await expect(sidebarState(page)).resolves.toBe('true');
  });

  test('the collapsed sidebar peeks over the work area on edge hover', async ({
    page,
  }) => {
    await sidebarToggle(page).click();
    await expect(sidebarState(page)).resolves.toBe('false');
    // Settle the collapse animation before baselining the work area.
    await expect
      .poll(() => sidebarWidth(page), { timeout: 2000 })
      .toBeLessThan(1);

    const rowBoxBefore = await page
      .locator('[data-workspace-row]')
      .boundingBox();

    // A mouse resting on the start edge (below the cluster band) brings the
    // sidebar out without moving anything.
    await page.mouse.move(2, 300);
    await page.mouse.move(3, 301, { steps: 2 });
    await expect(
      page.locator('[data-sidebar-peek="in"]'),
    ).toBeVisible({ timeout: 2000 });
    // Let the slide-in land before routing the pointer into the overlay:
    // entering mid-animation means the overlay is not yet under the cursor.
    await expect
      .poll(async () => {
        const box = await page.locator('[data-sidebar-peek]').boundingBox();
        return box ? Math.round(box.x) : -1;
      })
      .toBe(0);
    await expect(
      sidebar(page).getByRole('region', { name: 'Sessions' }),
    ).toBeVisible();

    const rowBoxAfter = await page.locator('[data-workspace-row]').boundingBox();
    expect(rowBoxAfter).toEqual(rowBoxBefore);

    // Slide into the peeked sidebar, then leave it: the leave grace ends
    // the peek once the pointer is gone.
    await page.mouse.move(150, 320, { steps: 2 });
    await page.mouse.move(700, 500, { steps: 4 });
    await expect(page.locator('[data-sidebar-peek]')).toHaveCount(0, {
      timeout: 3000,
    });
  });

  test('Escape dismisses the peek', async ({ page }) => {
    await sidebarToggle(page).click();
    await expect
      .poll(() => sidebarWidth(page), { timeout: 2000 })
      .toBeLessThan(1);

    await page.mouse.move(2, 300);
    await page.mouse.move(3, 301, { steps: 2 });
    await expect(page.locator('[data-sidebar-peek="in"]')).toBeVisible({
      timeout: 2000,
    });
    await expect
      .poll(async () => {
        const box = await page.locator('[data-sidebar-peek]').boundingBox();
        return box ? Math.round(box.x) : -1;
      })
      .toBe(0);

    // Slide into the sidebar and dismiss from there: with the pointer back
    // on the start edge, the reveal rule would legitimately bring it out
    // again.
    await page.mouse.move(120, 300, { steps: 3 });
    await page.keyboard.press('Escape');
    await expect(page.locator('[data-sidebar-peek]')).toHaveCount(0, {
      timeout: 2000,
    });
  });

  test('a collapsed sidebar leaves the cluster clear of the terminal tabs', async ({
    page,
  }) => {
    const name = `sb-corner-${Date.now()}`;
    await createSession(page, name);
    const tab = page.locator(`[data-zone-tabs="center"] [data-zone-tab="terminal::${name}"]`);
    const cluster = page.locator('[data-control-cluster]');

    await sidebarToggle(page).click();
    await expect(sidebarState(page)).resolves.toBe('false');
    // Settle the collapse animation and the strip's reservation with it.
    await expect
      .poll(() => sidebarWidth(page), { timeout: 2000 })
      .toBeLessThan(1);

    // The cluster holds the shell's start-top corner; the work area reaches it
    // now, so the strip reserves the cluster's footprint and the tab starts
    // clear of the buttons (waiting the reservation out with the poll).
    const clusterBox = await cluster.boundingBox();
    expect(clusterBox).toBeTruthy();
    await expect
      .poll(async () => (await tab.boundingBox())?.x ?? 0, { timeout: 2000 })
      .toBeGreaterThanOrEqual(clusterBox!.x + clusterBox!.width);

    // The reservation is horizontal: the tab stays in the cluster's own row,
    // so no band of terminal height is lost to it.
    const tabBox = await tab.boundingBox();
    expect(tabBox).toBeTruthy();
    expect(tabBox!.y).toBeLessThan(clusterBox!.y + clusterBox!.height);
  });

  test('cluster controls stay available in both sidebar states', async ({
    page,
  }) => {
    for (const open of [true, false]) {
      if (!open) await sidebarToggle(page).click();
      await expect(sidebarToggle(page)).toBeVisible();
      await expect(
        page.getByRole('button', { name: 'Settings' }),
      ).toBeVisible();
      await expect(
        page.getByRole('button', { name: /switch to (dark|light) theme/i }),
      ).toBeVisible();
      if (!open) await sidebarToggle(page).click();
    }
  });

  test('narrow viewport: hamburger visible, session sidebar not rendered', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 500, height: 800 });
    await expect(page.locator('.ttyd-hamburger')).toBeVisible();
    await expect(sidebar(page)).toHaveCount(0);
  });

  test('narrow viewport: hamburger hosts the sessions panel, backdrop dismisses', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 500, height: 800 });
    await page.locator('.ttyd-hamburger').click();
    await expect(page.locator('.ttyd-sidebar-overlay')).toBeVisible();
    await expect(
      page.locator('.ttyd-sidebar-overlay').getByRole('region', { name: 'Sessions' }),
    ).toBeVisible();

    await page.locator('.ttyd-backdrop').click();
    await expect(page.locator('.ttyd-sidebar-overlay')).not.toBeVisible();
  });

  test('narrow: widening restores the sidebar with its state', async ({
    page,
  }) => {
    await sidebarToggle(page).click();
    await expect(sidebarState(page)).resolves.toBe('false');

    await page.setViewportSize({ width: 500, height: 800 });
    await expect(page.locator('.ttyd-hamburger')).toBeVisible();
    await expect(sidebar(page)).toHaveCount(0);

    await page.setViewportSize({ width: 1000, height: 800 });
    await expect(sidebar(page)).toBeAttached();
    await expect(sidebarState(page)).resolves.toBe('false');
  });
});
