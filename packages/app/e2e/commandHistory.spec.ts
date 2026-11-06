import { test, expect, type Page } from '@playwright/test';
import { waitForTerminal, typeInTerminal } from './helpers';

// Run a single shell command that emits the sentinel then 60 filler lines.
// Zsh handles OSC 133 natively (A/C/D with exit code).
// Pass exitCode=1 to end with `false` so zsh emits OSC 133;D;1.
async function injectCommand(page: Page, sentinelOutput: string, exitCode = 0) {
  const fail = exitCode !== 0 ? '; false' : '';
  await typeInTerminal(
    page,
    `echo '${sentinelOutput}'; seq 1 60 | while read i; do printf 'fill_%s\\n' "$i"; done${fail}\n`
  );
  await page.waitForTimeout(700);
}

test.describe('CommandHistory Navigation', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/?mode=solo&rendererType=dom');
    await waitForTerminal(page);
    // Give the shell a moment to emit its initial prompt sequences
    await page.waitForTimeout(300);
  });

  test('jumpPrev via global API scrolls to previous command output', async ({ page }) => {
    await injectCommand(page, 'SENTINEL_ALPHA', 0);
    await injectCommand(page, 'SENTINEL_BETA', 0);
    await injectCommand(page, 'SENTINEL_GAMMA', 0);

    // Jump back — lands on SENTINEL_GAMMA entry (most recent command)
    await page.evaluate(() => (window as any).commandHistory.jumpPrev());
    await page.waitForTimeout(300);

    await expect(page.locator('.xterm-rows')).toContainText('SENTINEL_GAMMA', { timeout: 3000 });
  });

  test('jumpNext via global API scrolls forward', async ({ page }) => {
    await injectCommand(page, 'FWD_ALPHA', 0);
    await injectCommand(page, 'FWD_BETA', 0);

    // Jump back twice to land on FWD_ALPHA, then forward one to FWD_BETA
    await page.evaluate(() => (window as any).commandHistory.jumpPrev());
    await page.waitForTimeout(200);
    await page.evaluate(() => (window as any).commandHistory.jumpPrev());
    await page.waitForTimeout(200);
    await page.evaluate(() => (window as any).commandHistory.jumpNext());
    await page.waitForTimeout(300);

    await expect(page.locator('.xterm-rows')).toContainText('FWD_BETA', { timeout: 3000 });
  });

  test('Ctrl+Shift+Z keyboard shortcut triggers jumpPrev', async ({ page }) => {
    await injectCommand(page, 'KBD_ALPHA', 0);
    await injectCommand(page, 'KBD_BETA', 0);

    await page.locator('.xterm-helper-textarea').focus();
    await page.keyboard.press('Control+Shift+Z');
    await page.waitForTimeout(300);

    await expect(page.locator('.xterm-rows')).toContainText('KBD_BETA', { timeout: 3000 });
  });

  test('Ctrl+Shift+X keyboard shortcut triggers jumpNext', async ({ page }) => {
    await injectCommand(page, 'NEXT_ALPHA', 0);
    await injectCommand(page, 'NEXT_BETA', 0);

    await page.locator('.xterm-helper-textarea').focus();
    await page.keyboard.press('Control+Shift+Z');
    await page.waitForTimeout(200);
    await page.keyboard.press('Control+Shift+Z');
    await page.waitForTimeout(200);
    await page.keyboard.press('Control+Shift+X');
    await page.waitForTimeout(300);

    await expect(page.locator('.xterm-rows')).toContainText('NEXT_BETA', { timeout: 3000 });
  });
});

test.describe('JumpIndicator', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/?mode=solo&rendererType=dom');
    await waitForTerminal(page);
    await page.waitForTimeout(300);
  });

  test('indicator bar appears after jumpPrev', async ({ page }) => {
    await injectCommand(page, 'IND_APPEAR', 0);

    await page.evaluate(() => (window as any).commandHistory.jumpPrev());
    await page.waitForTimeout(300);

    await expect(page.locator('.jump-indicator')).toBeVisible({ timeout: 3000 });
  });

  test('indicator bar is green for exit code 0', async ({ page }) => {
    await injectCommand(page, 'IND_GREEN', 0);

    await page.evaluate(() => (window as any).commandHistory.jumpPrev());
    await page.waitForTimeout(300);

    await expect(page.locator('.jump-indicator')).toBeVisible({ timeout: 3000 });
    const color = await page.locator('.jump-indicator').evaluate(
      el => window.getComputedStyle(el).backgroundColor
    );
    // Expect green — rgb(76, 175, 80) = #4caf50
    expect(color).toMatch(/76.*175.*80|4caf50/i);
  });

  test('indicator bar is red for non-zero exit code', async ({ page }) => {
    await injectCommand(page, 'IND_RED', 1);

    await page.evaluate(() => (window as any).commandHistory.jumpPrev());
    await page.waitForTimeout(300);

    await expect(page.locator('.jump-indicator')).toBeVisible({ timeout: 3000 });
    const color = await page.locator('.jump-indicator').evaluate(
      el => window.getComputedStyle(el).backgroundColor
    );
    // Expect red — rgb(244, 67, 54) = #f44336
    expect(color).toMatch(/244.*67.*54|f44336/i);
  });

  test('indicator bar hides after keypress', async ({ page }) => {
    await injectCommand(page, 'IND_FADE', 0);

    await page.evaluate(() => (window as any).commandHistory.jumpPrev());
    await page.waitForTimeout(300);
    await expect(page.locator('.jump-indicator')).toBeVisible({ timeout: 3000 });

    await typeInTerminal(page, 'x');
    await page.waitForTimeout(500);

    const isHidden = await page.locator('.jump-indicator').evaluate(el => {
      const s = window.getComputedStyle(el);
      return s.display === 'none' || s.visibility === 'hidden' || parseFloat(s.opacity) === 0;
    });
    expect(isHidden).toBe(true);
  });
});
