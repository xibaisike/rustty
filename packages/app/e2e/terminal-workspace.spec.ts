import { expect, test, type Page } from '@playwright/test';
import {
  createSession,
  expectTerminalOutput,
  typeInTerminal,
  waitForTerminal,
  waitForTerminalConnected,
} from './helpers';

/**
 * Terminal-workspace Playwright pass (replace-lumino-dock, task 6.2):
 * strip reorder/close/new-terminal, tab switch without remount, terminal
 * moves across zones with scrollback intact, editor/diff opening from
 * explorer/search/git, welcome overlay transitions, reload restoration,
 * and the four-view cap. Locators are role/accessible-name or the shell's
 * data- hooks — never Lumino chrome.
 */

async function cleanupSessions(page: Page) {
  // Only this file's sessions: Playwright runs spec files in parallel, and a
  // global sweep would delete sessions other suites are actively using.
  const res = await page.request.get('/api/sessions?pageSize=100&pageNumber=1');
  if (res.ok()) {
    const data = await res.json();
    for (const s of (data.sessions || []).filter((x: { name: string }) =>
      x.name.startsWith('tw-'),
    )) {
      await page.request.delete(`/api/sessions/${encodeURIComponent(s.name)}`);
    }
  }
}

const stripTab = (name: string) =>
  pageLocator(`[data-zone-tabs="center"] [data-zone-tab="terminal::${name}"]`);
let pageRef: Page;
function pageLocator(selector: string) {
  return pageRef.locator(selector);
}

function usePage(page: Page) {
  pageRef = page;
}

const pane = (id: string) =>
  pageRef.locator(`.ttyd-pane[data-pane-id="${id}"]`);
const zonePane = (zone: string, id: string) =>
  pageRef.locator(
    `[data-context-zone="${zone}"] .ttyd-pane[data-pane-id="${id}"]`,
  );
const welcome = () => pageRef.locator('[data-welcome-overlay]');

/**
 * The live grid beside what a fit would propose for the box the terminal
 * occupies right now (`terminal-workspace`: Terminal fit on settle). The two
 * agree only while the terminal really fills its pane, so a stale grid after a
 * zone resize shows up as a mismatch. The math is the fit addon's own: the
 * container's box less the terminal element's padding and the scrollbar gutter.
 */
interface TerminalGrid {
  cols: number;
  rows: number;
  wantCols: number;
  wantRows: number;
  /** The terminal's container height: the size the pane was fitted to. */
  height: number;
}

function terminalGrid(page: Page): Promise<TerminalGrid> {
  return page.evaluate(() => {
    const term = (
      window as unknown as {
        term: {
          cols: number;
          rows: number;
          element: HTMLElement | null;
          options: {
            scrollback?: number;
            scrollbar?: { showScrollbar?: boolean; width?: number };
          };
          _core: {
            _renderService: {
              dimensions: { css: { cell: { width: number; height: number } } };
            };
          };
        };
      }
    ).term;
    const element = term.element;
    if (!element || !element.parentElement) {
      throw new Error('no terminal on window.term');
    }
    const cell = term._core._renderService.dimensions.css.cell;
    const parentStyle = getComputedStyle(element.parentElement);
    const termStyle = getComputedStyle(element);
    // xterm 6.x: the fit addon derives the gutter from the scrollbar option
    // (14 is the engine default), not from the old internal scrollBarWidth.
    const scrollbar =
      term.options.scrollback === 0 ||
      term.options.scrollbar?.showScrollbar === false
        ? 0
        : (term.options.scrollbar?.width ?? 14);
    const padX =
      parseFloat(termStyle.paddingLeft) + parseFloat(termStyle.paddingRight);
    const padY =
      parseFloat(termStyle.paddingTop) + parseFloat(termStyle.paddingBottom);
    const height = parseFloat(parentStyle.height);
    const width = Math.max(0, parseFloat(parentStyle.width));
    return {
      cols: term.cols,
      rows: term.rows,
      wantCols: Math.max(2, Math.floor((width - padX - scrollbar) / cell.width)),
      wantRows: Math.max(1, Math.floor((height - padY) / cell.height)),
      height,
    };
  });
}

function expectFitted(grid: TerminalGrid) {
  expect(grid.cols, `columns ${grid.cols}, box fits ${grid.wantCols}`).toBe(
    grid.wantCols,
  );
  expect(grid.rows, `rows ${grid.rows}, box fits ${grid.wantRows}`).toBe(
    grid.wantRows,
  );
}

/** Drag a strip tab to a point; dnd-kit needs stepped mouse moves. */
async function dragStripTabToPoint(
  name: string,
  target: { x: number; y: number },
) {
  const tab = stripTab(name);
  const box = await tab.boundingBox();
  if (!box) throw new Error(`tab ${name} has no box`);
  const startX = box.x + box.width / 2;
  const startY = box.y + box.height / 2;
  await pageRef.mouse.move(startX, startY);
  await pageRef.mouse.down();
  await pageRef.mouse.move(startX + 12, startY, { steps: 3 }); // cross activation
  await pageRef.mouse.move(target.x, target.y, { steps: 12 });
  await pageRef.mouse.up();
}

test.describe('Terminal workspace', () => {
  test.describe.configure({ timeout: 30_000 });

  test.beforeEach(async ({ page }) => {
    usePage(page);
    await cleanupSessions(page);
    await page.goto('/?mode=session&rendererType=dom');
    await expect(welcome()).toBeVisible({ timeout: 8000 });
  });

  test('the new-terminal action starts a session and joins the strip', async ({
    page,
  }) => {
    await page.locator('[aria-label="New terminal"]').click();
    const tab = page
      .locator('[data-zone-tabs="center"] [data-zone-tab]')
      .first();
    await expect(tab).toBeVisible({ timeout: 8000 });
    await expect(welcome()).toHaveCount(0);
    await waitForTerminalConnected(page);
  });

  test('closing a tab returns to the welcome overlay; closing one of two keeps the other', async ({
    page,
  }) => {
    await createSession(page, 'tw-close-a');
    await waitForTerminalConnected(page);
    await createSession(page, 'tw-close-b');
    await waitForTerminalConnected(page);
    await expect(stripTab('tw-close-b')).toHaveAttribute('aria-selected', 'true');

    await page
      .locator('[data-zone-tabs="center"] [data-zone-tab="terminal::tw-close-b"] [aria-label="Close tw-close-b"]')
      .click();
    await expect(stripTab('tw-close-b')).toHaveCount(0);
    await expect(stripTab('tw-close-a')).toBeVisible();
    await expect(welcome()).toHaveCount(0); // a terminal remains

    await page
      .locator('[data-zone-tabs="center"] [data-zone-tab="terminal::tw-close-a"] [aria-label="Close tw-close-a"]')
      .click();
    await expect(welcome()).toBeVisible();
  });

  test('tab switch keeps the live terminal (scrollback intact, no remount)', async ({
    page,
  }) => {
    await createSession(page, 'tw-keep-a');
    await waitForTerminalConnected(page);
    await typeInTerminal(page, 'echo MARKER_ALPHA\n', 'tw-keep-a');
    await expect(pane('tw-keep-a')).toContainText('MARKER_ALPHA', {
      timeout: 5000,
    });

    await createSession(page, 'tw-keep-b');
    await waitForTerminalConnected(page);
    await typeInTerminal(page, 'echo MARKER_BETA\n', 'tw-keep-b');
    // Scope the output check to B's pane: A stays mounted (hidden) beside it.
    await expect(pane('tw-keep-b')).toContainText('MARKER_BETA', {
      timeout: 5000,
    });

    await stripTab('tw-keep-a').click();
    await expect(stripTab('tw-keep-a')).toHaveAttribute('aria-selected', 'true');
    // A's view is the same live terminal: the marker is still on screen.
    await expect(pane('tw-keep-a')).toContainText('MARKER_ALPHA');
    // B stays mounted, hidden behind its tab, not remounted.
    await expect(pane('tw-keep-b')).toHaveCount(1);
    expect(await pane('tw-keep-b').getAttribute('data-pane-visible')).toBe(
      'false',
    );
    await stripTab('tw-keep-b').click();
    await expect(pane('tw-keep-b')).toContainText('MARKER_BETA');
  });

  test('a strip tab dragged to the bottom band moves the terminal, scrollback intact', async ({
    page,
  }) => {
    await createSession(page, 'tw-move-a');
    await waitForTerminalConnected(page);
    await typeInTerminal(page, 'echo MOVED_MARK\n', 'tw-move-a');
    await expect(pane('tw-move-a')).toContainText('MOVED_MARK', {
      timeout: 5000,
    });

    const dock = page.locator('[data-workspace-dock]');
    const dockBox = await dock.boundingBox();
    if (!dockBox) throw new Error('no dock column');
    await dragStripTabToPoint('tw-move-a', {
      x: dockBox.x + dockBox.width / 2,
      y: dockBox.y + dockBox.height - 40, // lower band = the bottom drop target
    });

    const moved = zonePane('bottom', 'tw-move-a');
    await expect(moved).toBeVisible({ timeout: 8000 });
    expect(await moved.getAttribute('data-pane-visible')).toBe('true');
    await expect(moved).toContainText('MOVED_MARK');
    await expect(stripTab('tw-move-a')).toHaveCount(0);
    await expect(welcome()).toBeVisible(); // the center fell empty
  });

  test('a resize drag released at rest refits the terminal in the zone', async ({
    page,
  }) => {
    await createSession(page, 'tw-fit-a');
    await waitForTerminalConnected(page);

    // Home the terminal in the bottom band, where a drag sizes it by height.
    const dockBox = await page.locator('[data-workspace-dock]').boundingBox();
    if (!dockBox) throw new Error('no dock column');
    await dragStripTabToPoint('tw-fit-a', {
      x: dockBox.x + dockBox.width / 2,
      y: dockBox.y + dockBox.height - 40,
    });
    await expect(zonePane('bottom', 'tw-fit-a')).toBeVisible({ timeout: 8000 });
    await page.waitForTimeout(600); // the move's own refit lands first

    const before = await terminalGrid(page);
    expectFitted(before);

    // Shrink the band and let the pointer come to rest well past the throttled
    // follow step: the release size is already the size the frame holds, so the
    // release leaves the hosts no size change to observe.
    const handle = page.locator(
      '[data-context-zone="bottom"] [role="separator"]',
    );
    const box = await handle.boundingBox();
    if (!box) throw new Error('no bottom zone handle');
    // The welcome form's content can extend below the center host's bottom
    // edge (dock styling eras vary) and shadow the separator's hit box —
    // resolve the drag start where hit-testing actually lands on the handle.
    const grab = await page.evaluate(
      ({ x, y, width: w, height: h }) => {
        // Floating content (the welcome form band) can shadow the middle of
        // the handle in some dock styling eras; edges stay grabbable. Scan
        // edges first, then the full span.
        const fs = [0.05, 0.95, 0.1, 0.9, 0.5, 0.2, 0.8, 0.3, 0.7, 0.4, 0.6];
        for (let dy = 1; dy < h; dy++) {
          for (const f of fs) {
            const gx = Math.round(x + w * f);
            const gy = y + dy;
            const el = document.elementFromPoint(gx, gy) as HTMLElement | null;
            if (el?.closest?.('[role="separator"]')) return { x: gx, y: gy };
          }
        }
        return null;
      },
      box,
    );
    if (!grab) throw new Error('no unshadowed point on the bottom zone handle');
    await page.mouse.move(grab.x, grab.y);
    await page.mouse.down();
    await page.mouse.move(grab.x, grab.y + 116, { steps: 8 });
    await page.waitForTimeout(700);

    // While the handle is down the terminal holds its grid — no reflow per
    // follow step — even though its box is already far shorter than that grid.
    const mid = await terminalGrid(page);
    expect(mid.height).toBeLessThan(before.height - 60);
    expect(mid.rows).toBe(before.rows);
    expect(mid.rows).toBeGreaterThan(mid.wantRows);
    await page.mouse.up();

    // The release refits it. With no size change left for an observer to catch,
    // only the frame's settle notice can, so a stale grid here is the bug.
    let after = mid;
    await expect
      .poll(
        async () => {
          after = await terminalGrid(page);
          return after.rows === after.wantRows && after.cols === after.wantCols;
        },
        {
          timeout: 5000,
          message: 'the terminal kept its pre-drag grid after the release',
        },
      )
      .toBe(true);
    expect(after.rows).toBeLessThan(before.rows);

    // The PTY followed the panel: `stty size` answers in rows and columns.
    await typeInTerminal(page, 'stty size\n', 'tw-fit-a');
    await expectTerminalOutput(page, `${after.rows} ${after.cols}`);
  });

  test('the zone tab menu moves a zoned terminal back to the center', async ({
    page,
  }) => {
    await createSession(page, 'tw-back-a');
    await waitForTerminalConnected(page);
    const dockBox = await page.locator('[data-workspace-dock]').boundingBox();
    if (!dockBox) throw new Error('no dock column');
    await dragStripTabToPoint('tw-back-a', {
      x: dockBox.x + dockBox.width / 2,
      y: dockBox.y + dockBox.height - 40,
    });
    await expect(zonePane('bottom', 'tw-back-a')).toBeVisible({ timeout: 8000 });

    await page.locator('[data-zone-tab="terminal::tw-back-a"]').click({ button: 'right' });
    await page
      .getByRole('menuitem', { name: 'Move to center' })
      .click();
    await expect(stripTab('tw-back-a')).toBeVisible();
    await expect(pane('tw-back-a')).toBeVisible();
    expect(await pane('tw-back-a').getAttribute('data-pane-visible')).toBe(
      'true',
    );
  });

  test('a further terminal joins the same zone as a tab; one stays visible', async ({
    page,
  }) => {
    await createSession(page, 'tw-cap-a');
    await waitForTerminalConnected(page);
    await createSession(page, 'tw-cap-b');
    await waitForTerminalConnected(page);

    const dockBox = await page.locator('[data-workspace-dock]').boundingBox();
    if (!dockBox) throw new Error('no dock column');
    await dragStripTabToPoint('tw-cap-a', {
      x: dockBox.x + dockBox.width / 2,
      y: dockBox.y + dockBox.height - 40,
    });
    await dragStripTabToPoint('tw-cap-b', {
      x: dockBox.x + dockBox.width / 2,
      y: dockBox.y + dockBox.height - 40,
    });

    // Both are bottom-zone tabs; only the newest is shown. The center is empty.
    await expect(page.locator('[data-zone-tab="terminal::tw-cap-a"]')).toBeVisible();
    await expect(page.locator('[data-zone-tab="terminal::tw-cap-b"]')).toBeVisible();
    const visibleBottom = page.locator(
      '[data-context-zone="bottom"] .ttyd-pane[data-pane-visible="true"]',
    );
    await expect(visibleBottom).toHaveCount(1);
    await expect(visibleBottom).toContainText(''); // sanity: a pane is shown
    expect(await visibleBottom.getAttribute('data-pane-id')).toBe('tw-cap-b');
    // Cap total: nothing displaced other regions (right zone still hosts a panel).
    await expect(
      page.locator('[data-context-zone="right"] .ttyd-zone__body'),
    ).toBeVisible();
  });

  test('strip reorder persists across reload; reload restores the arrangement', async ({
    page,
  }) => {
    await createSession(page, 'tw-ord-a');
    await waitForTerminalConnected(page);
    await createSession(page, 'tw-ord-b');
    await waitForTerminalConnected(page);
    await createSession(page, 'tw-ord-c');
    await waitForTerminalConnected(page);

    // Drag A onto C's slot: order becomes B, A, C… then C, B, A via two drags.
    const boxB = await stripTab('tw-ord-b').boundingBox();
    if (!boxB) throw new Error('no box B');
    await dragStripTabToPoint('tw-ord-a', {
      x: boxB.x + boxB.width / 2,
      y: boxB.y + boxB.height / 2,
    });
    await expect(page.locator('[data-zone-tabs="center"] [data-zone-tab]').first()).toHaveText(
      /tw-ord-b/,
      { timeout: 8000 },
    );

    // Move C to the bottom zone as well, then reload: order + placement restore.
    const dockBox = await page.locator('[data-workspace-dock]').boundingBox();
    if (!dockBox) throw new Error('no dock column');
    await dragStripTabToPoint('tw-ord-c', {
      x: dockBox.x + dockBox.width / 2,
      y: dockBox.y + dockBox.height - 40,
    });

    // Precondition: all three sessions are alive right before the reload.
    const alive = await page.request.get(
      '/api/sessions?pageSize=100&pageNumber=1',
    );
    expect((await alive.json()).sessions.length).toBeGreaterThanOrEqual(3);

    await page.reload();
    await expect(stripTab('tw-ord-b')).toBeVisible({ timeout: 8000 });
    const order = await page
      .locator('[data-zone-tabs="center"] [data-zone-tab]')
      .evaluateAll((els) =>
        els.map((el) => el.getAttribute('data-zone-tab')),
      );
    expect(order).toEqual(['terminal::tw-ord-b', 'terminal::tw-ord-a']);
    await expect(zonePane('bottom', 'tw-ord-c')).toBeVisible();
  });

  test('explorer and search open files into the editor surface with tabs', async ({
    page,
  }) => {
    // Files surface lives in the right zone (rail entry "Files").
    await page.getByRole('button', { name: 'Files', exact: true }).click();
    const row = page
      .getByRole('treeitem', { name: /package\.json/ })
      .first();
    await expect(row).toBeVisible({ timeout: 8000 });
    await row.click();
    const editorPane = page.locator(
      '[data-context-zone="right"] .ttyd-pane[data-pane-surface="editor"][data-pane-id="package.json"]',
    );
    await expect(editorPane).toBeVisible({ timeout: 8000 });
    // The editor's zone renders as the floating card variant.
    await expect(
      page.locator('[data-context-zone="right"][data-floating-zone]'),
    ).toBeVisible();
    await expect(page.locator('[data-zone-tab="editor::package.json"]')).toBeVisible();

    // Second file via search: both are tabs of the editor surface.
    await page.getByRole('button', { name: 'Search', exact: true }).click();
    await page.getByRole('textbox', { name: /^Name/i }).fill('terminal-workspace');
    const hit = page
      .locator('button', { hasText: 'terminal-workspace.spec.ts' })
      .first();
    await expect(hit).toBeVisible({ timeout: 8000 });
    await hit.click();
    await expect(
      page.locator('[data-zone-tab="editor::e2e/terminal-workspace.spec.ts"]'),
    ).toBeVisible({ timeout: 8000 });
    await expect(
      page.locator('[data-zone-tab="editor::package.json"]'),
    ).toBeVisible();
  });

  test('the git panel opens diffs into the diff surface', async ({ page }) => {
    // The git panel follows the active session and its cwd; spin up a
    // throwaway repo in the workspace and dirty it.
    await createSession(page, 'tw-git-host');
    await waitForTerminalConnected(page);
    await typeInTerminal(
      page,
      'rm -rf tw-gitrepo; mkdir -p tw-gitrepo && cd tw-gitrepo && git init -q' +
        " && printf 'a\\n' > f.txt && git add -A" +
        ' && GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@e GIT_COMMITTER_NAME=t' +
        ' GIT_COMMITTER_EMAIL=t@e git commit -qm init && printf b >> f.txt\n',
    );
    await page.waitForTimeout(1500); // let OSC7 land the new cwd
    await page.getByRole('button', { name: 'Git', exact: true }).click();
    await page.getByRole('button', { name: 'Refresh Git' }).click();
    const change = page.getByRole('treeitem', { name: /f\.txt/ }).last();
    await expect(change).toBeVisible({ timeout: 12_000 });
    await change.click();
    await expect(
      page.locator('.ttyd-pane[data-pane-surface="diff"]').first(),
    ).toBeVisible({ timeout: 10_000 });
    await typeInTerminal(page, 'cd .. && rm -rf tw-gitrepo\n');
  });
});
