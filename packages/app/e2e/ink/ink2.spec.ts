import { test, expect } from '@playwright/test';
import { waitForTerminal, typeInTerminal, createSession } from '../helpers';

test.describe('ink_agent', () => {
  const FIXTURE_1 = 'e2e/fixtures/ink-agent';

  test.beforeEach(async ({ page }) => {
    await page.goto('/?rendererType=dom');
    await createSession(page, 'test');
    await waitForTerminal(page);
    const tasks = [page.waitForTimeout(500), page.setViewportSize({ width: 400, height: 250 })];
    await Promise.all(tasks);
  });

  test('ink2 resizes', async ({ page }) => {
    await typeInTerminal(page, 'ls -l \n');
    await typeInTerminal(page, `node ${FIXTURE_1}/dist/index.js\n`);
    await page.waitForTimeout(3000);

    for (let i = 0; i < 12; i++) {
      const [base_w, base_h] = i % 2 ? [500, 400] : [200, 400];
      const width = base_w + Math.floor(Math.random() * 500);
      const height = base_h + Math.floor(Math.random() * 600);
      await page.setViewportSize({ width, height });
      await page.waitForTimeout(500);
    }

    // Retry reading scrollback until ink's re-render after the last erase has settled.
    // Between erase (OSC 133;R) and ink's re-render there's a brief gap where ghost text is absent.
    let scrollbackContent = '', _buffer = [] as string[];
    for (let attempt = 0; attempt < 5; attempt++) {
      if (attempt > 0) await page.waitForTimeout(500);
      const lines = await page.evaluate<string[]>(() => (window as any).term.printScrollbakBuffer());
      if (lines?.some(line => line.includes('用户惊恐地发现'))) {
        scrollbackContent = lines.join('\n');
        _buffer = lines;
        break;
      };
    }

    expect(scrollbackContent).toContain('package.json');
    expect(scrollbackContent).toContain('tsconfig.json');
    expect(scrollbackContent).toContain('vite.config.ts');
    expect(scrollbackContent).toContain('src');

    expect(scrollbackContent.split('用户惊恐地发现').length - 1).toBe(1);

    const fixtureIdx = _buffer.findIndex((i) => i.includes(FIXTURE_1));
    const ghostIdx = _buffer.findIndex((i) => i.includes('用户惊恐地发现'));
    expect(ghostIdx).toEqual(fixtureIdx + 1);
  });
});
