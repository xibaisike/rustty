import { Terminal } from "@xterm/xterm";
import { describe, expect, test, vi } from "vitest";
import type {
  HistoryCell,
  HistoryMetadata,
  HistoryRequest,
  ScreenDiff,
  ScreenSnapshot,
} from "../../protocol/types";
import { LazyScrollbackAddon } from "../lazyScrollback";
import { ScreenFrameAddon } from "../screenFrame";

function makeMetadata(
  overrides: Partial<HistoryMetadata> = {},
): HistoryMetadata {
  return {
    generation: 1,
    revision: 0,
    columns: 80,
    screen_start: 50,
    end_row: 74,
    screen_rows: 24,
    oldest_row: 0,
    ...overrides,
  };
}

interface MockLines extends Array<any> {
  maxLength?: number;
  get(index: number): any;
  splice(start: number, deleteCount: number, ...items: any[]): any[];
}

function makeMockTerminal(): Terminal {
  const nullCell = { content: 0 };
  const lines = Object.assign([], {
    maxLength: 0,
    get: (index: number) => lines[index],
    splice: (...args: [number, number, ...any[]]) =>
      Array.prototype.splice.apply(lines, args),
  }) as MockLines;

  const buffer = {
    cols: 80,
    lines,
    ybase: 0,
    ydisp: 0,
    y: 0,
    x: 0,
    getNullCell: () => nullCell,
    getBlankLine: () => ({ content: "" }),
  };

  return {
    rows: 24,
    cols: 80,
    options: {},
    element: undefined,
    buffer: { active: { viewportY: 0 } },
    _core: {
      _bufferService: { buffer },
      _viewport: { queueSync: vi.fn(), scrollToLine: vi.fn() },
    },
    reset: vi.fn(),
    scrollToBottom: vi.fn,
    onScroll: () => ({ dispose: vi.fn() }),
    parser: {
      registerOscHandler: () => ({ dispose: vi.fn() }),
    },
  } as unknown as Terminal;
}

/**
 * Mock terminal whose `_bufferService` exposes the full buffer set (normal +
 * alt + active), like the real xterm core. `setActive("alt")` simulates the
 * screenFrame addon switching screens after an alternate-screen snapshot.
 */
function makeMockTerminalWithScreens(active: "normal" | "alt") {
  const makeBuffer = () => {
    const nullCell = { content: 0 };
    const lines = Object.assign([], {
      maxLength: 0,
      get: (index: number) => lines[index],
      splice: (...args: [number, number, ...any[]]) =>
        Array.prototype.splice.apply(lines, args),
    }) as MockLines;
    return {
      cols: 80,
      lines,
      ybase: 0,
      ydisp: 0,
      y: 0,
      x: 0,
      getNullCell: () => nullCell,
      getBlankLine: () => ({
        length: 80,
        isWrapped: false,
        setCell: vi.fn(),
      }),
    };
  };

  const normal = makeBuffer();
  const alt = makeBuffer();
  // The alternate screen always holds exactly rows visible lines.
  for (let i = 0; i < 24; i++) {
    alt.lines.push({ length: 80, isWrapped: false, setCell: vi.fn() });
  }
  const buffers = {
    normal,
    alt,
    active: active === "alt" ? alt : normal,
  };

  const terminal = {
    rows: 24,
    cols: 80,
    options: {},
    element: undefined,
    buffer: { active: { viewportY: 0 } },
    _core: {
      _bufferService: {
        buffer: buffers.active,
        buffers,
      },
      _viewport: { queueSync: vi.fn(), scrollToLine: vi.fn() },
    },
    reset: vi.fn(),
    scrollToBottom: vi.fn(),
    refresh: vi.fn(),
    onScroll: () => ({ dispose: vi.fn() }),
    parser: {
      registerOscHandler: () => ({ dispose: vi.fn() }),
    },
  } as unknown as Terminal;

  const setActive = (which: "normal" | "alt") => {
    buffers.active = which === "alt" ? alt : normal;
    ((terminal as any)._core._bufferService as { buffer: unknown }).buffer =
      buffers.active;
  };

  return { terminal, normal, alt, setActive };
}

describe("LazyScrollbackAddon", () => {
  test("resets loadedStart when same-generation metadata shrinks screen_start", () => {
    const addon = new LazyScrollbackAddon();
    const terminal = makeMockTerminal();
    addon.activate(terminal);

    addon.setMetadata(
      makeMetadata({ generation: 1, screen_start: 100, end_row: 124 }),
    );

    (addon as any).loadedStart = 30;
    (addon as any).pendingBefore = 30;

    addon.setMetadata(
      makeMetadata({ generation: 1, screen_start: 20, end_row: 44 }),
    );

    expect((addon as any).loadedStart).toBe(20);
    expect((addon as any).pendingBefore).toBeUndefined();
  });

  test("keeps loadedStart when same-generation metadata grows screen_start", () => {
    const addon = new LazyScrollbackAddon();
    const terminal = makeMockTerminal();
    addon.activate(terminal);

    addon.setMetadata(
      makeMetadata({ generation: 1, screen_start: 100, end_row: 124 }),
    );

    (addon as any).loadedStart = 30;
    addon.setMetadata(
      makeMetadata({ generation: 1, screen_start: 120, end_row: 144 }),
    );
    expect((addon as any).loadedStart).toBe(30);
  });

  test("cell-diff mode advances scrollback base and inserts placeholders on append", () => {
    const addon = new LazyScrollbackAddon(undefined, undefined, true);
    const terminal = makeMockTerminal();
    addon.activate(terminal);
    const buffer = (terminal as any)._core._bufferService.buffer;

    addon.setMetadata(
      makeMetadata({ generation: 1, screen_start: 0, end_row: 24 }),
    );
    expect(buffer.ybase).toBe(0);

    addon.setMetadata(
      makeMetadata({ generation: 1, screen_start: 3, end_row: 27 }),
    );

    expect(buffer.ybase).toBe(3);
    expect(buffer.ydisp).toBe(3);
    expect(buffer.lines.length).toBe(3);
    expect((addon as any).loadedStart).toBe(3);
  });

  test("cell-diff mode drops expired rows from the front on eviction", () => {
    const addon = new LazyScrollbackAddon(undefined, undefined, true);
    const terminal = makeMockTerminal();
    addon.activate(terminal);
    const buffer = (terminal as any)._core._bufferService.buffer;

    addon.setMetadata(
      makeMetadata({ generation: 1, screen_start: 0, end_row: 24 }),
    );
    addon.setMetadata(
      makeMetadata({ generation: 1, screen_start: 3, end_row: 27 }),
    );
    expect(buffer.ybase).toBe(3);

    addon.setMetadata(
      makeMetadata({
        generation: 1,
        screen_start: 3,
        end_row: 27,
        oldest_row: 3,
      }),
    );

    expect(buffer.ybase).toBe(0);
    expect(buffer.lines.length).toBe(0);
  });

  test("applies history pages to the normal buffer while the alternate screen is active", () => {
    const addon = new LazyScrollbackAddon(undefined, undefined, true);
    const { terminal, normal, alt, setActive } =
      makeMockTerminalWithScreens("normal");
    addon.activate(terminal);

    // Reconnect handshake: metadata lays 50 placeholder rows in the normal
    // buffer while it is still the active one.
    addon.setMetadata(
      makeMetadata({ generation: 1, screen_start: 50, end_row: 74 }),
    );
    expect(normal.lines.length).toBe(50);
    expect(normal.ybase).toBe(50);

    // The snapshot then switches to the alternate screen (full-screen app).
    setActive("alt");

    // The page requested during the handshake lands now; it must patch the
    // normal buffer's placeholders, never the live alternate screen.
    (addon as any).pendingBefore = 50;
    addon.applyPage({
      generation: 1,
      start: 0,
      end: 50,
      oldest_row: 0,
      rows: Array.from({ length: 50 }, () => ({ wrapped: false, cells: [] })),
    });

    expect(alt.lines.length).toBe(24);
    expect(alt.ybase).toBe(0);
    expect(normal.lines.length).toBe(50);
    expect((addon as any).loadedStart).toBe(0);
    expect((addon as any).pendingBefore).toBeUndefined();
  });

  test("history rows render stale cells in the muted palette color", () => {
    const addon = new LazyScrollbackAddon(undefined, undefined, true);
    const { terminal, normal } = makeMockTerminalWithScreens("normal");
    addon.activate(terminal);
    addon.setMetadata(
      makeMetadata({ generation: 1, screen_start: 50, end_row: 74 }),
    );
    (addon as any).pendingBefore = 50;

    const base: Omit<HistoryCell, "text" | "stale"> = {
      width: 1,
      wide_continuation: false,
      fg: { kind: "Named", value: 0 },
      bg: { kind: "Named", value: 0 },
      bold: false,
      dim: false,
      italic: false,
      underline: false,
      inverse: false,
    };
    addon.applyPage({
      generation: 1,
      start: 49,
      end: 50,
      oldest_row: 0,
      rows: [
        {
          wrapped: false,
          cells: [
            { ...base, text: "a", stale: false },
            {
              ...base,
              text: "t",
              stale: true,
              fg: { kind: "Rgb", value: [200, 10, 10] },
            },
          ],
        },
      ],
    });

    const line = normal.lines.get(49);
    const writes = line.setCell.mock.calls;
    expect(writes[0][1].fg & 0x3000000).toBe(0);
    expect(writes[1][1].fg & 0x3000000).toBe(0x2000000);
    expect(writes[1][1].fg & 0xff).toBe(8);
    expect(writes[1][1].content & 0x1fffff).toBe("t".codePointAt(0));
  });

  test("lays placeholders into the normal buffer even when metadata arrives on the alternate screen", () => {
    const addon = new LazyScrollbackAddon(undefined, undefined, true);
    const { terminal, normal, alt, setActive } =
      makeMockTerminalWithScreens("normal");
    addon.activate(terminal);
    setActive("alt");

    addon.setMetadata(
      makeMetadata({ generation: 1, screen_start: 50, end_row: 74 }),
    );

    expect(normal.ybase).toBe(50);
    expect(normal.lines.length).toBe(50);
    expect(alt.lines.length).toBe(24);
  });

  test("restores the pre-reset viewport position for the same generation", () => {
    const addon = new LazyScrollbackAddon(undefined, undefined, true);
    const { terminal, normal } = makeMockTerminalWithScreens("normal");
    addon.activate(terminal);

    addon.setMetadata(
      makeMetadata({ generation: 1, screen_start: 100, end_row: 124 }),
    );
    // The user scrolls up into history.
    normal.ydisp = 40;
    addon.captureViewportPosition();

    // Reconnect: terminal.reset() recreates the buffer, wiping the
    // placeholders; the addon restarts like onSocketOpen does.
    normal.lines.length = 0;
    normal.ybase = 0;
    normal.ydisp = 0;
    addon.reset();
    (terminal as any).scrollToBottom.mockClear();

    addon.setMetadata(
      makeMetadata({ generation: 1, screen_start: 100, end_row: 124 }),
    );

    expect(normal.lines.length).toBe(100);
    expect(normal.ybase).toBe(100);
    expect(normal.ydisp).toBe(40);
    expect((terminal as any).scrollToBottom).not.toHaveBeenCalled();
  });

  test("keeps scroll-to-bottom when the user was following live output", () => {
    const addon = new LazyScrollbackAddon(undefined, undefined, true);
    const { terminal, normal } = makeMockTerminalWithScreens("normal");
    addon.activate(terminal);

    addon.setMetadata(
      makeMetadata({ generation: 1, screen_start: 100, end_row: 124 }),
    );
    // ydisp === ybase: parked at the live tail, not reading history.
    addon.captureViewportPosition();

    normal.lines.length = 0;
    normal.ybase = 0;
    normal.ydisp = 0;
    addon.reset();
    (terminal as any).scrollToBottom.mockClear();

    addon.setMetadata(
      makeMetadata({ generation: 1, screen_start: 120, end_row: 144 }),
    );

    expect(normal.ybase).toBe(120);
    expect(normal.ydisp).toBe(120);
    expect((terminal as any).scrollToBottom).toHaveBeenCalledTimes(1);
  });

  test("ignores a saved viewport position from a different generation", () => {
    const addon = new LazyScrollbackAddon(undefined, undefined, true);
    const { terminal, normal } = makeMockTerminalWithScreens("normal");
    addon.activate(terminal);

    addon.setMetadata(
      makeMetadata({ generation: 1, screen_start: 100, end_row: 124 }),
    );
    normal.ydisp = 40;
    addon.captureViewportPosition();

    normal.lines.length = 0;
    normal.ybase = 0;
    normal.ydisp = 0;
    addon.reset();
    (terminal as any).scrollToBottom.mockClear();

    addon.setMetadata(
      makeMetadata({ generation: 2, screen_start: 100, end_row: 124 }),
    );

    expect(normal.ydisp).toBe(100);
    expect((terminal as any).scrollToBottom).toHaveBeenCalledTimes(1);
    // The saved position is consumed, not replayed on later metadata.
    addon.setMetadata(
      makeMetadata({ generation: 1, screen_start: 100, end_row: 124 }),
    );
    expect(normal.ydisp).toBe(100);
  });

  test("applies a page then chains the next request while the viewport stays above the boundary", () => {
    const requests: HistoryRequest[] = [];
    const addon = new LazyScrollbackAddon(
      (request) => requests.push(request),
      undefined,
      true,
    );
    const { terminal } = makeMockTerminalWithScreens("normal");
    addon.activate(terminal);

    addon.setMetadata(
      makeMetadata({ generation: 1, screen_start: 100, end_row: 124 }),
    );
    // The user is parked deep in history (viewportY is 0 in the mock), far
    // above the loaded boundary at row 100.
    (addon as any).pendingBefore = 100;
    addon.applyPage({
      generation: 1,
      start: 40,
      end: 100,
      oldest_row: 0,
      rows: Array.from({ length: 60 }, () => ({ wrapped: false, cells: [] })),
    });

    expect((addon as any).loadedStart).toBe(40);
    // No scroll event follows the page application, so the addon re-checks
    // the viewport itself and immediately requests the next page down.
    expect(requests).toEqual([{ generation: 1, before: 40, limit: 60 }]);
    expect((addon as any).pendingBefore).toBe(40);
  });

  test("does not request history pages while the alternate screen is active", () => {
    const requests: HistoryRequest[] = [];
    const addon = new LazyScrollbackAddon(
      (request) => requests.push(request),
      undefined,
      true,
    );
    const { terminal, setActive } = makeMockTerminalWithScreens("normal");
    addon.activate(terminal);

    addon.setMetadata(
      makeMetadata({ generation: 1, screen_start: 50, end_row: 74 }),
    );

    // On the alternate screen viewportY is pinned at 0; that must not be
    // mistaken for "user scrolled near the top of the scrollback".
    setActive("alt");
    (addon as any).checkViewport(0);
    expect(requests).toEqual([]);

    // Back on the normal screen, scrolling near the top pages as usual.
    setActive("normal");
    (addon as any).checkViewport(0);
    expect(requests).toEqual([{ generation: 1, before: 50, limit: 60 }]);
  });

  test("keeps the screen rows intact when the server drops its scrollback again", () => {
    // Regression for the duplicated screen: a full-screen app can scroll the
    // server's scrollback up (the client then inserts placeholder rows) and
    // clear it again right after. Capping lines.maxLength below the buffer
    // length made xterm's CircularList.splice collapse every slot onto one
    // line object, so the whole screen painted the same row. A real
    // Terminal is required for the true CircularList semantics.
    const rows = 24;
    const terminal = new Terminal({ cols: 80, rows, scrollback: 1000 });
    const lazy = new LazyScrollbackAddon(undefined, undefined, true);
    const frame = new ScreenFrameAddon();
    terminal.loadAddon(lazy);
    terminal.loadAddon(frame);

    const buffer = (terminal as any)._core._bufferService.buffers.normal;

    lazy.setMetadata(
      makeMetadata({
        generation: 1,
        screen_start: 0,
        end_row: rows,
        screen_rows: rows,
      }),
    );
    frame.applySnapshot(makeSnapshot(rows));

    // The server scrolled: its scrollback now holds rows before the screen.
    lazy.setMetadata(
      makeMetadata({
        generation: 1,
        screen_start: rows - 1,
        end_row: rows - 1 + rows,
        screen_rows: rows,
      }),
    );
    expect(buffer.lines.length).toBe(rows + (rows - 1));

    // ...and cleared it again, which is what a TUI redraw does.
    lazy.setMetadata(
      makeMetadata({
        generation: 1,
        screen_start: 0,
        end_row: rows,
        screen_rows: rows,
      }),
    );

    expect(buffer.lines.length).toBeLessThanOrEqual(buffer.lines.maxLength);

    // Every visible row must still be its own line holding its own text.
    frame.applyDiff(makeDiff(rows));
    const view = Array.from({ length: rows }, (_, y) =>
      buffer.lines.get(buffer.ydisp + y),
    );
    expect(new Set(view).size).toBe(rows);
    expect(view.map((line) => line.getCell(0).getChars())).toEqual(
      Array.from({ length: rows }, (_, y) => String.fromCharCode(65 + y)),
    );
  });
});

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

function makeSnapshot(rows: number): ScreenSnapshot {
  return {
    generation: 1,
    revision: 1,
    active_screen: "normal",
    screen_rows: rows,
    columns: 80,
    screen: Array.from({ length: rows }, (_, y) => ({
      wrapped: false,
      cells: [makeCell(String.fromCharCode(65 + y))],
    })),
    cursor: { row: 0, column: 0, visible: true },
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
    title: null,
  };
}

function makeDiff(rows: number): ScreenDiff {
  return {
    generation: 1,
    base_revision: 1,
    revision: 2,
    active_screen: "normal",
    screen_rows: rows,
    columns: 80,
    cell_runs: Array.from({ length: rows }, (_, y) => ({
      row: y,
      column: 0,
      wrapped: false,
      cells: [makeCell(String.fromCharCode(65 + y))],
    })),
    cursor: { row: 0, column: 0, visible: true },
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
    title: null,
  };
}
