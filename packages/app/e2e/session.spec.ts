import { test, expect } from '@playwright/test';
import { waitForTerminal, waitForTerminalConnected, typeInTerminal, createSession, expectTerminalOutput } from './helpers';

test.describe('Session Mode', () => {
  // Session spawn (zsh + websocket + xterm mount) plus the polling list
  // refresh makes the 5s suite default tight on loaded machines.
  test.describe.configure({ timeout: 15_000 });

  test.beforeEach(async ({ request }) => {
    const res = await request.get('/api/sessions?pageSize=100&pageNumber=1');
    if (res.ok()) {
      const data = await res.json();
      for (const s of data.sessions || []) {
        await request.delete(`/api/sessions/${encodeURIComponent(s.name)}`);
      }
    }
  });

  test('page loads at /?mode=session', async ({ page }) => {
    await page.goto('/?mode=session&rendererType=dom');
    await expect(page.getByRole('region', { name: 'Sessions' })).toBeVisible();
  });

  test('sidebar renders with New Session UI', async ({ page }) => {
    await page.goto('/?mode=session&rendererType=dom');
    await expect(page.getByRole('textbox', { name: 'Session name', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'New', exact: true })).toBeVisible();
  });

  test('create session appears in list', async ({ page }) => {
    await page.goto('/?mode=session&rendererType=dom');
    await createSession(page, 'test-sess-1');
    await expect(page.getByRole('list', { name: 'Sessions' }).getByRole('listitem')).toHaveCount(1, { timeout: 8000 });
    await expect(page.getByRole('button', { name: 'test-sess-1', exact: true })).toBeVisible();
  });

  test('click session connects terminal', async ({ page }) => {
    await page.clock.install();
    await page.goto('/?mode=session&rendererType=dom');
    await createSession(page, 'test-sess-2');
    await expect(page.getByRole('list', { name: 'Sessions' }).getByRole('listitem')).toHaveCount(1, { timeout: 8000 });
    await page.getByRole('list', { name: 'Sessions' }).getByRole('listitem').click();
    await Promise.all([page.clock.fastForward(5000), waitForTerminal(page)]);
    await expect(page.locator('.xterm')).toBeVisible();
    await expect(page.getByRole('list', { name: 'Sessions' }).getByRole('listitem')).toHaveCount(1, { timeout: 8000 });
  });

  test('type in terminal shows output', async ({ page }) => {
    await page.goto('/?mode=session&rendererType=dom');
    await createSession(page, 'test-sess-3');
    await page.getByRole('list', { name: 'Sessions' }).getByRole('listitem').click();
    await waitForTerminalConnected(page);
    await typeInTerminal(page, 'echo sess-output\n');
    await expectTerminalOutput(page, 'sess-output');
  });

  test('reconnect restores screen dump from server', async ({ page }) => {
    await page.goto('/?mode=session&rendererType=dom');
    await createSession(page, 'reconnect-sess');
    await page.getByRole('list', { name: 'Sessions' }).getByRole('listitem').click();
    await waitForTerminalConnected(page);
    await typeInTerminal(page, 'echo reconnect-dump\n');
    await expectTerminalOutput(page, 'reconnect-dump');

    await page
      .locator('[data-zone-tabs="center"] [data-zone-tab="terminal::reconnect-sess"]')
      .locator('[aria-label="Close reconnect-sess"]')
      .click();

    await page.getByRole('list', { name: 'Sessions' }).getByRole('listitem').click();
    await waitForTerminalConnected(page);
    await expectTerminalOutput(page, 'reconnect-dump');
  });

  test('switch sessions remounts terminal', async ({ page }) => {
    await page.goto('/?mode=session&rendererType=dom');
    await createSession(page, 'sess-a');
    await expect(page.getByRole('list', { name: 'Sessions' }).getByRole('listitem')).toHaveCount(1, { timeout: 8000 });
    await createSession(page, 'sess-b');
    await expect(page.getByRole('list', { name: 'Sessions' }).getByRole('listitem')).toHaveCount(2, { timeout: 8000 });

    // Click by accessible name, not nth(): the server's session list is an
    // unordered map, so row order can flip between polls.
    await page.getByRole('button', { name: 'sess-b', exact: true }).click();
    await page.getByRole('button', { name: 'sess-a', exact: true }).click();

    await waitForTerminal(page);
    await expect(page.locator('#terminal-sess-a .xterm-screen')).toBeVisible();
    await expect(page.locator('#terminal-sess-b .xterm-screen')).toBeHidden();
  });

  test('delete session removes from list', async ({ page }) => {
    await page.goto('/?mode=session&rendererType=dom');
    await createSession(page, 'del-sess');
    await expect(page.getByRole('list', { name: 'Sessions' }).getByRole('listitem')).toHaveCount(1, { timeout: 8000 });

    // Close the terminal tab first to cleanly disconnect the WebSocket
    // (deleting a session with an active WS connection causes a server crash)
    await page
      .locator('[data-zone-tabs="center"] [data-zone-tab="terminal::del-sess"]')
      .locator('[aria-label="Close del-sess"]')
      .click();

    // Two-step delete: the hover action is a trash icon; the first click
    // arms it into a destructive "Delete" plus a cancel. Hover the row
    // first — the action reaches in over the row's end only on hover.
    const row = page.getByRole('list', { name: 'Sessions' }).getByRole('listitem');
    await row.hover();
    await row.getByRole('button', { name: 'Delete session del-sess' }).click();
    const confirm = row.getByRole('button', { name: 'Delete', exact: true });
    await expect(confirm).toBeVisible({ timeout: 2000 });
    await confirm.click();

    await expect(page.getByRole('list', { name: 'Sessions' }).getByRole('listitem')).toHaveCount(0, { timeout: 8000 });
  });

  test('welcome page shown when no session selected', async ({ page }) => {
    await page.goto('/?mode=session&rendererType=dom');
    await expect(page.getByRole('heading', { name: 'ttyd' })).toBeVisible();
    
    await expect(page.getByText('Terminal over the web')).toBeVisible();
  });
});
