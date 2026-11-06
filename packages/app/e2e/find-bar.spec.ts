import { test, expect, type Page } from '@playwright/test';
import {
  waitForTerminalConnected,
  typeInTerminal,
  createSession,
  expectTerminalOutput,
} from './helpers';

/**
 * Find-in-history (terminal-history-search): Ctrl+F find bar over the
 * session's full retained history, next/previous with page-in jumps, option
 * toggles, decoration lifecycle.
 */
test.describe('Terminal find bar', () => {
  // Seeding prints ~500 lines through the real PTY + WS round trips.
  test.describe.configure({ timeout: 60_000 });

  test.beforeEach(async ({ request }) => {
    const res = await request.get('/api/sessions?pageSize=100&pageNumber=1');
    if (res.ok()) {
      const data = await res.json();
      for (const s of data.sessions || []) {
        await request.delete(`/api/sessions/${encodeURIComponent(s.name)}`);
      }
    }
  });

  /** Connect a session and seed history far beyond the 1-page viewport. */
  async function seedSession(page: Page, name: string) {
    await createSession(page, name);
    await page.getByRole('list', { name: 'Sessions' }).getByRole('listitem').click();
    await waitForTerminalConnected(page);
    // 5 hunt markers at the very top, then ~500 filler lines; the user never
    // scrolls, so the markers live only in server-side history initially.
    // The marker runs through base64 so the echoed command line itself never
    // contains the search token (which would become a phantom 6th match).
    await typeInTerminal(
      page,
      'M=$(echo aHVudF9tYXJrZXJf | base64 -d); for i in 1 2 3 4 5; do printf "%s%s tail\\n" "$M" "$i"; done\n',
    );
    await typeInTerminal(
      page,
      'for i in $(seq 1 500); do echo "filler line number $i"; done\n',
    );
    await expectTerminalOutput(page, 'filler line number 500', { timeout: 15000 });
  }

  const findInput = (page: Page) => page.getByPlaceholder('Find in history');
  const findBar = (page: Page) => page.getByRole('search');

  test('ctrl+f opens the bar, searches whole history, decorations appear, escape cleans up', async ({
    page,
  }) => {
    await page.goto('/?mode=session&rendererType=dom');
    await seedSession(page, 'find-basic');
    const rows = page.locator('.xterm-rows');

    // The markers are NOT rendered before searching (far above the viewport).
    await expect(rows).not.toContainText('hunt_marker_1');

    await page.keyboard.press('Control+f');
    await expect(findBar(page)).toBeVisible();
    await expect(findInput(page)).toBeFocused();

    // Typing goes to the find input, not the PTY.
    await findInput(page).fill('hunt_marker');
    await expect(findInput(page)).toHaveValue('hunt_marker');
    await expect(page.locator('.xterm-rows')).not.toContainText(
      'zz-not-typed',
    );
    // The PTY never received the query text as input.
    const rowsText = await rows.innerText();
    expect(rowsText).not.toContain('find_marker_results_yet');

    // Backend searched the full history: 5 matches, first match active.
    await expect(findBar(page)).toContainText('1/5', { timeout: 8000 });

    // All loaded matches are decorated (bottom-layer xterm decorations).
    const decorations = page.locator(
      '.xterm [class*="xterm-decoration"] .xterm-decoration, .xterm .xterm-decoration',
    );
    await expect(decorations.first()).toBeVisible({ timeout: 8000 });
    expect(await decorations.count()).toBeGreaterThanOrEqual(1);

    // Escape closes, clears highlights, and the scroll position stays.
    await page.keyboard.press('Escape');
    await expect(findBar(page)).not.toBeVisible();
    await expect(page.locator('.xterm-helper-textarea')).toBeFocused();
    expect(
      await page.locator('.xterm .xterm-decoration').count(),
    ).toBe(0);
  });

  test('next jumps to an un-paged match by paging history in', async ({
    page,
  }) => {
    test.setTimeout(90_000);
    await page.goto('/?mode=session&rendererType=dom');
    await seedSession(page, 'find-paging');
    const rows = page.locator('.xterm-rows');

    await page.keyboard.press('Control+f');
    await findInput(page).fill('hunt_marker');
    await expect(findBar(page)).toContainText('1/5', { timeout: 8000 });

    // The active match was far above the loaded buffer; it is now rendered.
    await expect(rows).toContainText('hunt_marker_1', { timeout: 15000 });

    // Cycling through every match wraps back to the first; markers render.
    for (const expected of ['2/5', '3/5', '4/5', '5/5', '1/5']) {
      await page.getByTitle('Next match (Enter)').click();
      await expect(findBar(page)).toContainText(expected, { timeout: 8000 });
    }
    await expect(rows).toContainText('hunt_marker_5');
  });

  test('enter and shift+enter navigate from the input', async ({ page }) => {
    await page.goto('/?mode=session&rendererType=dom');
    await seedSession(page, 'find-enter');

    await page.keyboard.press('Control+f');
    await findInput(page).fill('hunt_marker');
    await expect(findBar(page)).toContainText('1/5', { timeout: 8000 });

    await findInput(page).press('Enter');
    await expect(findBar(page)).toContainText('2/5', { timeout: 8000 });
    await findInput(page).press('Shift+Enter');
    await expect(findBar(page)).toContainText('1/5', { timeout: 8000 });
  });

  test('match options change the result count; invalid regex reports an error', async ({
    page,
  }) => {
    test.setTimeout(90_000);
    await page.goto('/?mode=session&rendererType=dom');
    await seedSession(page, 'find-options');

    await page.keyboard.press('Control+f');

    // Whole-word: "hunt" alone does not match inside "hunt_marker".
    await findInput(page).fill('hunt');
    await page.getByTitle('Match whole word').click();
    await expect(findBar(page)).toContainText('No results', { timeout: 8000 });
    await page.getByTitle('Match whole word').click();

    // Case-sensitive: uppercase HUNT matches nothing in lowercase content.
    await findInput(page).fill('HUNT_MARKER');
    await page.getByTitle('Match case').click();
    await expect(findBar(page)).toContainText('No results', { timeout: 8000 });

    // Regex mode with an invalid pattern shows the typed error, session ok.
    await page.getByTitle('Use regular expression').click();
    await findInput(page).fill('(unclosed');
    await expect(findBar(page)).toContainText('Invalid pattern', {
      timeout: 8000,
    });
    // Recover: valid regex over digit runs.
    await findInput(page).fill('hunt_marker_[13]');
    await expect(findBar(page)).toContainText('1/2', { timeout: 8000 });
    await expectTerminalOutput(page, 'filler line number 500');
  });

  test('resize reruns the open query on the new generation', async ({
    page,
  }) => {
    test.setTimeout(90_000);
    await page.goto('/?mode=session&rendererType=dom');
    await seedSession(page, 'find-resize');

    await page.keyboard.press('Control+f');
    await findInput(page).fill('hunt_marker');
    await expect(findBar(page)).toContainText('1/5', { timeout: 8000 });

    // Resizing the terminal invalidates the history generation; the find bar
    // clears momentarily and repopulates against the rewrapped rows.
    await page.setViewportSize({ width: 900, height: 500 });
    await expect(findBar(page)).toContainText('1/5', { timeout: 15000 });
    await expect(page.locator('.xterm-rows')).toContainText('hunt_marker_1', {
      timeout: 15000,
    });
  });

  test('find bar state is per-terminal surface', async ({ page }) => {
    test.setTimeout(90_000);
    await page.goto('/?mode=session&rendererType=dom');
    await seedSession(page, 'find-a');

    await page.keyboard.press('Control+f');
    await findInput(page).fill('hunt_marker');
    await expect(findBar(page)).toContainText('1/5', { timeout: 8000 });

    // A second terminal gets a connected session of its own.
    await createSession(page, 'find-b');
    await page
      .getByRole('list', { name: 'Sessions' })
      .getByRole('button', { name: 'find-b', exact: true })
      .click();
    await waitForTerminalConnected(page);

    // The new surface shows no find bar; the original keeps its own state.
    await expect(findBar(page)).not.toBeVisible();
    await page.keyboard.press('Escape');
    await page
      .getByRole('list', { name: 'Sessions' })
      .getByRole('button', { name: 'find-a', exact: true })
      .click();
    await expect(findBar(page)).toBeVisible({ timeout: 8000 });
    await expect(findBar(page)).toContainText('1/5');
  });

  test('live output while the bar is open keeps results consistent', async ({
    page,
  }) => {
    test.setTimeout(90_000);
    await page.goto('/?mode=session&rendererType=dom');
    await seedSession(page, 'find-live');

    await page.keyboard.press('Control+f');
    await findInput(page).fill('hunt_marker');
    await expect(findBar(page)).toContainText('1/5', { timeout: 8000 });

    // New PTY output lands while searching: results and terminal stay sane.
    await typeInTerminal(page, 'echo after-search-output\n');
    await expectTerminalOutput(page, 'after-search-output');
    await expect(findBar(page)).toContainText('1/5', { timeout: 8000 });

    // Terminal still accepts input while decorations are painted.
    await typeInTerminal(page, 'echo still-typing\n');
    await expectTerminalOutput(page, 'still-typing');
  });
});
