import { expect, test } from "@playwright/test";
import { typeInTerminal, waitForTerminal } from "../helpers";

const LOADING = "Loading";
const READY = "> ready";

test.describe("ink_agent", () => {
  const FIXTURE_1 = "e2e/fixtures/ink-agent";

  test.beforeEach(async ({ page }) => {
    await page.goto("/?mode=solo&rendererType=dom");
    await waitForTerminal(page);
    const tasks = [
      page.waitForTimeout(500),
      page.setViewportSize({ width: 400, height: 250 }),
    ];
    await Promise.all(tasks);
  });

  // The fixture shows a spinner, then swaps it for content taller than the
  // screen, which makes ink clear the terminal and redraw everything. A clear
  // that lands in a frame of its own shows as a blank screen, and a partially
  // applied redraw shows as a viewport that differs from the settled one.
  // Only the viewport is compared: scrolled-off lines live in lazily loaded
  // scrollback and are not part of what the screen shows.
  test("solo: no flicker after loading animation", async ({ page }) => {
    test.setTimeout(20000);
    await typeInTerminal(page, "ls -l \n");

    await page.evaluate(() => {
      const term = (window as any).term;
      const frames: string[] = [];
      const capture = () => {
        const buffer = term.buffer.active;
        const rows: string[] = [];
        for (
          let row = Math.max(0, buffer.length - term.rows);
          row < buffer.length;
          row++
        ) {
          rows.push(buffer.getLine(row)?.translateToString(true) ?? "");
        }
        frames.push(rows.join("\n"));
        if (frames.length < 1500) requestAnimationFrame(capture);
      };
      requestAnimationFrame(capture);
      (window as any).__inkFrames = frames;
    });

    await typeInTerminal(page, `node ${FIXTURE_1}/dist/index.js\n`);

    await expect
      .poll(
        async () =>
          page.evaluate(() =>
            ((window as any).__inkFrames as string[]).some((f) =>
              f.includes("> ready"),
            ),
          ),
        { timeout: 8000 },
      )
      .toBe(true);
    await page.waitForTimeout(1500);

    const frames = await page.evaluate<string[]>(
      () => (window as any).__inkFrames,
    );
    const readyIdx = frames.findIndex((f) => f.includes(READY));
    let lastLoadingIdx = -1;
    frames.forEach((f, i) => {
      if (f.includes(LOADING)) lastLoadingIdx = i;
    });
    expect(readyIdx, "ready line never appeared").toBeGreaterThan(-1);

    for (const [i, frame] of frames
      .slice(lastLoadingIdx + 1, readyIdx)
      .entries()) {
      expect(frame.trim(), `frame ${lastLoadingIdx + 1 + i}`).not.toBe("");
    }

    const after = frames.slice(readyIdx);
    expect(after.length).toBeGreaterThan(10);
    const settled = after[after.length - 1];
    expect(settled).toContain(READY);
    expect(settled).not.toContain(LOADING);
    for (const [i, frame] of after.entries()) {
      expect(frame, `frame ${readyIdx + i}`).toBe(settled);
    }
  });
});
