import { test, expect } from '@playwright/test';
import { waitForTerminalConnected, typeInTerminal } from './helpers';

// Idle heartbeat (change add-terminal-idle-heartbeat): the real client must
// emit one 1-byte '6' frame per ping interval while both directions are
// silent, suppress beats under continuous input, and never see a reply.
// The e2e webServer runs ttyd without -P, i.e. the default 5s interval.
//
// Timing model: the timer starts when SET_PREFERENCES lands (just after
// open); the first tick (+5s) typically sees the attach handshake traffic
// and skips, so the first beat lands at ~+10s, then every ~5s.

const PING_BYTE = 0x36; // "6"

test.describe('terminal idle heartbeat', () => {
  test.describe.configure({ timeout: 60000 });

  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      const w = window as unknown as {
        __hbBeats: number[];
        __hbRecv: { t: number; first: number; len: number }[];
      };
      w.__hbBeats = [];
      w.__hbRecv = [];
      const Orig = window.WebSocket;
      const origSend = Orig.prototype.send;
      Orig.prototype.send = function (data: unknown) {
        if (String(this.url).includes('/ws')) {
          let bytes: Uint8Array | null = null;
          if (data instanceof Uint8Array) bytes = data;
          else if (data instanceof ArrayBuffer) bytes = new Uint8Array(data);
          else if (typeof data === 'string') bytes = new TextEncoder().encode(data);
          if (bytes && bytes.length === 1 && bytes[0] === 0x36) w.__hbBeats.push(Date.now());
        }
        return origSend.call(this, data as string | ArrayBufferLike | ArrayBufferView);
      };
      (window as any).WebSocket = class extends Orig {
        constructor(url: string | URL, protocols?: string | string[]) {
          super(url, protocols);
          if (String(url).includes('/ws')) {
            this.addEventListener('message', (ev: MessageEvent) => {
              if (ev.data instanceof ArrayBuffer) {
                const view = new Uint8Array(ev.data);
                w.__hbRecv.push({ t: Date.now(), first: view[0], len: view.length });
              }
            });
          }
        }
      };
    });
  });

  test('beats once per interval while fully idle, and never receives a reply', async ({ page }) => {
    await page.goto('/?mode=solo&rendererType=dom');
    await waitForTerminalConnected(page);
    // Let the connection go fully quiet and watch past the first two beats.
    await page.waitForTimeout(17000);

    const beats = await page.evaluate(() => (window as any).__hbBeats);
    expect(beats.length, `expected >=2 beats in 17s at a 5s cadence, got ${beats.length}`)
      .toBeGreaterThanOrEqual(2);
    expect(beats.length).toBeLessThanOrEqual(4);

    // Consecutive beats are spaced by (roughly) one interval, never bursty.
    for (let i = 1; i < beats.length; i++) {
      const gap = beats[i] - beats[i - 1];
      expect(gap, `beat gap ${gap}ms at index ${i}`).toBeGreaterThanOrEqual(4000);
      expect(gap).toBeLessThanOrEqual(7000);
    }

    // The server must not answer beats: no '6'-prefixed received frame.
    const replies = await page.evaluate(
      () => (window as any).__hbRecv.filter((f: any) => f.first === 0x36).length,
    );
    expect(replies).toBe(0);
  });

  test('continuous typing suppresses all beats', async ({ page }) => {
    await page.goto('/?mode=solo&rendererType=dom');
    await waitForTerminalConnected(page);

    // Baseline first: beat at least one within ~12s so the loop is proven
    // armed before we assert the suppression window.
    await page.waitForTimeout(12000);
    const baseline = await page.evaluate(() => (window as any).__hbBeats.length);
    expect(baseline).toBeGreaterThanOrEqual(1);

    await page.evaluate(() => {
      (window as any).__hbBeats = [];
    });
    // One keystroke every ~1.5s for 12s: longer than two intervals without silence.
    for (let i = 0; i < 8; i++) {
      await typeInTerminal(page, 'a');
      await page.waitForTimeout(1500);
    }
    const during = await page.evaluate(() => (window as any).__hbBeats.length);
    expect(during).toBe(0);
  });
});
