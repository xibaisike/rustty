import { expect, test, type Page } from '@playwright/test';

test.setTimeout(60_000);

/**
 * Surface zones (add-surface-zone-layout): zone frames around the work area
 * — open/close/resize/expand, drag-out and context-menu moves, the narrow
 * window fit policy, the Ctrl/Cmd+J zone toggle, and arrangement persistence
 * across reload. Locators stick to roles and accessible names per project
 * convention.
 */

const rail = (page: Page) =>
  page.getByRole('navigation', { name: 'Panel surfaces' });

/** A zone frame by its accessible name — "Info zone", "Files zone", … */
const zone = (page: Page, name: string) =>
  page.getByRole('complementary', { name });

const zoneWidth = async (page: Page, name: string) =>
  (await zone(page, name).boundingBox())?.width ?? 0;

test.describe('Surface zones', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/?mode=session&rendererType=dom');
    // The default arrangement: the right zone open on Info, nothing else.
    await expect(zone(page, 'Info zone')).toBeVisible();
  });

  test('zone open, close, and reopen through the rail icon', async ({ page }) => {
    // Close from the frame's own control.
    await zone(page, 'Info zone')
      .getByRole('button', { name: 'Close panel' })
      .click();
    await expect(zone(page, 'Info zone')).toHaveCount(0);
    // The closed zone takes no space: the dock stretches the full row once
    // the close animation settles.
    await expect
      .poll(async () =>
        (await page.locator('.ttyd-center-host').boundingBox())?.width,
      )
      .toBeGreaterThan(800);

    // The lit-icon click semantics: activating the icon reopens the zone.
    await rail(page).getByRole('button', { name: 'Info' }).click();
    await expect(zone(page, 'Info zone')).toBeVisible();

    // Clicking the lit icon of the open zone closes it again.
    await rail(page).getByRole('button', { name: 'Info' }).click();
    await expect(zone(page, 'Info zone')).toHaveCount(0);
  });

  test('expand overlays the zone over the work area without resizing it', async ({ page }) => {
    const dock = page.locator('.ttyd-center-host');
    const dockBefore = await dock.boundingBox();

    await zone(page, 'Info zone')
      .getByRole('button', { name: 'Expand panel' })
      .click();

    // The spacer holds the zone's seat: the work area keeps its size.
    await expect(page.locator('[data-zone-spacer]')).toBeVisible();
    const dockExpanded = await dock.boundingBox();
    expect(Math.abs((dockExpanded?.width ?? 0) - (dockBefore?.width ?? 0))).toBeLessThan(2);

    await zone(page, 'Info zone')
      .getByRole('button', { name: 'Collapse panel' })
      .click();
    await expect(page.locator('[data-zone-spacer]')).toHaveCount(0);
  });

  test('resize clamps to the work-area minimum and persists per surface', async ({ page }) => {
    const handle = zone(page, 'Info zone').getByRole('separator', {
      name: 'Resize panel',
    });
    const before = await handle.boundingBox();
    expect(before).not.toBeNull();

    // Drag the handle toward the workspace edge: the zone grows.
    await page.mouse.move(before!.x + 4, before!.y + 120);
    await page.mouse.down();
    await page.mouse.move(before!.x - 80, before!.y + 120, { steps: 8 });
    await page.mouse.up();

    // The width settles through its 120ms transition to the released size.
    await expect.poll(() => zoneWidth(page, 'Info zone')).toBeGreaterThan(400);

    // Switching to Files opens the zone at its own default width… (the
    // width rides its 120ms transition, so let it settle first)
    await rail(page).getByRole('button', { name: 'Files' }).click();
    await expect(zone(page, 'Files zone')).toBeVisible();
    await page.waitForTimeout(300);
    const filesWidth = await zoneWidth(page, 'Files zone');
    expect(Math.abs(filesWidth - 360)).toBeLessThan(2);

    // …and switching back to Info restores the resized width.
    await rail(page).getByRole('button', { name: 'Info' }).click();
    await expect
      .poll(() => zoneWidth(page, 'Info zone'))
      .toBeGreaterThan(400);

    // Dragging past the work-area minimum clamps: the dock keeps ≥400px.
    const again = await handle.boundingBox();
    await page.mouse.move(again!.x + 4, again!.y + 120);
    await page.mouse.down();
    await page.mouse.move(40, again!.y + 120, { steps: 12 });
    await page.mouse.up();
    const dockBox = await page.locator('.ttyd-center-host').boundingBox();
    expect(dockBox?.width).toBeGreaterThanOrEqual(399);
  });

  test('dragging a rail icon out moves the surface to the hovered zone', async ({ page }) => {
    const icon = rail(page).getByRole('button', { name: 'Files' });
    const iconBox = await icon.boundingBox();
    expect(iconBox).not.toBeNull();

    await page.mouse.move(iconBox!.x + 14, iconBox!.y + 14);
    await page.mouse.down();
    // Out past the rail's edge, into the workspace: the drop targets appear.
    await page.mouse.move(iconBox!.x - 120, 300, { steps: 12 });
    await expect(page.locator('[data-zone-drop-target="bottom"]')).toBeVisible();
    await expect(page.locator('[data-zone-drop-target="right"]')).toBeVisible();

    // Hover the bottom target and release.
    const target = await page
      .locator('[data-zone-drop-target="bottom"]')
      .boundingBox();
    await page.mouse.move(
      target!.x + target!.width / 2,
      target!.y + target!.height / 2,
    );
    await expect(page.locator('[data-zone-drop-target="bottom"]')).toHaveClass(
      /--active/,
    );
    await page.mouse.up();

    // Files opens in the bottom zone; Info keeps the right zone.
    await expect(zone(page, 'Files zone')).toBeVisible();
    await expect(zone(page, 'Info zone')).toBeVisible();
    await expect(
      zone(page, 'Files zone').getByRole('tree', { name: 'Workspace files' }),
    ).toBeVisible();
    // The overlay is gone.
    await expect(page.locator('[data-zone-drop]')).toHaveCount(0);
  });

  test('dragging a panel onto the left rail parks it there, and its tab moves it back', async ({ page }) => {
    const icon = rail(page).getByRole('button', { name: 'Files' });
    const iconBox = await icon.boundingBox();
    expect(iconBox).not.toBeNull();

    await page.mouse.move(iconBox!.x + 14, iconBox!.y + 14);
    await page.mouse.down();
    await page.mouse.move(iconBox!.x - 120, 300, { steps: 12 });
    // A panel drag also offers the vacated left quarter as the rail's seat.
    await expect(page.locator('[data-zone-drop-target="left-rail"]')).toBeVisible();

    const target = await page
      .locator('[data-zone-drop-target="left-rail"]')
      .boundingBox();
    await page.mouse.move(
      target!.x + target!.width / 2,
      target!.y + target!.height / 2,
    );
    await expect(page.locator('[data-zone-drop-target="left-rail"]')).toHaveClass(
      /--active/,
    );
    await page.mouse.up();

    // The panel left the context rail and joined the sidebar's panels; the
    // sidebar opens on it.
    await expect(rail(page).getByRole('button', { name: 'Files' })).toHaveCount(0);
    const sidebarTabs = page.getByRole('tablist', { name: 'Sidebar panels' });
    await expect(sidebarTabs.getByRole('tab', { name: 'Files' })).toBeVisible();
    await expect(page.getByRole('tree', { name: 'Workspace files' })).toBeVisible();
    // No zone shows it any more.
    await expect(zone(page, 'Files zone')).toHaveCount(0);
    await expect(page.locator('[data-zone-drop]')).toHaveCount(0);

    // Its tab offers the zones it can return to.
    await sidebarTabs.getByRole('tab', { name: 'Files' }).click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Move to bottom zone' }).click();

    await expect(sidebarTabs.getByRole('tab', { name: 'Files' })).toHaveCount(0);
    await expect(zone(page, 'Files zone')).toBeVisible();
    await expect(
      zone(page, 'Files zone').getByRole('tree', { name: 'Workspace files' }),
    ).toBeVisible();
  });

  test('the context menu offers zone moves and each item performs its move', async ({ page }) => {
    await rail(page).getByRole('button', { name: 'Git' }).click({ button: 'right' });
    const item = page.getByRole('menuitem', { name: 'Move to bottom zone' });
    await expect(item).toBeVisible();
    // Only the zones Git is not in are offered.
    await expect(
      page.getByRole('menuitem', { name: 'Move to right zone' }),
    ).toHaveCount(0);
    await item.click();

    await expect(zone(page, 'Git zone')).toBeVisible();
    await expect(
      zone(page, 'Git zone').getByRole('region', { name: 'Git', exact: true }),
    ).toBeVisible();

    // And back to the right zone through the menu.
    await rail(page).getByRole('button', { name: 'Git' }).click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Move to right zone' }).click();
    await expect(zone(page, 'Git zone')).toBeVisible();
    await expect(page.locator('[data-context-zone="bottom"]').locator('[data-testid]')).toHaveCount(0);
  });

  test('the fit policy folds the sessions bar when the work area starves and returns it', async ({ page }) => {
    await page.setViewportSize({ width: 1600, height: 900 });
    await expect(page.getByRole('region', { name: 'Sessions' })).toBeVisible();
    await expect(zone(page, 'Info zone')).toBeVisible();

    // Narrow until the work area can no longer hold its minimum beside the
    // side zone: the sessions bar folds first.
    let width = 1600;
    while (
      width > 700 &&
      (await page.getByRole('region', { name: 'Sessions' }).isVisible())
    ) {
      width -= 50;
      await page.setViewportSize({ width, height: 900 });
      await page.waitForTimeout(150);
    }
    await expect(page.getByRole('region', { name: 'Sessions' })).toBeHidden();

    // Room returns: the sidebar unfolds and the zone is still docked.
    await page.setViewportSize({ width: 1600, height: 900 });
    await expect(page.getByRole('region', { name: 'Sessions' })).toBeVisible();
    await expect(zone(page, 'Info zone')).toBeVisible();
  });

  test('narrowing past the fold closes the side zone; room returns it', async ({ page }) => {
    await page.setViewportSize({ width: 1600, height: 900 });
    await expect(zone(page, 'Info zone')).toBeVisible();

    // Keep narrowing: folding the sessions bar is no longer enough, so the
    // side zone closes to keep the work area usable.
    let width = 1600;
    while (width > 700 && (await zone(page, 'Info zone').count()) > 0) {
      width -= 50;
      await page.setViewportSize({ width, height: 900 });
      await page.waitForTimeout(150);
    }
    await expect(zone(page, 'Info zone')).toHaveCount(0);

    // Room returns: the displaced zone reopens on its remembered surface.
    await page.setViewportSize({ width: 1600, height: 900 });
    await expect(zone(page, 'Info zone')).toBeVisible();
  });

  test('Ctrl/Cmd+J toggles the right zone and restores its last surface', async ({ page }) => {
    const j = process.platform === 'darwin' ? 'Meta+j' : 'Control+j';

    // Make Files the right zone's surface, then toggle the zone away and back.
    await rail(page).getByRole('button', { name: 'Files' }).click();
    await expect(zone(page, 'Files zone')).toBeVisible();

    await page.keyboard.press(j);
    await expect(zone(page, 'Files zone')).toHaveCount(0);
    // The left rail is untouched by the J toggle.
    await expect(page.getByRole('region', { name: 'Sessions' })).toBeVisible();

    await page.keyboard.press(j);
    await expect(zone(page, 'Files zone')).toBeVisible();
    await expect(
      zone(page, 'Files zone').getByRole('tree', { name: 'Workspace files' }),
    ).toBeVisible();
  });

  test('the arrangement persists across reload', async ({ page }) => {
    // Arrange: Files in the bottom zone, Info resized wide in the right zone.
    await rail(page).getByRole('button', { name: 'Files' }).click({
      button: 'right',
    });
    await page.getByRole('menuitem', { name: 'Move to bottom zone' }).click();
    await expect(zone(page, 'Files zone')).toBeVisible();
    // Let the drop's layout changes (zone opening, sessions fold) settle
    // before measuring the resize handle.
    await page.waitForTimeout(300);

    const handle = zone(page, 'Info zone').getByRole('separator', {
      name: 'Resize panel',
    });
    const before = await handle.boundingBox();
    await page.mouse.move(before!.x + 4, before!.y + 120);
    await page.mouse.down();
    await page.mouse.move(before!.x - 80, before!.y + 120, { steps: 8 });
    await page.mouse.up();
    await expect.poll(() => zoneWidth(page, 'Info zone')).toBeGreaterThan(400);

    await page.reload();

    // The arrangement restores: Files active in the bottom zone, Info active
    // in the right zone at its remembered size.
    await expect(zone(page, 'Files zone')).toBeVisible();
    await expect(
      zone(page, 'Files zone').getByRole('tree', { name: 'Workspace files' }),
    ).toBeVisible();
    await expect
      .poll(async () => zoneWidth(page, 'Info zone'))
      .toBeGreaterThan(400);
  });

  test('a cancelled drag changes nothing', async ({ page }) => {
    const icon = rail(page).getByRole('button', { name: 'Files' });
    const iconBox = await icon.boundingBox();
    await page.mouse.move(iconBox!.x + 14, iconBox!.y + 14);
    await page.mouse.down();
    // Out to the workspace, but release over no drop target (the middle of
    // the dock area).
    await page.mouse.move(700, 400, { steps: 12 });
    await expect(page.locator('[data-zone-drop]')).toBeVisible();
    await page.mouse.up();

    await expect(page.locator('[data-zone-drop]')).toHaveCount(0);
    // The layout is unchanged: files never moved, no zone opened.
    await expect(zone(page, 'Files zone')).toHaveCount(0);
    await expect(zone(page, 'Info zone')).toBeVisible();
    const stored = await page.evaluate(() =>
      JSON.parse(window.localStorage.getItem('ttyd-surface-zones') ?? 'null'),
    );
    expect(stored.placement).toEqual({});
  });

  test('Escape closes only the focused zone', async ({ page }) => {
    // Two zones open: Info on the right, Files moved to the bottom.
    await rail(page).getByRole('button', { name: 'Files' }).click({
      button: 'right',
    });
    await page.getByRole('menuitem', { name: 'Move to bottom zone' }).click();
    await expect(zone(page, 'Files zone')).toBeVisible();
    await expect(zone(page, 'Info zone')).toBeVisible();

    // Escape with focus inside the right zone closes only that zone.
    await zone(page, 'Info zone').focus();
    await page.keyboard.press('Escape');
    await expect(zone(page, 'Info zone')).toHaveCount(0);
    await expect(zone(page, 'Files zone')).toBeVisible();

    // Escape inside the bottom zone closes that one.
    await zone(page, 'Files zone').focus();
    await page.keyboard.press('Escape');
    await expect(zone(page, 'Files zone')).toHaveCount(0);
  });

  test('a stale persisted surface id is dropped with its zone falling forward', async ({ page }) => {
    // Persist an arrangement naming a surface that no longer registers.
    await page.evaluate(() => {
      window.localStorage.setItem(
        'ttyd-surface-zones',
        JSON.stringify({
          version: 3,
          placement: { ghost: 'right' },
          zones: {
            right: { isOpen: true, expanded: false, activeSurface: 'ghost' },
            bottom: { isOpen: false, expanded: false, activeSurface: null },
          },
          sizes: { ghost: { width: 500 } },
          hostSizes: {},
          tabs: { right: [], bottom: [], center: [], float: [] },
          activeTab: { right: null, bottom: null, center: null, float: null },
        }),
      );
    });
    await page.reload();

    // The stale id is ignored; the right zone falls forward to its next
    // surface (info) and opens on it.
    await expect(zone(page, 'Info zone')).toBeVisible();
    const stored = await page.evaluate(() =>
      JSON.parse(window.localStorage.getItem('ttyd-surface-zones') ?? 'null'),
    );
    expect(stored.placement.ghost).toBeUndefined();
    expect(stored.sizes.ghost).toBeUndefined();
    expect(stored.zones.right.activeSurface).toBe('info');
  });

  test('the narrow overlay hosts a zone\u2019s active surface', async ({ page }) => {
    // Touch a zone first: the overlay prefers the host the user interacted
    // with most recently.
    await rail(page).getByRole('button', { name: 'Files' }).click();
    await expect(zone(page, 'Files zone')).toBeVisible();

    await page.setViewportSize({ width: 500, height: 800 });
    // Zones do not render as frames on a narrow viewport; the hamburger
    // overlay hosts the right zone's active surface (Files).
    await expect(zone(page, 'Files zone')).toHaveCount(0);
    await page.locator('.ttyd-hamburger').click();
    await expect(page.locator('.ttyd-sidebar-overlay')).toBeVisible();
    await expect(
      page
        .locator('.ttyd-sidebar-overlay')
        .getByRole('tree', { name: 'Workspace files' }),
    ).toBeVisible();

    // Widening dismisses the overlay with zone state intact.
    await page.setViewportSize({ width: 1280, height: 720 });
    await expect(page.locator('.ttyd-sidebar-overlay')).toHaveCount(0);
    await expect(zone(page, 'Files zone')).toBeVisible();
  });
});
