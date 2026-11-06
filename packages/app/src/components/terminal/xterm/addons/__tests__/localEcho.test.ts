import { Terminal } from "@xterm/xterm";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { LocalEchoAddon } from "../localEcho";
import {
  FrameContext,
  FrameCoverage,
  ScreenFrameAddon,
  ScreenFrameHook,
} from "../screenFrame";

interface MockCell {
  content: number;
  combinedData: string;
  fg: number;
  bg: number;
  extended: {
    ext: number;
    underlineStyle: number;
    underlineColor: number;
    urlId: number;
  };
}

interface MockLine extends Array<MockCell> {
  length: number;
  isWrapped: boolean;
  setCell(index: number, cell: MockCell): void;
  loadCell(index: number, cell: MockCell): MockCell;
}

interface MockLines {
  length: number;
  _data: (MockLine | undefined)[];
  get(index: number): MockLine | undefined;
  set(index: number, line: MockLine | undefined): void;
  push(line: MockLine): void;
}

const BLANK_CONTENT = 1 << 22; // space, width 1

function blankCell(overrides: Partial<MockCell> = {}): MockCell {
  return {
    content: BLANK_CONTENT,
    combinedData: "",
    fg: 0,
    bg: 0,
    extended: { ext: 0, underlineStyle: 0, underlineColor: 0, urlId: 0 },
    ...overrides,
  };
}

function makeLine(cols: number, fill?: (index: number) => MockCell): MockLine {
  const cells: MockCell[] = Array.from({ length: cols }, (_, i) =>
    fill ? fill(i) : blankCell(),
  );
  const line = Object.assign(cells, {
    isWrapped: false,
    setCell: (index: number, cell: MockCell) => {
      line[index] = cell;
    },
    loadCell: (index: number, cell: MockCell) => Object.assign(cell, line[index]),
  }) as MockLine;
  return line;
}

function makeLines(): MockLines {
  const lines = {
    length: 0,
    _data: [] as (MockLine | undefined)[],
    get: (index: number) => lines._data[index],
    set: (index: number, line: MockLine | undefined) => {
      lines._data[index] = line;
      lines.length = Math.max(lines.length, index + 1);
    },
    push: (line: MockLine) => {
      lines._data.push(line);
      lines.length = lines._data.length;
    },
  } as MockLines;
  return lines;
}

function makeBuffer(cols: number, rows: number) {
  const lines = makeLines();
  for (let i = 0; i < rows; i++) lines.push(makeLine(cols));
  return {
    cols,
    rows,
    lines,
    ybase: 0,
    ydisp: 0,
    y: 0,
    x: 0,
    scrollTop: 0,
    scrollBottom: rows - 1,
    getNullCell: () => blankCell(),
    getBlankLine: () => makeLine(cols),
  };
}

function makeMockTerminal(cols = 80, rows = 24) {
  const buffer = makeBuffer(cols, rows);
  const buffers = {
    active: buffer,
    normal: buffer,
    alt: makeBuffer(cols, rows),
    activateNormalBuffer: vi.fn(),
    activateAltBuffer: vi.fn(),
  };
  const dirty = {
    markRangeDirty: vi.fn(),
    markAllDirty: vi.fn(),
    markDirty: vi.fn(),
    clearRange: vi.fn(),
  };
  const refresh = vi.fn();
  const terminal = {
    rows,
    cols,
    refresh,
    _core: {
      _bufferService: {
        buffer,
        buffers,
        cols,
        rows,
        isUserScrolling: false,
      },
      _inputHandler: { _dirtyRowTracker: dirty },
    },
  } as unknown as Terminal & { refresh: ReturnType<typeof vi.fn> };
  return { terminal, buffer, dirty, refresh };
}

function makeContext(overrides: Partial<FrameContext> = {}): FrameContext {
  return {
    generation: 3,
    revision: 10,
    activeScreen: "normal",
    modes: {
      application_cursor: false,
      application_keypad: false,
      insert_mode: false,
      origin_mode: false,
      warparound: true,
      bracketed_paste: false,
      mouse_tracking: 0,
      mouse_encoding: 0,
    },
    cursor: { row: 0, column: 0, visible: true },
    screenRows: 24,
    columns: 80,
    ...overrides,
  };
}

interface FakeScreenFrame {
  context: FrameContext | undefined;
  getFrameContext(): FrameContext | undefined;
  addFrameHook(hook: ScreenFrameHook): void;
  removeFrameHook(hook: ScreenFrameHook): void;
}

function setup(kind: { context?: FrameContext | undefined } = {}) {
  const { terminal, buffer, dirty, refresh } = makeMockTerminal();
  const hooks = new Set<ScreenFrameHook>();
  const fake: FakeScreenFrame = {
    context: kind.context === undefined ? makeContext() : kind.context,
    getFrameContext() {
      return this.context;
    },
    addFrameHook(hook) {
      hooks.add(hook);
    },
    removeFrameHook(hook) {
      hooks.delete(hook);
    },
  };
  const screenFrame = fake as unknown as ScreenFrameAddon;
  const addon = new LocalEchoAddon({ screenFrame });
  addon.activate(terminal);
  return { terminal, buffer, dirty, refresh, addon, screenFrame: fake, hooks };
}

function cellAt(buffer: ReturnType<typeof makeBuffer>, row: number, col: number) {
  const line = buffer.lines.get(row);
  return line ? line.loadCell(col, blankCell()) : undefined;
}

function textOf(cell: MockCell | undefined): string {
  if (!cell) return "<missing>";
  const code = cell.content & 0x1fffff;
  return code === 0 ? "" : String.fromCodePoint(code);
}

function widthOf(cell: MockCell | undefined): number {
  if (!cell) return -1;
  return (cell.content >>> 22) & 0x3ff;
}

function setCursor(buffer: ReturnType<typeof makeBuffer>, y: number, x: number) {
  buffer.y = y;
  buffer.x = x;
}

function diffCoverage(
  row: number,
  column: number,
  length: number,
  cursor = { row: 0, column: column + length, visible: true },
): FrameCoverage {
  return { kind: "diff", cursor, runs: [{ line: row, column, length }] };
}

describe("LocalEchoAddon printable prediction", () => {
  test("paints a single printable character at the cursor", () => {
    const { buffer, addon, refresh } = setup();
    addon.predict("a");

    expect(textOf(cellAt(buffer, 0, 0))).toBe("a");
    expect(widthOf(cellAt(buffer, 0, 0))).toBe(1);
    expect(buffer.x).toBe(1);
    expect(buffer.y).toBe(0);
    expect(refresh).toHaveBeenCalledWith(0, 0);
  });

  test("paints an ASCII run across consecutive columns", () => {
    const { buffer, addon } = setup();
    addon.predict("hello");

    const text = [0, 1, 2, 3, 4].map((c) => textOf(cellAt(buffer, 0, c)));
    expect(text.join("")).toBe("hello");
    expect(buffer.x).toBe(5);
  });

  test("paints a wide CJK character with its continuation cell", () => {
    const { buffer, addon } = setup();
    addon.predict("你");

    expect(textOf(cellAt(buffer, 0, 0))).toBe("你");
    expect(widthOf(cellAt(buffer, 0, 0))).toBe(2);
    expect(widthOf(cellAt(buffer, 0, 1))).toBe(0);
    expect(buffer.x).toBe(2);
  });

  test("reuses the overwritten cell's style for the predicted cell", () => {
    const { buffer, addon } = setup();
    const line = buffer.lines.get(0)!;
    line.setCell(0, blankCell({ fg: 123, bg: 45 }));

    addon.predict("a");

    const cell = cellAt(buffer, 0, 0)!;
    expect(textOf(cell)).toBe("a");
    expect(cell.fg).toBe(123);
    expect(cell.bg).toBe(45);
  });

  test("defers the wrap: cursor stays on the last column; the next char lands on the next row", () => {
    const { buffer, addon } = setup();
    setCursor(buffer, 0, 79);

    addon.predict("a");
    expect(textOf(cellAt(buffer, 0, 79))).toBe("a");
    expect(buffer.x).toBe(79);
    expect(buffer.y).toBe(0);

    addon.predict("b");
    expect(textOf(cellAt(buffer, 1, 0))).toBe("b");
    expect(buffer.y).toBe(1);
    expect(buffer.x).toBe(1);
  });

  test("defers the wrap within a single event too", () => {
    const { buffer, addon } = setup();
    setCursor(buffer, 0, 78);

    addon.predict("ab");
    expect(textOf(cellAt(buffer, 0, 78))).toBe("a");
    expect(textOf(cellAt(buffer, 0, 79))).toBe("b");
    expect(buffer.x).toBe(79);
    expect(buffer.y).toBe(0);
  });

  test("wraps a wide char before writing when only one column remains", () => {
    const { buffer, addon } = setup();
    setCursor(buffer, 0, 79);

    addon.predict("你");
    expect(textOf(cellAt(buffer, 1, 0))).toBe("你");
    expect(widthOf(cellAt(buffer, 1, 0))).toBe(2);
    expect(widthOf(cellAt(buffer, 1, 1))).toBe(0);
    expect(buffer.y).toBe(1);
    expect(buffer.x).toBe(2);
  });

  test("overwrites the last column in place when wraparound is off", () => {
    const { buffer, addon, screenFrame } = setup();
    screenFrame.context = makeContext({
      modes: { ...makeContext().modes, warparound: false },
    });
    setCursor(buffer, 0, 79);

    addon.predict("ab");
    expect(textOf(cellAt(buffer, 0, 79))).toBe("b");
    expect(buffer.x).toBe(79);
    expect(buffer.y).toBe(0);
  });

  test("aborts the wrap at the bottom edge instead of scrolling", () => {
    const { buffer, addon } = setup();
    setCursor(buffer, 23, 79);

    addon.predict("ab");
    expect(textOf(cellAt(buffer, 23, 79))).toBe("a");
    expect(buffer.lines.length).toBe(24);
    expect(buffer.y).toBe(23);
    expect(buffer.x).toBe(79);
  });
});

describe("LocalEchoAddon backspace prediction", () => {
  test("backspace erases the predicted char", () => {
    const { buffer, addon } = setup();
    addon.predict("ab");
    addon.predict("\x7f");

    expect(textOf(cellAt(buffer, 0, 0))).toBe("a");
    expect(textOf(cellAt(buffer, 0, 1))).toBe("");
    expect(buffer.x).toBe(1);
  });

  test("backspace at batch start is a no-op", () => {
    const { buffer, addon, refresh } = setup();
    addon.predict("\x7f");

    expect(textOf(cellAt(buffer, 0, 0))).toBe("");
    expect(buffer.x).toBe(0);
    expect(refresh).not.toHaveBeenCalled();
  });

  test("backspace over a wide char removes both cells", () => {
    const { buffer, addon } = setup();
    addon.predict("你好");
    addon.predict("\x7f");

    expect(textOf(cellAt(buffer, 0, 0))).toBe("你");
    expect(widthOf(cellAt(buffer, 0, 2))).toBe(1);
    expect(textOf(cellAt(buffer, 0, 2))).toBe("");
    expect(widthOf(cellAt(buffer, 0, 3))).toBe(1);
    expect(buffer.x).toBe(2);
  });

  test("backspace with pending wrap blanks the pending cell without moving", () => {
    const { buffer, addon } = setup();
    setCursor(buffer, 0, 78);
    addon.predict("ab"); // 'a'@78, 'b'@79 pending, cursor stays on 79
    addon.predict("\x7f");

    expect(textOf(cellAt(buffer, 0, 78))).toBe("a");
    expect(textOf(cellAt(buffer, 0, 79))).toBe("");
    expect(buffer.x).toBe(79);
    expect(buffer.y).toBe(0);
  });

  test("backspace with pending wrap blanks both cells of a pending wide char", () => {
    const { buffer, addon } = setup();
    setCursor(buffer, 0, 77);
    addon.predict("a你"); // 'a'@77, lead@78, continuation@79 pending
    addon.predict("\x7f");

    expect(textOf(cellAt(buffer, 0, 77))).toBe("a");
    expect(widthOf(cellAt(buffer, 0, 78))).toBe(1);
    expect(widthOf(cellAt(buffer, 0, 79))).toBe(1);
    expect(buffer.x).toBe(79);
  });

  test("wraps back onto the previous row only within the batch", () => {
    const { buffer, addon } = setup();
    setCursor(buffer, 5, 76);
    buffer.lines.get(5)!.setCell(76, blankCell({ content: "p".codePointAt(0)! | BLANK_CONTENT }));
    setCursor(buffer, 5, 77);

    addon.predict("abc"); // (5,77)–(5,79), pending wrap
    addon.predict("d"); // wraps to (6,0)
    addon.predict("\x7f\x7f\x7f"); // erases d, c, b (wrap-back into row 5)

    expect(textOf(cellAt(buffer, 6, 0))).toBe("");
    expect(textOf(cellAt(buffer, 5, 79))).toBe("");
    expect(textOf(cellAt(buffer, 5, 78))).toBe("");
    expect(textOf(cellAt(buffer, 5, 77))).toBe("a");
    expect(buffer.y).toBe(5);
    expect(buffer.x).toBe(78);

    addon.predict("\x7f\x7f\x7f"); // erases a, then two no-ops at batch start
    expect(textOf(cellAt(buffer, 5, 77))).toBe("");
    expect(textOf(cellAt(buffer, 5, 76))).toBe("p"); // pre-batch content survives
    expect(buffer.y).toBe(5);
    expect(buffer.x).toBe(77);
  });
});

describe("LocalEchoAddon skip rules", () => {
  function expectUntouched(data: string, mutate?: (s: ReturnType<typeof setup>) => void) {
    const s = setup();
    bufferMarker(s.buffer);
    mutate?.(s);
    s.addon.predict(data);
    expect(s.refresh).not.toHaveBeenCalled();
    expect(textOf(cellAt(s.buffer, 0, 0))).toBe("$");
  }

  function bufferMarker(buffer: ReturnType<typeof makeBuffer>) {
    buffer.lines
      .get(0)!
      .setCell(0, blankCell({ content: "$".codePointAt(0)! | BLANK_CONTENT }));
    setCursor(buffer, 0, 5);
  }

  test("escape-leading input is not predicted", () => {
    expectUntouched("\x1b[D");
  });

  test("control characters are not predicted", () => {
    expectUntouched("\x03");
  });

  test("Enter is not predicted", () => {
    expectUntouched("\r");
  });

  test("Tab is not predicted", () => {
    expectUntouched("\t");
  });

  test("payloads longer than 32 chars are not predicted", () => {
    expectUntouched("x".repeat(33));
  });

  test("unknown generation is not predicted", () => {
    expectUntouched("a", (s) => {
      s.screenFrame.context = undefined;
    });
  });

  test("alternate screen is not predicted", () => {
    expectUntouched("a", (s) => {
      s.screenFrame.context = makeContext({ activeScreen: "alternate" });
    });
  });

  test("mouse tracking is not predicted", () => {
    expectUntouched("a", (s) => {
      s.screenFrame.context = makeContext({
        modes: { ...makeContext().modes, mouse_tracking: 1002 },
      });
    });
  });

  test("insert mode is not predicted", () => {
    expectUntouched("a", (s) => {
      s.screenFrame.context = makeContext({
        modes: { ...makeContext().modes, insert_mode: true },
      });
    });
  });

  test("unknown geometry is not predicted", () => {
    expectUntouched("a", (s) => {
      s.screenFrame.context = makeContext({ screenRows: 0 });
    });
  });

  test("an ineligible byte mid-event keeps the painted prefix and drops the rest", () => {
    const { buffer, addon } = setup();
    addon.predict("ab\x01cd");

    const painted = [0, 1, 2, 3].map((c) => textOf(cellAt(buffer, 0, c)));
    expect(painted).toEqual(["a", "b", "", ""]);
    expect(buffer.x).toBe(2);
  });
});

describe("LocalEchoAddon undo-log expiry", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  function seeded(buffer: ReturnType<typeof makeBuffer>, count: number) {
    const line = buffer.lines.get(0)!;
    for (let i = 0; i < count; i++) {
      line.setCell(i, blankCell({ content: "x".codePointAt(0)! | BLANK_CONTENT, fg: 9 }));
    }
  }

  test("unconfirmed prediction rolls back after the timeout (password-prompt ghost)", () => {
    const { buffer, addon, refresh } = setup();
    seeded(buffer, 6);
    addon.predict("secret");
    expect(textOf(cellAt(buffer, 0, 3))).toBe("r");

    vi.advanceTimersByTime(200);

    for (let i = 0; i < 6; i++) {
      expect(textOf(cellAt(buffer, 0, i))).toBe("x");
      expect(cellAt(buffer, 0, i)!.fg).toBe(9);
    }
    expect(buffer.y).toBe(0);
    expect(buffer.x).toBe(0);
    expect(refresh).toHaveBeenCalledWith(0, 0);
  });

  test("rolled-back rows repaint via the dirty tracker", () => {
    const { buffer, addon, dirty } = setup();
    seeded(buffer, 2);
    addon.predict("ab");
    dirty.markRangeDirty.mockClear();

    vi.advanceTimersByTime(200);
    expect(dirty.markRangeDirty).toHaveBeenCalledWith(0, 0);
  });

  test("the expiry window slides with new input", () => {
    const { buffer, addon } = setup();
    seeded(buffer, 2);
    addon.predict("a");
    vi.advanceTimersByTime(100);
    addon.predict("b");
    vi.advanceTimersByTime(100);
    expect(textOf(cellAt(buffer, 0, 0))).toBe("a");

    vi.advanceTimersByTime(100);
    expect(textOf(cellAt(buffer, 0, 0))).toBe("x");
  });

  test("expiry rollback clamps the cursor via buffer-service rows, never NaN", () => {
    const { buffer, addon, refresh } = setup();
    // The real xterm Buffer object has no `rows`; only the buffer service does.
    delete (buffer as { rows?: number }).rows;
    seeded(buffer, 2);
    addon.predict("ab");

    vi.advanceTimersByTime(200);

    expect(buffer.y).toBe(0);
    expect(buffer.x).toBe(0);
    expect(Number.isFinite(buffer.y)).toBe(true);
    expect(textOf(cellAt(buffer, 0, 0))).toBe("x"); // cells restored
    expect(refresh).toHaveBeenCalled();
    for (const call of refresh.mock.calls) {
      expect(Number.isFinite(call[0])).toBe(true);
      expect(Number.isFinite(call[1])).toBe(true);
    }
  });
});

describe("LocalEchoAddon frame reconciliation", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  function hook(set: Set<ScreenFrameHook>): ScreenFrameHook {
    return [...set][0];
  }

  test("a diff run confirms covered cells and no rollback fires", () => {
    const { buffer, addon, hooks } = setup();
    buffer.lines.get(0)!.setCell(0, blankCell({ content: "x".codePointAt(0)! | BLANK_CONTENT }));
    buffer.lines.get(0)!.setCell(1, blankCell({ content: "x".codePointAt(0)! | BLANK_CONTENT }));

    addon.predict("ab");
    hook(hooks).afterApply?.(diffCoverage(0, 0, 2));
    vi.advanceTimersByTime(1000);

    expect(textOf(cellAt(buffer, 0, 0))).toBe("a");
    expect(textOf(cellAt(buffer, 0, 1))).toBe("b");
  });

  test("bursts continue after the prediction tail, not the frame cursor", () => {
    const { buffer, addon, hooks } = setup();
    addon.predict("ab"); // prediction tail at column 2
    expect(buffer.x).toBe(2);

    // A frame echoes only 'a'; the apply syncs the buffer cursor to (0,1).
    buffer.x = 1;
    hook(hooks).afterApply?.({
      kind: "diff",
      cursor: { row: 0, column: 1, visible: true },
      runs: [{ line: 0, column: 0, length: 1 }],
    });

    // While 'b' is unconfirmed, the tail holds against the frame cursor.
    expect(buffer.x).toBe(2);

    addon.predict("c"); // must append at (0,2), not paint over unconfirmed 'b'
    expect(textOf(cellAt(buffer, 0, 1))).toBe("b");
    expect(textOf(cellAt(buffer, 0, 2))).toBe("c");
    expect(buffer.x).toBe(3);
  });

  test("a fully confirming frame hands the cursor back to the server", () => {
    const { buffer, addon, hooks } = setup();
    addon.predict("ab");
    buffer.x = 5; // the apply put the frame cursor here
    hook(hooks).afterApply?.({
      kind: "diff",
      cursor: { row: 0, column: 5, visible: true },
      runs: [{ line: 0, column: 0, length: 2 }],
    });

    expect(buffer.x).toBe(5); // nothing outstanding: the frame owns the cursor
    addon.predict("c");
    expect(textOf(cellAt(buffer, 0, 5))).toBe("c");
  });

  test("deferred wrap survives a fully confirming frame whose cursor still waits at the edge", () => {
    const { buffer, addon, hooks } = setup();
    setCursor(buffer, 0, 78);
    addon.predict("ab"); // 'b' at (0,79), deferred wrap pending
    buffer.x = 79; // frame cursor, as the apply would set it
    hook(hooks).afterApply?.({
      kind: "diff",
      cursor: { row: 0, column: 79, visible: true },
      runs: [{ line: 0, column: 78, length: 2 }],
    });

    addon.predict("c");
    expect(textOf(cellAt(buffer, 1, 0))).toBe("c"); // wrapped, not overwritten
    expect(textOf(cellAt(buffer, 0, 79))).toBe("b");
  });

  test("a frame cursor away from the edge disproves the pending wrap", () => {
    const { buffer, addon, hooks } = setup();
    setCursor(buffer, 0, 78);
    addon.predict("ab");
    buffer.x = 10; // server moved the cursor elsewhere
    hook(hooks).afterApply?.({
      kind: "diff",
      cursor: { row: 0, column: 10, visible: true },
      runs: [{ line: 0, column: 78, length: 2 }],
    });

    addon.predict("c");
    expect(textOf(cellAt(buffer, 0, 10))).toBe("c"); // no phantom wrap
    expect(textOf(cellAt(buffer, 1, 0))).toBe("");
  });

  test("a snapshot confirms everything outstanding", () => {
    const { buffer, addon, hooks } = setup();
    addon.predict("abcdef");
    hook(hooks).afterApply?.({
      kind: "snapshot",
      cursor: { row: 0, column: 6, visible: true },
      lineRange: { start: 0, end: 23 },
    });
    vi.advanceTimersByTime(1000);

    expect(textOf(cellAt(buffer, 0, 0))).toBe("a");
    expect(textOf(cellAt(buffer, 0, 5))).toBe("f");
  });

  test("expired predictions roll back before a frame applies and lose on overlap", () => {
    const { buffer, addon, hooks } = setup();
    buffer.lines.get(0)!.setCell(0, blankCell({ content: "x".codePointAt(0)! | BLANK_CONTENT }));

    addon.predict("ab");
    vi.setSystemTime(Date.now() + 250); // timer starved (e.g. hidden tab)
    hook(hooks).beforeApply?.();
    expect(textOf(cellAt(buffer, 0, 0))).toBe("x");

    buffer.lines.get(0)!.setCell(0, blankCell({ content: "z".codePointAt(0)! | BLANK_CONTENT }));
    hook(hooks).afterApply?.(diffCoverage(0, 0, 1));
    expect(textOf(cellAt(buffer, 0, 0))).toBe("z");
  });

  test("rollback restores uncovered cells but not a superseded cursor", () => {
    const { buffer, addon, hooks } = setup();
    buffer.lines.get(2)!.setCell(5, blankCell({ content: "x".codePointAt(0)! | BLANK_CONTENT }));
    buffer.lines.get(2)!.setCell(6, blankCell({ content: "x".codePointAt(0)! | BLANK_CONTENT }));
    setCursor(buffer, 2, 5);

    addon.predict("ab");
    // Frame covers only the first predicted cell and moves the cursor.
    hook(hooks).afterApply?.({
      kind: "diff",
      cursor: { row: 3, column: 0, visible: true },
      runs: [{ line: 2, column: 5, length: 1 }],
    });
    vi.advanceTimersByTime(200);

    expect(textOf(cellAt(buffer, 2, 5))).toBe("a"); // confirmed, keeps prediction
    expect(textOf(cellAt(buffer, 2, 6))).toBe("x"); // rolled back
    expect(buffer.y).toBe(2); // cursor not forced back to pre-batch
    expect(buffer.x).toBe(7);
  });

  test("reset clears prediction state without restoring it", () => {
    const { buffer, addon, hooks } = setup();
    addon.predict("ab");
    hook(hooks).onReset?.();
    vi.advanceTimersByTime(1000);

    expect(textOf(cellAt(buffer, 0, 0))).toBe("a");
    expect(textOf(cellAt(buffer, 0, 1))).toBe("b");
  });
});
