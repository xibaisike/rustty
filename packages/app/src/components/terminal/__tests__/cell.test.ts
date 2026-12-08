import { describe, expect, test } from "vitest";
import { blankCell, createCell } from "../cell";
import type { HistoryCell } from "../xterm/protocol/types";

const CM_P256 = 0x2000000;
const CM_MASK = 0x3000000;
const FG_BOLD = 0x8000000;
const FG_UNDERLINE = 0x10000000;

function makeCell(overrides: Partial<HistoryCell> = {}): HistoryCell {
  return { ...blankCell(), text: "x", ...overrides };
}

describe("createCell stale rendering", () => {
  test("stale cells render in the muted palette color (brightBlack)", () => {
    const cell = createCell(
      makeCell({
        stale: true,
        fg: { kind: "Rgb", value: [200, 10, 10] },
        bg: { kind: "Indexed", value: 4 },
      }),
    );
    expect(cell.fg & CM_MASK).toBe(CM_P256);
    expect(cell.fg & 0xff).toBe(8);
    // Background is untouched.
    expect(cell.bg & CM_MASK).toBe(CM_P256);
    expect(cell.bg & 0xff).toBe(4);
  });

  test("fresh cells keep their own foreground", () => {
    const cell = createCell(
      makeCell({ fg: { kind: "Indexed", value: 242 } }),
    );
    expect(cell.fg & CM_MASK).toBe(CM_P256);
    expect(cell.fg & 0xff).toBe(242);
  });

  test("stale rendering preserves other attributes", () => {
    const cell = createCell(
      makeCell({ stale: true, bold: true, underline: true }),
    );
    expect(cell.fg & FG_BOLD).toBe(FG_BOLD);
    expect(cell.fg & FG_UNDERLINE).toBe(FG_UNDERLINE);
  });

  test("stale and fresh cells carry identical text for selection and copy", () => {
    for (const text of ["x", "a\u{301}b", "中"]) {
      const fresh = createCell(makeCell({ text }));
      const stale = createCell(makeCell({ text, stale: true }));
      expect(stale.content).toBe(fresh.content);
      expect(stale.combinedData).toBe(fresh.combinedData);
    }
  });

  test("blankCell is not stale", () => {
    expect(blankCell().stale).toBe(false);
  });
});