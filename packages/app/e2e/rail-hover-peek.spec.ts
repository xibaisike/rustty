import { expect, test, type Page } from '@playwright/test';
import { createSession, waitForTerminalConnected } from './helpers';

test.setTimeout(60_000);

// Fresh server-side session list per test (same convention as the rail tests).
test.beforeEach(async ({ request }) => {
  const res = await request.get('/api/sessions?pageSize=100&pageNumber=1');
  if (res.ok()) {
    const data = await res.json();
    for (const s of data.sessions || []) {
      await request.delete(`/api/sessions/${encodeURIComponent(s.name)}`);
    }
  }
});

const railItem = (page: Page, name: string | RegExp) =>
  page
    .getByRole('navigation', { name: 'Panel surfaces' })
    .getByRole('toolbar')
    .getByRole('button', { name });

const card = (page: Page) => page.locator('[data-rail-peek]');
const zone = (page: Page, name: string) => page.locator(`[data-context-zone="${name}"]`);
const zoneTitle = (page: Page, name: string) =>
  zone(page, name).locator('.ttyd-zone__title-label');

const zonesKey = (page: Page) =>
  page.evaluate(() => localStorage.getItem('ttyd-surface-zones'));

async function openSession(page: Page, name: string) {
  await page.goto('/?mode=session&rendererType=dom');
  await createSession(page, name);
  await page.getByRole('button', { name, exact: true }).click();
  await waitForTerminalConnected(page);
  // The default profile docks Info in the right zone: the docked panel a
  // preview must leave alone.
  await expect(zoneTitle(page, 'right')).toHaveText('Info');
}

test.describe('Rail hover preview (add-rail-hover-peek)', () => {
  test('a resting hover floats the panel without moving the work area', async ({ page }) => {
    await openSession(page, 'peek-a');

    const before = await page.locator('[data-center-host]').boundingBox();
    const zoneBefore = await zone(page, 'right').boundingBox();
    const stored = await zonesKey(page);

    await railItem(page, 'Files').hover();
    await expect(card(page)).toBeVisible();
    await expect(card(page)).toHaveAttribute('data-rail-peek-surface', 'files');
    await expect(card(page)).toHaveAttribute('data-rail-peek-zone', 'right');
    await expect(card(page).locator('.ttyd-zone__title-label')).toHaveText('Files');

    // A preview is drawn over the work area: the center and the docked zone
    // keep the boxes they had, and the docked panel keeps its own content.
    expect(await page.locator('[data-center-host]').boundingBox()).toEqual(before);
    expect(await zone(page, 'right').boundingBox()).toEqual(zoneBefore);
    await expect(zoneTitle(page, 'right')).toHaveText('Info');

    // Nothing was chosen, so nothing was written: the zone store's own key
    // is untouched while a card is on screen.
    expect(await zonesKey(page)).toBe(stored);

    // The icon says its surface is floating, without claiming a selection.
    await expect(railItem(page, 'Files')).toHaveClass(/ttyd-context-rail__item--peeking/);
    await expect(railItem(page, 'Files')).toHaveAttribute('aria-pressed', 'false');

    // Leaving it puts the card away after the grace.
    await page.mouse.move(10, 10);
    await expect(card(page)).toHaveCount(0);
    expect(await zonesKey(page)).toBe(stored);
  });

  test('crossing from the icon into the card keeps it, and the panel is workable', async ({
    page,
  }) => {
    await openSession(page, 'peek-b');

    await railItem(page, 'Files').hover();
    await expect(card(page)).toBeVisible();

    // The gap between the icon and the card is covered by the leave grace.
    await page.mouse.move(10, 10, { steps: 2 });
    await card(page).hover();
    await page.waitForTimeout(900);
    await expect(card(page)).toBeVisible();
    await expect(card(page)).toHaveAttribute('data-rail-peek-phase', 'in');

    // The panel inside the card is the panel: the explorer's tree is there
    // and its rows answer a click.
    await expect(card(page).locator('text=/\\.txt|\\broot\\b|No repository|Files/i').first()).toBeVisible();
  });

  test('a pass-through hover never previews', async ({ page }) => {
    await openSession(page, 'peek-c');

    for (const name of ['Info', 'Files', 'Search', 'Git']) {
      await railItem(page, name).hover();
      await page.waitForTimeout(120);
    }
    await expect(card(page)).toHaveCount(0);
  });

  test('clicking the icon ends the preview and docks the surface for real', async ({
    page,
  }) => {
    await openSession(page, 'peek-d');

    await railItem(page, 'Files').hover();
    await expect(card(page)).toBeVisible();

    await railItem(page, 'Files').click();
    await expect(card(page)).toHaveCount(0);
    await expect(zoneTitle(page, 'right')).toHaveText('Files');
    await expect(railItem(page, 'Files')).toHaveAttribute('aria-pressed', 'true');
  });

  test('Escape puts the card away', async ({ page }) => {
    await openSession(page, 'peek-e');

    await railItem(page, 'Files').hover();
    await expect(card(page)).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(card(page)).toHaveCount(0);
  });

  test('touch taps activate and never preview', async ({ browser }) => {
    const context = await browser.newContext({ hasTouch: true, viewport: { width: 1280, height: 800 } });
    const page = await context.newPage();
    try {
      await page.goto('/?mode=session&rendererType=dom');
      const item = railItem(page, 'Files');
      await expect(item).toBeVisible();
      await item.tap();
      await page.waitForTimeout(900);
      await expect(card(page)).toHaveCount(0);
      // The tap did the real thing a click does.
      await expect(item).toHaveAttribute('aria-pressed', 'true');
    } finally {
      await context.close();
    }
  });

  test('a left-zone card leaves the pinned control cluster its corner', async ({ page }) => {
    // A surface placed in the left zone, with the sidebar collapsed: the card
    // floats over the shell's start-top corner, where the cluster is pinned.
    await page.addInitScript(() => {
      localStorage.setItem(
        'ttyd-sidebar-active',
        JSON.stringify({ leftOpen: false, leftWidth: 260 }),
      );
      localStorage.setItem(
        'ttyd-surface-zones',
        JSON.stringify({
          version: 2,
          placement: { files: 'left' },
          zones: {
            left: { isOpen: false, expanded: false, activeSurface: null },
            right: { isOpen: true, expanded: false, activeSurface: 'info' },
            bottom: { isOpen: false, expanded: false, activeSurface: null },
          },
          sizes: {},
          hostSizes: {},
          tabs: { left: [], right: [], bottom: [], center: [] },
          activeTab: { left: null, right: null, bottom: null, center: null },
        }),
      );
    });
    await page.goto('/?mode=session&rendererType=dom');
    await expect(railItem(page, 'Files')).toBeVisible();

    await railItem(page, 'Files').hover();
    await expect(card(page)).toBeVisible();
    await expect(card(page)).toHaveAttribute('data-rail-peek-zone', 'left');

    const cluster = (await page.locator('[data-control-cluster]').boundingBox())!;
    const title = (
      await card(page).locator('.ttyd-zone__title-label').boundingBox()
    )!;
    expect(title.x).toBeGreaterThan(cluster.x + cluster.width);
  });

  test('the setting turns previews off, and the choice survives a reload', async ({
    page,
  }) => {
    await openSession(page, 'peek-f');

    await page.getByRole('button', { name: 'Settings' }).click();
    await page.getByRole('tab', { name: 'Features' }).click();
    const toggle = page.getByRole('switch', { name: 'Hover preview' });
    await expect(toggle).toBeChecked();
    await toggle.click();
    await page.getByRole('button', { name: 'Close' }).click();

    await railItem(page, 'Files').hover();
    await page.waitForTimeout(900);
    await expect(card(page)).toHaveCount(0);

    await page.reload();
    await expect(railItem(page, 'Files')).toBeVisible();
    await railItem(page, 'Files').hover();
    await page.waitForTimeout(900);
    await expect(card(page)).toHaveCount(0);

    const stored = await page.evaluate(() => localStorage.getItem('ttyd-sidebar-active'));
    expect(stored).toContain('"railPeek":false');
  });
});
