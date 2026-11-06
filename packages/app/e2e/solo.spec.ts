import { test, expect } from '@playwright/test';
import { waitForTerminal, typeInTerminal, expectTerminalOutput } from './helpers';

test.describe('Solo Mode', () => {
  test('page loads at /?mode=solo', async ({ page }) => {
    await page.goto('/?mode=solo&rendererType=dom');
    await expect(page).toHaveURL(/mode=solo/);
  });

  test('terminal renders', async ({ page }) => {
    await page.goto('/?mode=solo&rendererType=dom');
    await waitForTerminal(page);
    await expect(page.locator('.xterm')).toBeVisible();
  });

  test('can type and see output', async ({ page }) => {
    await page.goto('/?mode=solo&rendererType=dom');
    await waitForTerminal(page);
    await page.waitForTimeout(500);
    await typeInTerminal(page, 'echo hello-e2e\n');
    await expectTerminalOutput(page, 'hello-e2e');
  });

  test('WebSocket connection established', async ({ page }) => {
    const wsPromise = page.waitForEvent('websocket');
    await page.goto('/?mode=solo&rendererType=dom');
    const ws = await wsPromise;
    expect(ws.url()).toContain('/ws');
  });

  test('window title updates', async ({ page }) => {
    await page.goto('/?mode=solo&rendererType=dom');
    await waitForTerminal(page);
    await page.waitForTimeout(1000);
    const title = await page.title();
    expect(title.length).toBeGreaterThan(0);
  });
});
