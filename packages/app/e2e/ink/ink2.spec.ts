import { expect, test } from "@playwright/test";
import { typeInTerminal, waitForTerminal } from "../helpers";

test.describe("ink_agent", () => {
  test.beforeEach(async ({ page }) => {
    await page.goto("/?mode=solo&rendererType=dom");
    await waitForTerminal(page);
    const tasks = [
      page.waitForTimeout(500),
      page.setViewportSize({ width: 400, height: 250 }),
    ];
    await Promise.all(tasks);
  });

  /**
   * The server owns the scrollback: it grows while output is produced and
   * shrinks again when a program clears the screen. The client mirrors those
   * changes by removing the rows the server no longer keeps.
   *
   * Capping xterm's `lines.maxLength` below `lines.length` breaks the
   * CircularList invariant: the backing array is rebuilt with fewer slots
   * than the list holds, and the following splice cascades until every slot
   * points at the same BufferLine. The screen frame addon then writes that
   * one line in place, so the same row is painted on every screen row.
   */
  test("solo: screen rows stay intact when the server drops its scrollback", async ({
    page,
  }) => {
    test.setTimeout(30000);

    const readState = async () =>
      page.evaluate(() => {
        const term = (window as any).term;
        const buffer = term.buffer.active;
        const rows: string[] = [];
        for (let y = 0; y < term.rows; y++) {
          const line = buffer.getLine(buffer.viewportY + y);
          rows.push(line ? line.translateToString(true) : "");
        }
        const lines = term._core._bufferService.buffers.normal.lines;
        return {
          rows,
          termRows: term.rows,
          length: lines.length,
          maxLength: lines.maxLength,
        };
      });

    // Grow the scrollback well past the viewport ...
    await typeInTerminal(page, "seq 1 100\n");
    await page.waitForTimeout(500);
    const grown = await readState();
    expect(grown.length, "the scrollback did not grow").toBeGreaterThan(
      grown.termRows,
    );

    // ... then drop it again, so the client has to remove rows.
    await typeInTerminal(page, "clear\n");
    await expect
      .poll(async () => (await readState()).length, { timeout: 10000 })
      .toBeLessThan(grown.length);

    // Unique markers, so a repeated screen row shows up in the output.
    await typeInTerminal(page, "seq -f 'line-%g' 1 8\n");
    await expect
      .poll(
        async () =>
          (await readState()).rows.some((row) => row.includes("line-8")),
        { timeout: 10000 },
      )
      .toBe(true);

    const state = await readState();

    // xterm's CircularList requires length <= maxLength.
    expect(
      state.length,
      `buffer length ${state.length} exceeds maxLength ${state.maxLength}`,
    ).toBeLessThanOrEqual(state.maxLength);

    // Every visible row carries its own content: the screen must not repeat.
    const filled = state.rows.filter((row) => row.trim() !== "");
    expect(
      new Set(filled).size,
      `duplicated screen rows: ${JSON.stringify(filled)}`,
    ).toBe(filled.length);

    // Each marker is on the screen exactly once.
    for (let index = 1; index <= 8; index++) {
      const marker = `line-${index}`;
      expect(
        state.rows.filter((row) => row.includes(marker)).length,
        `marker ${marker} repeated`,
      ).toBe(1);
    }
  });
});
