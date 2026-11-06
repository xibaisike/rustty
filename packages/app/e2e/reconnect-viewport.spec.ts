import { test, expect, type WebSocketRoute } from '@playwright/test';
import {
  waitForTerminalConnected,
  typeInTerminal,
  createSession,
  expectTerminalOutput,
} from './helpers';

test.setTimeout(60000);

type P = import('@playwright/test').Page;

// xterm 6.x scrolls on the vs-base scrollable element, so
// `.xterm-viewport.scrollTop` never moves. Read the public row position of
// the viewport instead and scale it to pixels so the comparisons below can
// keep their one-row error budget.
const scrollTopOf = (page: P) =>
  page.evaluate(() => {
    const term = (window as any).term as
      | {
          buffer: { active: { viewportY: number } };
          _core: {
            _renderService: {
              dimensions: { css: { cell: { width: number; height: number } } };
            };
          };
        }
      | undefined;
    if (!term) return -1;
    return term.buffer.active.viewportY * term._core._renderService.dimensions.css.cell.height;
  });

async function wheel(page: P, deltaY: number, times: number) {
  const screen = page.locator('.xterm-screen').first();
  const box = await screen.boundingBox();
  if (!box) throw new Error('no screen box');
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  for (let i = 0; i < times; i++) {
    await page.mouse.wheel(0, deltaY);
    await page.waitForTimeout(60);
  }
}

test.describe('reconnect viewport restoration', () => {
  test.beforeEach(async ({ request }) => {
    const res = await request.get('/api/sessions?pageSize=100&pageNumber=1');
    if (res.ok()) {
      const data = await res.json();
      for (const s of data.sessions || []) {
        await request.delete(`/api/sessions/${encodeURIComponent(s.name)}`);
      }
    }
  });

  // A ws reconnect rebuilds the buffer from placeholders. The user must keep
  // their reading position instead of being dumped back at the bottom, and
  // the restored view must be paged in from history, not left blank.
  test('ws reconnect preserves the scrolled-up viewport', async ({ page }) => {
    const sockets: { client: WebSocketRoute; server: WebSocketRoute }[] = [];
    await page.routeWebSocket(/\/ws/, (ws) => {
      const server = ws.connectToServer();
      sockets.push({ client: ws, server });
      ws.onMessage((m) => server.send(m));
      server.onMessage((m) => ws.send(m));
      ws.onClose((code, reason) => server.close({ code, reason }));
      server.onClose((code, reason) => ws.close({ code, reason }));
    });

    await page.goto('/?mode=session&rendererType=dom');
    await createSession(page, 'scroll-repro');
    await page.getByRole('list', { name: 'Sessions' }).getByRole('listitem').click();
    await waitForTerminalConnected(page);
    await expect.poll(() => sockets.length, { timeout: 10000 }).toBe(1);

    // Build a few hundred rows of scrollback.
    await typeInTerminal(page, 'seq 1 400\n');
    await expectTerminalOutput(page, '400');
    await page.waitForTimeout(400);

    // Scroll deep into history, then settle where a user would be reading.
    await wheel(page, -450, 30);
    await page.waitForTimeout(600);
    await wheel(page, 450, 6);
    await page.waitForTimeout(400);
    const midBefore = await scrollTopOf(page);
    expect(midBefore).toBeGreaterThan(0);

    // Simulate a network drop: close both legs of the routed ws.
    const current = sockets[sockets.length - 1];
    current.client.close({ code: 1006, reason: 'simulated drop' });
    current.server.close({ code: 1006, reason: 'simulated drop' });

    // The client auto-reconnects; wait for the handshake and the history
    // paging chain it triggers to settle.
    await expect.poll(() => sockets.length, { timeout: 10000 }).toBe(2);
    await page.waitForTimeout(3000);

    // The viewport stays where the user was reading — roughly the same rows,
    // one row-height of slack for rounding.
    const scrollAfter = await scrollTopOf(page);
    expect(Math.abs(scrollAfter - midBefore)).toBeLessThanOrEqual(20);

    // The restored position shows real history rows (paged in), not blank
    // placeholders: `seq` printed one number per row, so the visible top row
    // holds the historic line at roughly the restored buffer row (wheel feel
    // differs per engine generation, so assert against the live viewport row
    // rather than a fixed line-number window).
    const restoredRow = await page.evaluate(() => {
      const term = (window as any).term as any;
      return term.buffer.active.viewportY as number;
    });
    expect(restoredRow).toBeGreaterThan(0);
    const visibleFirstLine = (await page.locator('.xterm-rows').innerText())
      .split('\n')[0]
      .trim();
    const visibleSeq = parseInt(visibleFirstLine, 10);
    expect(Number.isFinite(visibleSeq)).toBe(true);
    expect(Math.abs(visibleSeq - restoredRow), `top row ${visibleSeq} vs viewport row ${restoredRow}`).toBeLessThanOrEqual(4);
    expect(visibleSeq).toBeGreaterThanOrEqual(100);

    // The terminal still works afterwards.
    await typeInTerminal(page, 'echo alive-$((40+2))\n');
    await expectTerminalOutput(page, 'alive-42');

    // ...and further paging stays anchored instead of jumping to the bottom:
    // typing re-anchors onto the live tail, so compare against the running
    // buffer position instead of the pre-type location (wheel pacing differs
    // per engine's smooth-scroll aggregation).
    await wheel(page, -450, 12);
    await page.waitForTimeout(900);
    const posAfterWheel = await page.evaluate(() => {
      const term = (window as any).term as any;
      return {
        viewportY: term.buffer.active.viewportY as number,
        baseY: term.buffer.active.baseY as number,
      };
    });
    // Scrolled off the bottom — paging did not snap back to the live tail.
    expect(posAfterWheel.viewportY).toBeLessThan(posAfterWheel.baseY);
    await wheel(page, -450, 6);
    await page.waitForTimeout(600);
    const posAgain = await page.evaluate(
      () => ((window as any).term as any).buffer.active.viewportY as number,
    );
    expect(posAgain).toBeLessThanOrEqual(posAfterWheel.viewportY);
  });

  // When the user was following the live tail, a reconnect must still land
  // at the bottom.
  test('ws reconnect keeps followers at the bottom', async ({ page }) => {
    const sockets: { client: WebSocketRoute; server: WebSocketRoute }[] = [];
    await page.routeWebSocket(/\/ws/, (ws) => {
      const server = ws.connectToServer();
      sockets.push({ client: ws, server });
      ws.onMessage((m) => server.send(m));
      server.onMessage((m) => ws.send(m));
      ws.onClose((code, reason) => server.close({ code, reason }));
      server.onClose((code, reason) => ws.close({ code, reason }));
    });

    await page.goto('/?mode=session&rendererType=dom');
    await createSession(page, 'follow-repro');
    await page.getByRole('list', { name: 'Sessions' }).getByRole('listitem').click();
    await waitForTerminalConnected(page);
    await expect.poll(() => sockets.length, { timeout: 10000 }).toBe(1);

    await typeInTerminal(page, 'seq 1 400\n');
    await expectTerminalOutput(page, '400');
    await page.waitForTimeout(400);

    const bottomBefore = await scrollTopOf(page);

    const current = sockets[sockets.length - 1];
    current.client.close({ code: 1006, reason: 'simulated drop' });
    current.server.close({ code: 1006, reason: 'simulated drop' });

    await expect.poll(() => sockets.length, { timeout: 10000 }).toBe(2);
    await page.waitForTimeout(1000);

    const bottomAfter = await scrollTopOf(page);
    expect(bottomAfter).toBeGreaterThan(0);
    expect(Math.abs(bottomAfter - bottomBefore)).toBeLessThanOrEqual(20);

    await typeInTerminal(page, 'echo follow-alive\n');
    await expectTerminalOutput(page, 'follow-alive');
  });
});
