import { test, expect } from '@playwright/test';
import { createSession, typeInTerminal } from './helpers';

/**
 * Engine renderer smoke (upgrade-xterm-v6): the app defaults to the webgl
 * renderer and the dom fallback chain must keep a session interactive. All
 * other suites pin `rendererType=dom`, which is why these two boots stay.
 * Runtime WebGL context-loss cannot be forced headlessly (SwiftShader keeps
 * software GL alive), so the fallback-on-failure branch is covered by the
 * dom boot below plus the console-log contract.
 */

test.setTimeout(60000);

async function wipeSessions(request: import('@playwright/test').APIRequestContext) {
  const res = await request.get('/api/sessions?pageSize=100&pageNumber=1');
  if (res.ok()) {
    const data = await res.json();
    for (const s of data.sessions || []) {
      await request.delete(`/api/sessions/${encodeURIComponent(s.name)}`);
    }
  }
}

async function roundtripEcho(page: import('@playwright/test').Page, marker: string) {
  await expect(page.locator('.terminal.xterm')).toBeVisible({ timeout: 8000 });
  await typeInTerminal(page, `echo ${marker}\n`);
  await expect
    .poll(async () =>
      page.evaluate(() =>
        ((window as any).term as any)
          .printScrollbakBuffer()
          .join('\n')
          .includes((window as any).__roundtripMarker),
      ),
      { timeout: 8000 },
    )
    .toBe(true);
}

test('webgl renderer loads and the terminal stays interactive', async ({
  page,
  request,
}) => {
  await page.addInitScript((marker) => {
    (window as any).__roundtripMarker = marker;
  }, 'renderer-webgl-alive-42');
  const logs: string[] = [];
  page.on('console', (m) => {
    const t = m.text();
    if (t.includes('[ttyd]') && t.includes('renderer')) logs.push(t);
  });
  await wipeSessions(request);
  await page.goto('/?mode=session');
  await expect(page.locator('[data-welcome-overlay]')).toBeVisible({ timeout: 8000 });
  await createSession(page, 'rv-webgl');
  await roundtripEcho(page, 'renderer-webgl-alive-42');
  // The default rendererType is webgl; the addon reports it, and canvases
  // (not .xterm-rows) carry the rendering under it.
  expect(
    logs.some((l) => l.includes('WebGL renderer loaded')),
    `expected a WebGL-load log, got: ${JSON.stringify(logs)}`,
  ).toBe(true);
  const canvasCount = await page.evaluate(
    () => (document.querySelector('.terminal.xterm') as HTMLElement | null)?.querySelectorAll('canvas').length ?? 0,
  );
  expect(canvasCount).toBeGreaterThan(0);
});

test('dom renderer path stays interactive', async ({ page, request }) => {
  await page.addInitScript((marker) => {
    (window as any).__roundtripMarker = marker;
  }, 'renderer-dom-alive-7');
  await wipeSessions(request);
  await page.goto('/?mode=session&rendererType=dom');
  await expect(page.locator('[data-welcome-overlay]')).toBeVisible({ timeout: 8000 });
  await createSession(page, 'rv-dom');
  await expect(page.locator('.xterm-rows')).toBeVisible({ timeout: 8000 });
  await roundtripEcho(page, 'renderer-dom-alive-7');
});
