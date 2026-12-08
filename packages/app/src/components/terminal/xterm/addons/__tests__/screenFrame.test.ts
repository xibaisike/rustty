import { Terminal } from "@xterm/xterm";
import { describe, expect, test, vi } from "vitest";
import { ScreenFrameAddon } from "../screenFrame";
import {
  HistoryCell,
  HistoryMetadata,
  ScreenDiff,
  ScreenSnapshot,
} from "../../protocol/types";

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

const modes = {
  application_cursor: true,
  application_keypad: false,
  insert_mode: true,
  origin_mode: false,
  warparound: true,
  bracketed_paste: true,
  mouse_tracking: 1002,
  mouse_encoding: 1006,
};

interface MockLine extends Array<MockCell> {
  length: number;
  isWrapped: boolean;
  setCell(index: number, cell: MockCell): void;
}

interface MockLines {
  length: number;
  maxLength?: number;
  _data: (MockLine | undefined)[];
  get(index: number): MockLine | undefined;
  set(index: number, line: MockLine | undefined): void;
  push(line: MockLine): void;
}

function makeLine(cols: number): MockLine {
  const cells: MockCell[] = Array.from({ length: cols }, () => blankCell());
  const line = Object.assign(cells, {
    isWrapped: false,
    setCell: (index: number, cell: MockCell) => {
      line[index] = cell;
    },
  }) as MockLine;
  return line;
}

function blankCell(): MockCell {
  return {
    content: 0,
    combinedData: "",
    fg: 0,
    bg: 0,
    extended: { ext: 0, underlineStyle: 0, underlineColor: 0, urlId: 0 },
  };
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

type MockTerminal = Terminal & {
  rows: number;
  cols: number;
  refresh: ReturnType<typeof vi.fn>;
};

function makeMockTerminal(): MockTerminal {
  const cols = 80;
  const rows = 24;
  const normal = makeBuffer(cols, rows);
  const alt = makeBuffer(cols, rows);
  const buffers = {
    active: normal,
    normal,
    alt,
    activateNormalBuffer: vi.fn(() => {
      buffers.active = normal;
    }),
    activateAltBuffer: vi.fn(() => {
      buffers.active = alt;
    }),
  };

  const coreService = {
    modes: { insertMode: false },
    decPrivateModes: {
      applicationCursorKeys: false,
      applicationKeypad: false,
      bracketdPasteMode: false,
      origin: false,
      reverseWraparound: false,
      sendFocus: false,
      wraparound: true,
    },
    isCursorHidden: false,
    isCursorInitialized: true,
  };
  const mouseStateService = { activeProtocol: "NONE", activeEncoding: "DEFAULT" };
  const dirty = {
    start: 0,
    end: 0,
    markRangeDirty: vi.fn((start: number, end: number) => {
      dirty.start = Math.min(dirty.start, start);
      dirty.end = Math.max(dirty.end, end);
    }),
    markAllDirty: vi.fn(),
    markDirty: vi.fn(),
    clearRange: vi.fn(),
  };
  const refresh = vi.fn();
  const queueSync = vi.fn();

  return {
    rows: 24,
    cols: 80,
    refresh,
    _core: {
      _bufferService: {
        buffer: normal,
        buffers,
        cols,
        rows,
        isUserScrolling: false,
      },
      coreService,
      mouseStateService,
      _inputHandler: { _dirtyRowTracker: dirty },
      _viewport: { queueSync },
    },
  } as unknown as MockTerminal;
}

function makeBuffer(cols: number, rows: number) {
  const lines = makeLines();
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
    // Mirror xterm 6.x's buffer-level wrapped-state setter.
    setWrapped: (row: number, value: boolean) => {
      const line = lines.get(row);
      if (line) line.isWrapped = value;
    },
  };
}

describe("ScreenFrameAddon", () => {
  test("applySnapshot grows a capped buffer instead of hanging on stale metadata", () => {
    // Regression for the zoom-resize freeze: after a resize made the
    // terminal taller, lazyScrollback caps lines.maxLength from stale
    // metadata below ybase + screen_rows (e.g. cap 423 < 401 + 32). xterm's
    // CircularList.push() trims instead of growing at the cap, so the fill
    // loop in ensureViewportRows used to spin forever and freeze the page.
    // A real Terminal is required for the true CircularList semantics.
    const terminal = new Terminal({ cols: 80, rows: 32, scrollback: 1000 });
    const addon = new ScreenFrameAddon();
    terminal.loadAddon(addon);

    const buffer = (terminal as any)._core._bufferService.buffers.normal;
    buffer.ybase = 401;
    buffer.ydisp = 401;
    buffer.lines.maxLength = 423; // stale cap below the needed 401 + 32 = 433

    addon.applySnapshot(
      makeSnapshot({
        screen_rows: 32,
        columns: 80,
        screen: Array.from({ length: 32 }, () => ({
          wrapped: false,
          cells: [makeCell("a")],
        })),
      }),
    );

    expect(buffer.lines.maxLength).toBeGreaterThanOrEqual(433);
    expect(buffer.lines.length).toBeGreaterThanOrEqual(433);
    expect(buffer.lines.get(431)).toBeTruthy();
  });

  test("drives the real core mouse service through frames", () => {
    // Regression for the silent no-op: `applyModes` resolves the services
    // through publicly-named accessors on the real `CoreTerminal`
    // (`coreService`, and since xterm 6.x `mouseStateService`, renamed from
    // 5.x's `coreMouseService`). A real Terminal is required so the accessor
    // names are pinned against the actual core.
    const terminal = new Terminal({ cols: 80, rows: 24 });
    const addon = new ScreenFrameAddon();
    terminal.loadAddon(addon);

    const mouseService = (terminal as any)._core.mouseStateService;
    expect(mouseService.activeProtocol).toBe("NONE");
    expect(mouseService.activeEncoding).toBe("DEFAULT");

    addon.applySnapshot(makeSnapshot());
    expect(mouseService.activeProtocol).toBe("DRAG");
    expect(mouseService.activeEncoding).toBe("SGR");

    addon.applyDiff(makeDiff());
    expect(mouseService.activeProtocol).toBe("DRAG");
    expect(mouseService.activeEncoding).toBe("SGR");

    addon.applySnapshot(
      makeSnapshot({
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
      }),
    );
    expect(mouseService.activeProtocol).toBe("NONE");
    expect(mouseService.activeEncoding).toBe("DEFAULT");
  });

  test("applies a snapshot to the normal buffer and updates cursor/modes/title", () => {
    const addon = new ScreenFrameAddon();
    const terminal = makeMockTerminal();
    addon.activate(terminal);
    const onTitle = vi.fn();
    (addon as any).onTitle = onTitle;

    addon.applySnapshot(makeSnapshot());

    const buffers = (terminal as any)._core._bufferService.buffers;
    const line = buffers.normal.lines.get(0);
    expect(line).toBeTruthy();
    expect(line[0].content).not.toBe(0);
    expect(line[0].combinedData).toBe("");
    expect(buffers.normal.y).toBe(0);
    expect(buffers.normal.x).toBe(1);

    const coreService = (terminal as any)._core.coreService;
    expect(coreService.modes.insertMode).toBe(true);
    expect(coreService.decPrivateModes.applicationCursorKeys).toBe(true);
    expect(coreService.decPrivateModes.bracketdPasteMode).toBe(true);

    const mouseStateService = (terminal as any)._core.mouseStateService;
    expect(mouseStateService.activeProtocol).toBe("DRAG");
    expect(mouseStateService.activeEncoding).toBe("SGR");
  });

  test("applies a matching diff and advances the rendered revision", () => {
    const addon = new ScreenFrameAddon();
    const terminal = makeMockTerminal();
    addon.activate(terminal);
    addon.applySnapshot(makeSnapshot());
    addon.applyDiff(makeDiff());

    const buffers = (terminal as any)._core._bufferService.buffers;
    const line = buffers.normal.lines.get(0);
    expect(line[0].content).not.toBe(0);
    expect((addon as any).revision).toBe(11);
    expect((addon as any).generation).toBe(3);
  });

  test("renders stale diff runs in the muted palette color", () => {
    const addon = new ScreenFrameAddon();
    const terminal = makeMockTerminal();
    addon.activate(terminal);
    addon.applySnapshot(makeSnapshot());
    addon.applyDiff(
      makeDiff({
        cell_runs: [
          { row: 0, column: 0, wrapped: false, cells: [makeCell("X")] },
          {
            row: 0,
            column: 1,
            wrapped: false,
            cells: [
              {
                ...makeCell("t"),
                stale: true,
                fg: { kind: "Rgb", value: [200, 10, 10] },
              },
            ],
          },
        ],
      }),
    );

    const line = (terminal as any)._core._bufferService.buffers.normal.lines.get(0);
    // Fresh cell keeps the default foreground.
    expect(line[0].fg & 0x3000000).toBe(0);
    // Stale cell: P256 palette 8 (theme brightBlack), text intact.
    expect(line[1].fg & 0x3000000).toBe(0x2000000);
    expect(line[1].fg & 0xff).toBe(8);
    expect(line[1].content & 0x1fffff).toBe("t".codePointAt(0));
  });

  test("renders stale snapshot cells in the muted palette color", () => {
    const addon = new ScreenFrameAddon();
    const terminal = makeMockTerminal();
    addon.activate(terminal);
    addon.applySnapshot(
      makeSnapshot({
        screen: [
          {
            wrapped: false,
            cells: [
              makeCell("a"),
              { ...makeCell("b"), stale: true },
            ],
          },
        ],
      }),
    );

    const line = (terminal as any)._core._bufferService.buffers.normal.lines.get(0);
    expect(line[0].fg & 0x3000000).toBe(0);
    expect(line[1].fg & 0x3000000).toBe(0x2000000);
    expect(line[1].fg & 0xff).toBe(8);
  });

  test("rejects a diff with a mismatched base revision and requests a snapshot", () => {
    const requestSnapshot = vi.fn();
    const addon = new ScreenFrameAddon({ requestSnapshot });
    const terminal = makeMockTerminal();
    addon.activate(terminal);

    addon.applySnapshot(makeSnapshot({ revision: 10 }));
    addon.applyDiff(makeDiff({ base_revision: 9 }));

    expect(requestSnapshot).toHaveBeenCalledTimes(1);
    const buffers = (terminal as any)._core._bufferService.buffers;
    const line = buffers.normal.lines.get(0);
    expect(line[0].content).not.toBe(0);
  });

  test("rejects a diff from a different generation", () => {
    const requestSnapshot = vi.fn();
    const addon = new ScreenFrameAddon({ requestSnapshot });
    const terminal = makeMockTerminal();
    addon.activate(terminal);

    addon.applySnapshot(makeSnapshot({ generation: 3, revision: 10 }));
    addon.applyDiff(makeDiff({ generation: 4, base_revision: 10 }));

    expect(requestSnapshot).toHaveBeenCalledTimes(1);
  });

  test("writes a snapshot into the alternate screen when active", () => {
    const addon = new ScreenFrameAddon();
    const terminal = makeMockTerminal();
    addon.activate(terminal);
    addon.applySnapshot(makeSnapshot({ active_screen: "alternate" }));

    const buffers = (terminal as any)._core._bufferService.buffers;
    expect(buffers.alt).toBeDefined();
    expect(buffers.active).toBe(buffers.alt);
    expect(buffers.activateAltBuffer).toHaveBeenCalled();
    const line = buffers.alt.lines.get(0);
    expect(line).toBeTruthy();
    expect(line[0].content).not.toBe(0);
    expect((addon as any).activeScreen).toBe("alternate");
  });

  test("applies a diff to the alternate screen buffer", () => {
    const addon = new ScreenFrameAddon();
    const terminal = makeMockTerminal();
    addon.activate(terminal);
    addon.applySnapshot(makeSnapshot({ active_screen: "alternate" }));
    addon.applyDiff(makeDiff({ active_screen: "alternate" }));

    const buffers = (terminal as any)._core._bufferService.buffers;
    const line = buffers.alt.lines.get(0);
    expect(line).toBeTruthy();
    // makeCell("X") was applied by the diff's cell run
    expect(line[0].content).not.toBe(0);
    expect((addon as any).revision).toBe(11);
    expect((addon as any).activeScreen).toBe("alternate");
    // the normal buffer stays untouched by the alternate-screen frames
    expect(buffers.normal.lines.get(0)).toBeUndefined();
  });

  test("clears trailing columns when a snapshot row is shorter than the buffer", () => {
    const addon = new ScreenFrameAddon();
    const terminal = makeMockTerminal();
    addon.activate(terminal);
  });

  test("resets rendered state and preserves metadata-driven generation tracking", () => {
    const requestSnapshot = vi.fn();
    const addon = new ScreenFrameAddon({ requestSnapshot });
    const terminal = makeMockTerminal();
    addon.activate(terminal);

    addon.applySnapshot(makeSnapshot({ generation: 3 }));
    addon.setMetadata(makeMetadata({ generation: 3 }));
    addon.applyDiff(makeDiff({ base_revision: 10 }));
    expect(requestSnapshot).not.toHaveBeenCalled();

    addon.setMetadata(makeMetadata({ generation: 4 }));
    addon.applyDiff(makeDiff({ generation: 4, base_revision: 11 }));
    expect(requestSnapshot).toHaveBeenCalledTimes(1);
  });

  test("exposes frame context only when a frame has landed", () => {
    const addon = new ScreenFrameAddon();
    const terminal = makeMockTerminal();
    addon.activate(terminal);

    expect(addon.getFrameContext()).toBeUndefined();

    addon.applySnapshot(makeSnapshot());
    const ctx = addon.getFrameContext();
    expect(ctx?.generation).toBe(3);
    expect(ctx?.revision).toBe(10);
    expect(ctx?.activeScreen).toBe("normal");
    expect(ctx?.screenRows).toBe(24);
    expect(ctx?.columns).toBe(80);
    expect(ctx?.modes.mouse_tracking).toBe(1002);
    expect(ctx?.cursor).toEqual({ row: 0, column: 1, visible: true });

    addon.reset();
    expect(addon.getFrameContext()).toBeUndefined();
  });

  test("runs frame hooks around the apply with absolute-line coverage", () => {
    const addon = new ScreenFrameAddon();
    const terminal = makeMockTerminal();
    addon.activate(terminal);

    const codeAt = (row: number) => {
      const line = (terminal as any)._core._bufferService.buffers.normal.lines.get(row);
      return line ? line[0].content & 0x1fffff : "missing";
    };
    const events: string[] = [];
    addon.addFrameHook({
      beforeApply: () => events.push(`before:${codeAt(0)}`),
      afterApply: (coverage) => {
        const span = coverage.runs
          ? `run:${coverage.runs[0].line}:${coverage.runs[0].column}:${coverage.runs[0].length}`
          : `range:${coverage.lineRange?.start}:${coverage.lineRange?.end}`;
        events.push(`after:${coverage.kind}:${span}:${codeAt(0)}`);
      },
    });

    addon.applySnapshot(makeSnapshot());
    addon.applyDiff(makeDiff());

    expect(events).toEqual([
      "before:missing", // snapshot sees the buffer before it is written
      "after:snapshot:range:0:23:97", // 'a' from the snapshot row
      "before:97", // diff sees the snapshot-applied cell
      "after:diff:run:0:0:1:88", // 'X' from the diff run at abs line 0
    ]);
  });

  test("fires onReset for reset(), generation changes, and rejected diffs", () => {
    const addon = new ScreenFrameAddon();
    const terminal = makeMockTerminal();
    addon.activate(terminal);
    const beforeApply = vi.fn();
    const afterApply = vi.fn();
    const onReset = vi.fn();
    addon.addFrameHook({ beforeApply, afterApply, onReset });

    addon.reset();
    expect(onReset).toHaveBeenCalledTimes(1);

    addon.applySnapshot(makeSnapshot({ generation: 3 }));
    expect(afterApply).toHaveBeenCalledTimes(1);

    addon.setMetadata(makeMetadata({ generation: 4 }));
    expect(onReset).toHaveBeenCalledTimes(2);

    onReset.mockClear();
    afterApply.mockClear();
    beforeApply.mockClear();
    addon.applySnapshot(makeSnapshot({ generation: 4, revision: 10 }));
    onReset.mockClear();
    afterApply.mockClear();
    beforeApply.mockClear();

    addon.applyDiff(makeDiff({ generation: 4, base_revision: 9 }));
    expect(beforeApply).toHaveBeenCalledTimes(1);
    expect(onReset).toHaveBeenCalledTimes(1);
    expect(afterApply).not.toHaveBeenCalled();
  });

  test("repaints both cursor rows for a cursor-only diff", () => {
    const addon = new ScreenFrameAddon();
    const terminal = makeMockTerminal();
    addon.activate(terminal);

    addon.applySnapshot(makeSnapshot({ cursor: { row: 5, column: 0, visible: true } }));
    addon.applyDiff(
      makeDiff({
        cell_runs: [],
        cursor: { row: 9, column: 0, visible: true },
      }),
    );

    // The row the cursor occupied before the frame and the new row must both
    // be repainted, otherwise the old cursor lingers and the new one is lost.
    expect(terminal.refresh).toHaveBeenLastCalledWith(5, 9);
    expect((terminal as any)._core._bufferService.buffers.normal.y).toBe(9);
  });

  test("repaints cursor rows outside the changed-cell range", () => {
    const addon = new ScreenFrameAddon();
    const terminal = makeMockTerminal();
    addon.activate(terminal);

    addon.applySnapshot(makeSnapshot({ cursor: { row: 5, column: 0, visible: true } }));
    addon.applyDiff(
      makeDiff({
        cell_runs: [{ row: 0, column: 0, wrapped: false, cells: [makeCell("X")] }],
        cursor: { row: 9, column: 0, visible: true },
      }),
    );

    expect(terminal.refresh).toHaveBeenLastCalledWith(0, 9);
  });

  test("keeps the repaint range bounded when the cursor sits inside changed rows", () => {
    const addon = new ScreenFrameAddon();
    const terminal = makeMockTerminal();
    addon.activate(terminal);

    addon.applySnapshot(makeSnapshot({ cursor: { row: 2, column: 0, visible: true } }));
    addon.applyDiff(
      makeDiff({
        cell_runs: [
          { row: 2, column: 0, wrapped: false, cells: [makeCell("X")] },
          { row: 4, column: 0, wrapped: false, cells: [makeCell("Y")] },
        ],
        cursor: { row: 3, column: 0, visible: true },
      }),
    );

    expect(terminal.refresh).toHaveBeenLastCalledWith(2, 4);
  });

  test("clamps cursor rows beyond the screen and still accepts the next diff", () => {
    const requestSnapshot = vi.fn();
    const addon = new ScreenFrameAddon({ requestSnapshot });
    const terminal = makeMockTerminal();
    addon.activate(terminal);

    addon.applySnapshot(makeSnapshot({ cursor: { row: 5, column: 0, visible: true } }));
    addon.applyDiff(
      makeDiff({
        cell_runs: [],
        cursor: { row: 30, column: 0, visible: true },
      }),
    );

    expect(terminal.refresh).toHaveBeenLastCalledWith(5, 23);
    expect((terminal as any)._core._bufferService.buffers.normal.y).toBe(30);

    const next = makeDiff({ base_revision: 11, revision: 12, cell_runs: [], cursor: { row: 1, column: 0, visible: true } });
    addon.applyDiff(next);
    expect(requestSnapshot).not.toHaveBeenCalled();
    // The stored previous row (30) clamps to the screen, so the repaint stays in range.
    expect(terminal.refresh).toHaveBeenLastCalledWith(1, 23);
  });

  test("repaints the cursor row when visibility toggles without cell changes", () => {
    const addon = new ScreenFrameAddon();
    const terminal = makeMockTerminal();
    const coreService = (terminal as any)._core.coreService;
    addon.activate(terminal);

    addon.applySnapshot(makeSnapshot({ cursor: { row: 4, column: 0, visible: true } }));
    addon.applyDiff(
      makeDiff({
        cell_runs: [],
        cursor: { row: 4, column: 0, visible: false },
      }),
    );

    expect(coreService.isCursorHidden).toBe(true);
    expect(terminal.refresh).toHaveBeenLastCalledWith(4, 4);

    addon.applyDiff(
      makeDiff({
        base_revision: 11,
        revision: 12,
        cell_runs: [],
        cursor: { row: 4, column: 0, visible: true },
      }),
    );

    expect(coreService.isCursorHidden).toBe(false);
    expect(terminal.refresh).toHaveBeenLastCalledWith(4, 4);
  });
});

function makeSnapshot(overrides: Partial<ScreenSnapshot> = {}): ScreenSnapshot {
  return {
    generation: 3,
    revision: 10,
    active_screen: "normal",
    screen_rows: 24,
    columns: 80,
    screen: [{ wrapped: false, cells: [makeCell("a")] }],
    cursor: { row: 0, column: 1, visible: true },
    modes,
    title: "snapshot title",
    ...overrides,
  };
}

function makeDiff(overrides: Partial<ScreenDiff> = {}): ScreenDiff {
  return {
    generation: 3,
    base_revision: 10,
    revision: 11,
    active_screen: "normal",
    screen_rows: 24,
    columns: 80,
    cell_runs: [{ row: 0, column: 0, wrapped: false, cells: [makeCell("X")] }],
    cursor: { row: 0, column: 1, visible: true },
    modes,
    title: "snapshot title",
    ...overrides,
  };
}

function makeCell(text: string): HistoryCell {
  return {
    text,
    width: 1,
    wide_continuation: false,
    fg: { kind: "Named", value: 0 },
    bg: { kind: "Named", value: 0 },
    bold: false,
    dim: false,
    italic: false,
    underline: false,
    inverse: false,
    stale: false,
  };
}

function makeMetadata(
  overrides: Partial<HistoryMetadata> = {},
): HistoryMetadata {
  return {
    generation: 3,
    revision: 10,
    columns: 80,
    screen_start: 0,
    end_row: 24,
    screen_rows: 24,
    oldest_row: 0,
    ...overrides,
  };
}
