import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { SearchController } from "../searchController";
import type { FindBarState, FindOptions } from "../searchController";
import { LazyScrollbackAddon } from "../addons/lazyScrollback";
import type { HistoryMetadata, SearchResults } from "../protocol/types";

const OPTIONS: FindOptions = {
  caseSensitive: false,
  wholeWord: false,
  regex: false,
};

/**
 * The controller re-verifies literal matches against the loaded line text,
 * so fixtures use query "err" with len 3 and line text "err err err ..."
 * where a match at col 0/4/8/... verifies cleanly; jump tests that want a
 * mismatch set explicit line text.
 */
const FABRICATED_LINE = "err ".repeat(20);

function makeMetadata(
  overrides: Partial<HistoryMetadata> = {},
): HistoryMetadata {
  return {
    generation: 7,
    revision: 1,
    columns: 80,
    screen_start: 100,
    end_row: 124,
    screen_rows: 24,
    oldest_row: 0,
    ...overrides,
  };
}

function makeResults(
  matches: [number, number, number][],
  overrides: Partial<SearchResults> = {},
): SearchResults {
  return {
    id: 1,
    generation: 7,
    total: matches.length,
    truncated: false,
    matches,
    ...overrides,
  };
}

interface StubDecoration {
  options: { x?: number; width?: number; backgroundColor?: string };
  dispose: ReturnType<typeof vi.fn>;
}

interface StubMarker {
  line: number;
  isDisposed: boolean;
  dispose: ReturnType<typeof vi.fn>;
  onDispose: (cb: () => void) => void;
}

/**
 * Terminal stub shaped around what SearchController touches: marker and
 * decoration creation, buffer reads for literal verification, scrolling.
 * Unspecified lines fabricate FABRICATED_LINE so verification passes.
 */
function makeTerminalStub(initialLines: Record<number, string> = {}) {
  const decorations: StubDecoration[] = [];
  const markers: StubMarker[] = [];
  const lines: Record<number, string> = { ...initialLines };
  const buffer = {
    active: {
      baseY: 100,
      cursorY: 23,
      viewportY: 100,
      getLine: (index: number) => ({
        translateToString: () => lines[index] ?? FABRICATED_LINE,
      }),
    },
    onBufferChange: vi.fn(() => ({ dispose: () => {} })),
  };
  const terminal = {
    rows: 24,
    buffer,
    scrollToLine: vi.fn(),
    focus: vi.fn(),
    registerMarker: vi.fn((offset: number) => {
      const marker: StubMarker = {
        line: buffer.active.baseY + buffer.active.cursorY + offset,
        isDisposed: false,
        dispose: vi.fn(),
        onDispose: () => {},
      };
      markers.push(marker);
      return marker;
    }),
    registerDecoration: vi.fn((options: StubDecoration["options"]) => {
      const decoration: StubDecoration = { options, dispose: vi.fn() };
      decorations.push(decoration);
      return decoration;
    }),
  };
  return { terminal, decorations, markers, lines, buffer };
}

function makeScrollbackStub() {
  return {
    isRowLoaded: vi.fn((row: number) => row >= 40),
    isAltScreenActive: vi.fn(() => false),
    ensureRow: vi.fn((_row: number) => Promise.resolve(true)),
    onPageApplied: undefined as undefined | (() => void),
  };
}

function makeController() {
  const sent: Record<string, unknown>[] = [];
  const states: FindBarState[] = [];
  const { terminal, decorations, markers, lines, buffer } =
    makeTerminalStub();
  const scrollback = makeScrollbackStub();
  const controller = new SearchController((request) =>
    sent.push(request as unknown as Record<string, unknown>), 10);
  controller.attach(terminal as never, scrollback as never);
  controller.setListener((state) => states.push(state));
  return {
    controller,
    sent,
    states,
    terminal,
    decorations,
    markers,
    lines,
    buffer,
    scrollback,
  };
}

const latest = (h: { states: FindBarState[] }) =>
  h.states[h.states.length - 1];

describe("SearchController request/response", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  test("open + query sends a generation-tagged '7' request after the debounce", async () => {
    const h = makeController();
    h.controller.setMetadata(makeMetadata({ generation: 7 }));
    h.controller.open();
    h.controller.setQuery("err", OPTIONS);
    expect(h.sent).toHaveLength(0); // debounced
    await vi.advanceTimersByTimeAsync(10);
    expect(h.sent).toEqual([
      {
        id: 1,
        generation: 7,
        query: "err",
        case_sensitive: false,
        whole_word: false,
        regex: false,
      },
    ]);
    expect(latest(h).searching).toBe(true);
  });

  test("results apply and decorate loaded matches only", async () => {
    const h = makeController();
    h.controller.setMetadata(makeMetadata({ generation: 7 }));
    h.controller.open();
    h.controller.setQuery("err required", OPTIONS);
    await vi.advanceTimersByTimeAsync(10);
    // rows >= 40 are "loaded" per the scrollback stub
    h.controller.handleResults(
      makeResults([
        [10, 0, 3], // not loaded -> no decoration
        [42, 4, 3],
        [55, 8, 3],
      ]),
    );
    const state = latest(h);
    expect(state).toMatchObject({
      searching: false,
      activeIndex: 0,
      total: 3,
      truncated: false,
    });
    expect(h.terminal.registerDecoration).toHaveBeenCalledTimes(2);
    expect(h.decorations.map((d) => d.options.x)).toEqual([4, 8]);
    expect(h.decorations.every((d) => d.options.width === 3)).toBe(true);
  });

  test("stale replies (wrong id or generation) leave state unchanged", async () => {
    const h = makeController();
    h.controller.setMetadata(makeMetadata({ generation: 7 }));
    h.controller.open();
    h.controller.setQuery("err", OPTIONS);
    await vi.advanceTimersByTimeAsync(10);

    h.controller.handleResults(makeResults([[42, 0, 3]], { id: 99 }));
    h.controller.handleResults(makeResults([[42, 0, 3]], { generation: 6 }));
    expect(latest(h).searching).toBe(true);
    expect(latest(h).total).toBe(0);
    expect(h.terminal.registerDecoration).not.toHaveBeenCalled();

    // ...and the correct answer finally applies.
    h.controller.handleResults(makeResults([[42, 0, 3]]));
    expect(latest(h).total).toBe(1);
  });

  test("invalid regex error clears results and reports the state; session unaffected", async () => {
    const h = makeController();
    h.controller.setMetadata(makeMetadata({ generation: 7 }));
    h.controller.open();
    h.controller.setQuery("(unclosed", { ...OPTIONS, regex: true });
    await vi.advanceTimersByTimeAsync(10);
    h.controller.handleError({
      id: 1,
      generation: 7,
      kind: "invalid-regex",
      message: "bad pattern",
    });
    expect(latest(h)).toMatchObject({
      error: "invalid-regex",
      searching: false,
      total: 0,
      activeIndex: -1,
    });
    // Next query runs normally again.
    h.controller.setQuery("err", OPTIONS);
    await vi.advanceTimersByTimeAsync(10);
    expect(h.sent).toHaveLength(2);
    expect(latest(h).error).toBeUndefined();
  });

  test("empty query sends nothing and keeps zero results", async () => {
    const h = makeController();
    h.controller.setMetadata(makeMetadata());
    h.controller.open();
    h.controller.setQuery("", OPTIONS);
    await vi.advanceTimersByTimeAsync(10);
    expect(h.sent).toHaveLength(0);
    expect(latest(h).total).toBe(0);
  });
});

describe("SearchController navigation", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  async function applyMatches(
    h: ReturnType<typeof makeController>,
    matches: [number, number, number][],
  ) {
    h.controller.setMetadata(makeMetadata({ generation: 7 }));
    h.controller.open();
    h.controller.setQuery("err", OPTIONS);
    await vi.advanceTimersByTimeAsync(10);
    h.controller.handleResults(makeResults(matches));
  }

  test("next/previous cycles in history order with wraparound", async () => {
    const h = makeController();
    await applyMatches(h, [
      [42, 0, 3],
      [43, 4, 3],
      [44, 8, 3],
    ]);
    expect(latest(h).activeIndex).toBe(0);
    h.controller.next();
    expect(latest(h).activeIndex).toBe(1);
    h.controller.next();
    h.controller.next(); // wrap
    expect(latest(h).activeIndex).toBe(0);
    h.controller.prev(); // wrap back
    expect(latest(h).activeIndex).toBe(2);
    expect(latest(h).total).toBe(3);
  });

  test("100+ navigations never desync the counter", async () => {
    const h = makeController();
    await applyMatches(h, [
      [42, 0, 3],
      [43, 4, 3],
      [44, 8, 3],
      [45, 12, 3],
      [46, 16, 3],
    ]);
    for (let i = 0; i < 103; i++) h.controller.next();
    expect(latest(h).activeIndex).toBe(103 % 5); // 3
    for (let i = 0; i < 101; i++) h.controller.prev();
    expect(latest(h).activeIndex).toBe((103 - 101 + 500) % 5); // 2
    expect(latest(h).total).toBe(5);
  });

  test("zero results: navigation is a no-op and the counter stays zero", async () => {
    const h = makeController();
    await applyMatches(h, []);
    h.controller.next();
    h.controller.prev();
    expect(latest(h)).toMatchObject({ activeIndex: -1, total: 0 });
  });

  test("truncated results surface the flag for the counter", async () => {
    const h = makeController();
    h.controller.setMetadata(makeMetadata({ generation: 7 }));
    h.controller.open();
    h.controller.setQuery("a", OPTIONS);
    await vi.advanceTimersByTimeAsync(10);
    // Unloaded row keeps the async jump pending; the state snapshot
    // reflects the raw result boundary first.
    h.controller.handleResults(
      makeResults([[30, 0, 3]], { total: 10001, truncated: true }),
    );
    expect(latest(h)).toMatchObject({ total: 10001, truncated: true });
  });
});

describe("SearchController jumps", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  test("loaded match scrolls immediately to its buffer line", async () => {
    const h = makeController();
    h.controller.setMetadata(makeMetadata({ generation: 7 }));
    h.controller.open();
    h.controller.setQuery("err", OPTIONS);
    await vi.advanceTimersByTimeAsync(10);
    h.controller.handleResults(makeResults([[64, 4, 3]]));
    await vi.runAllTimersAsync();
    expect(h.scrollback.ensureRow).not.toHaveBeenCalled();
    // buffer line = absolute row - oldest_row (0 here)
    expect(h.terminal.scrollToLine).toHaveBeenCalledWith(64);
  });

  test("unloaded match pages through ensureRow then scrolls", async () => {
    const h = makeController();
    h.scrollback.ensureRow = vi.fn(async () => {
      h.scrollback.isRowLoaded = vi.fn(() => true);
      h.lines[10] = "err";
      return true;
    });
    h.controller.setMetadata(makeMetadata({ generation: 7 }));
    h.controller.open();
    h.controller.setQuery("err", OPTIONS);
    await vi.advanceTimersByTimeAsync(10);
    h.controller.handleResults(makeResults([[10, 0, 3]]));
    await vi.runAllTimersAsync();
    expect(h.scrollback.ensureRow).toHaveBeenCalledWith(10);
    expect(h.terminal.scrollToLine).toHaveBeenCalledWith(10);
  });

  test("ensureRow failure drops the match without scrolling", async () => {
    const h = makeController();
    h.scrollback.ensureRow = vi.fn(() => Promise.resolve(false));
    h.controller.setMetadata(makeMetadata({ generation: 7 }));
    h.controller.open();
    h.controller.setQuery("err", OPTIONS);
    await vi.advanceTimersByTimeAsync(10);
    h.controller.handleResults(
      makeResults([
        [10, 0, 3],
        [50, 0, 3],
      ]),
    );
    await vi.runAllTimersAsync();
    expect(latest(h).total).toBe(1); // first match dropped from the list
    expect(h.terminal.scrollToLine).not.toHaveBeenCalled();
  });

  test("evicted match (out of retained range) is dropped on jump", async () => {
    const h = makeController();
    h.controller.setMetadata(makeMetadata({ generation: 7 }));
    h.controller.open();
    h.controller.setQuery("err", OPTIONS);
    await vi.advanceTimersByTimeAsync(10);
    h.controller.handleResults(makeResults([[50, 0, 3]]));
    await vi.runAllTimersAsync();
    const scrollCalls = h.terminal.scrollToLine.mock.calls.length;
    expect(scrollCalls).toBe(1);

    // Retained window moves past row 50 (same generation).
    h.controller.setMetadata(
      makeMetadata({ generation: 7, oldest_row: 60, end_row: 160 }),
    );
    h.controller.next(); // single entry wraps onto itself -> jump attempt
    await vi.runAllTimersAsync();
    expect(latest(h).total).toBe(0);
    expect(h.terminal.scrollToLine.mock.calls.length).toBe(scrollCalls);
  });

  test("literal match text mismatch after paging drops the match", async () => {
    const h = makeController();
    h.scrollback.ensureRow = vi.fn(async () => {
      h.scrollback.isRowLoaded = vi.fn(() => true);
      h.lines[10] = "unexpected contents"; // same row, different text
      return true;
    });
    h.controller.setMetadata(makeMetadata({ generation: 7 }));
    h.controller.open();
    h.controller.setQuery("err", OPTIONS);
    await vi.advanceTimersByTimeAsync(10);
    h.controller.handleResults(makeResults([[10, 0, 3]]));
    await vi.runAllTimersAsync();
    expect(latest(h).total).toBe(0);
    expect(h.terminal.scrollToLine).not.toHaveBeenCalled();
  });

  test("case-insensitive verification accepts differing text case", async () => {
    const h = makeController();
    h.scrollback.ensureRow = vi.fn(async () => {
      h.scrollback.isRowLoaded = vi.fn(() => true);
      h.lines[10] = "ERR here";
      return true;
    });
    h.controller.setMetadata(makeMetadata({ generation: 7 }));
    h.controller.open();
    h.controller.setQuery("err", OPTIONS);
    await vi.advanceTimersByTimeAsync(10);
    h.controller.handleResults(makeResults([[10, 0, 3]]));
    await vi.runAllTimersAsync();
    expect(h.terminal.scrollToLine).toHaveBeenCalledWith(10);
  });
});

describe("SearchController decorations and lifecycle", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  test("close clears every decoration and returns focus", async () => {
    const h = makeController();
    h.controller.setMetadata(makeMetadata({ generation: 7 }));
    h.controller.open();
    h.controller.setQuery("err", OPTIONS);
    await vi.advanceTimersByTimeAsync(10);
    h.controller.handleResults(
      makeResults([
        [42, 0, 3],
        [50, 0, 3],
      ]),
    );
    expect(h.decorations).toHaveLength(2);

    h.controller.close();
    for (const d of h.decorations) expect(d.dispose).toHaveBeenCalled();
    for (const m of h.markers) expect(m.dispose).toHaveBeenCalled();
    expect(latest(h).open).toBe(false);
    expect(latest(h).total).toBe(0);
    expect(h.terminal.focus).toHaveBeenCalled();
  });

  test("a new query clears decorations for the old results", async () => {
    const h = makeController();
    h.controller.setMetadata(makeMetadata({ generation: 7 }));
    h.controller.open();
    h.controller.setQuery("err", OPTIONS);
    await vi.advanceTimersByTimeAsync(10);
    h.controller.handleResults(makeResults([[42, 0, 3]]));
    expect(h.decorations).toHaveLength(1);

    h.controller.setQuery("other", OPTIONS);
    await vi.advanceTimersByTimeAsync(10);
    // Cleared while the new request is in flight.
    expect(h.decorations[0].dispose).toHaveBeenCalled();
    expect(latest(h).searching).toBe(true);
  });

  test("generation change discards results and re-runs the open query", async () => {
    const h = makeController();
    h.controller.setMetadata(makeMetadata({ generation: 7 }));
    h.controller.open();
    h.controller.setQuery("err", OPTIONS);
    await vi.advanceTimersByTimeAsync(10);
    h.controller.handleResults(makeResults([[42, 0, 3]]));
    expect(latest(h).total).toBe(1);

    // Resize replays metadata with a new generation.
    h.controller.setMetadata(makeMetadata({ generation: 8 }));
    expect(latest(h).total).toBe(0);
    await vi.advanceTimersByTimeAsync(10);
    // Re-ran the same query against the new generation.
    expect(h.sent).toHaveLength(2);
    expect(h.sent[1]).toMatchObject({ generation: 8, query: "err" });
  });

  test("page applied refresh adds decorations for newly loaded matches", async () => {
    const h = makeController();
    h.controller.setMetadata(makeMetadata({ generation: 7 }));
    h.controller.open();
    h.controller.setQuery("err", OPTIONS);
    await vi.advanceTimersByTimeAsync(10);
    h.controller.handleResults(
      makeResults([
        [30, 0, 3], // starts unloaded
        [42, 0, 3],
      ]),
    );
    expect(h.terminal.registerDecoration).toHaveBeenCalledTimes(1);

    // Scrolling paged row 30 in: the hook decorates it now.
    h.scrollback.isRowLoaded = vi.fn(() => true);
    h.decorations.length = 0; // count only the rebuild below
    h.scrollback.onPageApplied?.();
    await vi.runAllTimersAsync();
    expect(h.terminal.registerDecoration.mock.calls.length).toBeGreaterThanOrEqual(2);
  });

  test("alt screen active: no decorations painted", async () => {
    const h = makeController();
    h.scrollback.isAltScreenActive = vi.fn(() => true);
    h.controller.setMetadata(makeMetadata({ generation: 7 }));
    h.controller.open();
    h.controller.setQuery("err", OPTIONS);
    await vi.advanceTimersByTimeAsync(10);
    h.controller.handleResults(makeResults([[42, 0, 3]]));
    expect(h.terminal.registerDecoration).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// ensureRow on the real LazyScrollbackAddon against a terminal/internals stub
// ---------------------------------------------------------------------------

type MockLine = {
  length: number;
  setCell: ReturnType<typeof vi.fn>;
  isWrapped: boolean;
};

function makeInternalsStub() {
  const nullCell = { content: 0 };
  const lines: unknown[] & {
    maxLength?: number;
    get?: (i: number) => unknown;
  } = Object.assign([], { maxLength: 0 });
  lines.get = (i: number) => lines[i];
  const buffer = {
    cols: 80,
    lines,
    ybase: 100,
    ydisp: 100,
    y: 0,
    x: 0,
    getNullCell: () => nullCell,
    getBlankLine: (_cell: unknown, wrapped = false): MockLine => ({
      length: 80,
      setCell: vi.fn(),
      isWrapped: wrapped,
    }),
  };
  const terminal = {
    rows: 24,
    options: { scrollback: 1000 } as Record<string, unknown>,
    buffer: { active: { viewportY: 100, baseY: 100 } },
    element: undefined,
    _core: {
      _bufferService: { buffer },
      viewport: { syncScrollArea: vi.fn() },
    },
    refresh: vi.fn(),
    scrollToBottom: vi.fn(),
    onScroll: vi.fn(() => ({ dispose: () => {} })),
  };
  return { terminal, buffer, lines };
}

const fakeRow = () => ({
  wrapped: false,
  cells: [],
});

function fakePage(start: number, end: number, generation = 1) {
  return {
    generation,
    start,
    end,
    oldest_row: 0,
    rows: Array.from({ length: end - start }, fakeRow),
  };
}

describe("LazyScrollbackAddon.ensureRow", () => {
  test("pages sequentially until the target row is loaded, without gaps", async () => {
    const requests: number[] = [];
    const { terminal, lines } = makeInternalsStub();
    const addon = new LazyScrollbackAddon((request) => {
      requests.push(request.before);
      // Each page arrives asynchronously, mirroring the WS round trip.
      setTimeout(() => {
        addon.applyPage(fakePage(request.before - 15, request.before));
      }, 0);
    });
    addon.activate(terminal as never);
    // Fresh-generation metadata: 100 placeholder rows (loadedStart = 100),
    // live screen buffered above them.
    addon.setMetadata(
      makeMetadata({
        generation: 1,
        screen_start: 100,
        end_row: 124,
        oldest_row: 0,
      }),
    );

    const done = addon.ensureRow(70);
    expect(requests).toEqual([100]); // first page kicked immediately
    await new Promise((resolve) => setTimeout(resolve, 0)); // page 1 lands
    expect(requests).toEqual([100, 85]); // kept walking backward
    await new Promise((resolve) => setTimeout(resolve, 0)); // page 2 lands
    await expect(done).resolves.toBe(true);
    // Loaded target region replaced placeholder rows contiguously:
    // [0..55) placeholders, [55..100) page rows, then the screen block.
    expect(addon.isRowLoaded(70)).toBe(true);
    expect(lines.length).toBe(100);
    expect(requests).toEqual([100, 85]); // no extra request once resolved
  });

  test("resolves immediately when the row is already loaded", async () => {
    const requests: number[] = [];
    const { terminal } = makeInternalsStub();
    const addon = new LazyScrollbackAddon(() => requests.push(1));
    addon.activate(terminal as never);
    addon.setMetadata(makeMetadata({ generation: 1 }));
    await expect(addon.ensureRow(110)).resolves.toBe(true);
    expect(requests).toHaveLength(0);
  });

  test("resolves false when the target left the retained range", async () => {
    const { terminal } = makeInternalsStub();
    const addon = new LazyScrollbackAddon(() => {});
    addon.activate(terminal as never);
    addon.setMetadata(makeMetadata({ generation: 1, oldest_row: 50 }));
    await expect(addon.ensureRow(30)).resolves.toBe(false);
  });

  test("a failed page settles the pending ensure as false", async () => {
    const { terminal } = makeInternalsStub();
    const addon = new LazyScrollbackAddon(() => {});
    addon.activate(terminal as never);
    addon.setMetadata(makeMetadata({ generation: 1 }));
    const done = addon.ensureRow(70);
    addon.failPage(); // server reported the range unrecoverable
    await expect(done).resolves.toBe(false);
  });

  test("generation reset settles a pending ensure as false", async () => {
    const { terminal } = makeInternalsStub();
    const addon = new LazyScrollbackAddon(() => {});
    addon.activate(terminal as never);
    addon.setMetadata(makeMetadata({ generation: 1 }));
    const done = addon.ensureRow(70);
    addon.reset();
    await expect(done).resolves.toBe(false);
  });

  test("a newer ensureRow supersedes the in-flight one", async () => {
    const requests: number[] = [];
    const { terminal } = makeInternalsStub();
    const addon = new LazyScrollbackAddon((request) => {
      requests.push(request.before);
    });
    addon.activate(terminal as never);
    addon.setMetadata(makeMetadata({ generation: 1 }));
    const first = addon.ensureRow(30);
    const second = addon.ensureRow(80);
    await expect(first).resolves.toBe(false); // superseded
    addon.applyPage(fakePage(90, 100));
    expect(requests[requests.length - 1]).toBe(90);
    addon.applyPage(fakePage(80, 90));
    await expect(second).resolves.toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Xterm frame dispatch + keybinding wiring ('r'/'e' frames into the
// controller, Ctrl/Cmd+F + Escape interception).
// ---------------------------------------------------------------------------

import { Xterm } from "../index";
import type { ClientOptions, XtermOptions } from "../index";
import { encodeSearchRequest } from "../protocol/search";

const clientOptions: ClientOptions = {
  rendererType: "dom",
  disableLeaveAlert: false,
  disableResizeOverlay: false,
  enableZmodem: false,
  enableTrzsz: false,
  enableSixel: false,
  unicodeVersion: "11",
  isWindows: false,
  trzszDragInitTimeout: 0,
  closeOnDisconnect: false,
};

const xtermOptions: XtermOptions = {
  wsUrl: "ws://127.0.0.1:1/ws",
  tokenUrl: "/token",
  flowControl: { limit: 1000, highWater: 800, lowWater: 200 },
  clientOptions,
  termOptions: {},
};

function makeFrame(prefix: string, payload: unknown): ArrayBuffer {
  const bytes = new TextEncoder().encode(
    typeof payload === "string" ? payload : JSON.stringify(payload),
  );
  const frame = new Uint8Array(1 + bytes.length);
  frame[0] = prefix.charCodeAt(0);
  frame.set(bytes, 1);
  return frame.buffer;
}

interface XtermInternals {
  onSocketData(ev: { data: ArrayBuffer }): void;
  socket: { readyState: number; send(data: unknown): void } | undefined;
  searchController: SearchController;
  terminal: unknown;
}

function makeWiredXterm() {
  const xterm = new Xterm(xtermOptions, () => {});
  const internals = xterm as unknown as XtermInternals;
  const socket = { readyState: WebSocket.OPEN, send: vi.fn() };
  internals.socket = socket as never;
  return { xterm, internals, socket };
}

describe("Xterm find wiring", () => {
  test("'r' frames reach the search controller as results", () => {
    const { internals } = makeWiredXterm();
    const spy = vi.spyOn(internals.searchController, "handleResults");
    internals.onSocketData({
      data: makeFrame("r", {
        id: 1,
        generation: 3,
        total: 2,
        truncated: false,
        matches: [
          [9, 0, 5],
          [10, 4, 5],
        ],
      }),
    });
    expect(spy).toHaveBeenCalledWith({
      id: 1,
      generation: 3,
      total: 2,
      truncated: false,
      matches: [
        [9, 0, 5],
        [10, 4, 5],
      ],
    });
  });

  test("'e' frames reach the search controller as errors", () => {
    const { internals } = makeWiredXterm();
    const spy = vi.spyOn(internals.searchController, "handleError");
    internals.onSocketData({
      data: makeFrame("e", {
        id: 1,
        generation: 4,
        kind: "invalid-regex",
        message: "bad pattern",
      }),
    });
    expect(spy).toHaveBeenCalled();
  });

  test("corrupt search frames are ignored without throwing", () => {
    const { internals } = makeWiredXterm();
    expect(() =>
      internals.onSocketData({ data: makeFrame("r", "not json") }),
    ).not.toThrow();
    expect(() =>
      internals.onSocketData({
        data: makeFrame("e", { id: "wrong-type" }),
      }),
    ).not.toThrow();
  });

  test("search requests go out as '7' frames over the websocket", () => {
    const { xterm, socket } = makeWiredXterm();
    const request = {
      id: 3,
      generation: 7,
      query: "err",
      case_sensitive: true,
      whole_word: false,
      regex: false,
    };
    const expected = encodeSearchRequest(request, "7");
    const wired = xterm as unknown as {
      sendSearchRequest(r: typeof request): void;
    };
    wired.sendSearchRequest(request);
    expect(socket.send).toHaveBeenCalledTimes(1);
    expect(socket.send.mock.calls[0][0]).toEqual(expected);
  });
});
