import { describe, expect, test, vi } from "vitest";
import { Xterm } from "../index";
import type { ClientOptions, XtermOptions } from "../index";
import type { HistoryMetadata } from "../protocol/types";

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

const options: XtermOptions = {
  wsUrl: "ws://127.0.0.1:1/ws",
  tokenUrl: "/token",
  flowControl: { limit: 1000, highWater: 800, lowWater: 200 },
  clientOptions,
  termOptions: {},
};

function makeMetadata(
  overrides: Partial<HistoryMetadata> = {},
): HistoryMetadata {
  return {
    generation: 1,
    revision: 1,
    columns: 80,
    screen_start: 50,
    end_row: 74,
    screen_rows: 24,
    oldest_row: 0,
    ...overrides,
  };
}

function makeFrame(prefix: string, payload: string): ArrayBuffer {
  const bytes = new TextEncoder().encode(payload);
  const frame = new Uint8Array(1 + bytes.length);
  frame[0] = prefix.charCodeAt(0);
  frame.set(bytes, 1);
  return frame.buffer;
}

interface MockBuffer {
  cols: number;
  lines: any[] & { maxLength?: number };
  ybase: number;
  ydisp: number;
  y: number;
  x: number;
  getNullCell(): unknown;
  getBlankLine(cell: unknown): unknown;
}

/**
 * Terminal stub shaped like the xterm core internals the addons touch. Its
 * `reset()` faithfully mimics Terminal.reset(): the buffer is recreated
 * empty, so every placeholder scrollback row disappears.
 */
function makeTerminalStub() {
  const nullCell = { content: 0 };
  const lines = Object.assign([], { maxLength: 0 }) as any[] & {
    maxLength?: number;
  };
  const buffer: MockBuffer = {
    cols: 80,
    lines,
    ybase: 0,
    ydisp: 0,
    y: 0,
    x: 0,
    getNullCell: () => nullCell,
    getBlankLine: () => ({ content: "" }),
  };
  const listener = () => ({ dispose: () => {} });
  const terminal = {
    rows: 24,
    cols: 80,
    options: { scrollback: 1000 } as Record<string, unknown>,
    buffer: { active: { viewportY: 0, baseY: 0 } },
    element: undefined,
    _core: {
      _bufferService: { buffer },
      viewport: { syncScrollArea: vi.fn() },
    },
    reset: vi.fn(() => {
      buffer.lines.length = 0;
      buffer.ybase = 0;
      buffer.ydisp = 0;
      buffer.y = 0;
      buffer.x = 0;
    }),
    focus: vi.fn(),
    scrollToBottom: vi.fn(),
    refresh: vi.fn(),
    onTitleChange: vi.fn(listener),
    onData: vi.fn(listener),
    onScroll: vi.fn(listener),
    onBinary: vi.fn(listener),
    onResize: vi.fn(listener),
    onSelectionChange: vi.fn(listener),
    attachCustomKeyEventHandler: vi.fn(),
  };
  return { terminal, buffer };
}

interface XtermInternals {
  onSocketOpen(): void;
  onSocketData(ev: { data: ArrayBuffer }): void;
  terminal: unknown;
  socket: { readyState: number; send(data: unknown): void };
  overlayAddon: { showOverlay(msg: string, timeout?: number): void };
  lazyScrollbackAddon: {
    activate(terminal: never): void;
    reset(): void;
  };
  screenFrameAddon: { reset(): void };
}

function makeXterm(): {
  internals: XtermInternals;
  terminal: ReturnType<typeof makeTerminalStub>["terminal"];
  buffer: MockBuffer;
} {
  const xterm = new Xterm(options, () => {});
  const internals = xterm as unknown as XtermInternals;
  const { terminal, buffer } = makeTerminalStub();
  internals.terminal = terminal;
  internals.socket = { readyState: WebSocket.OPEN, send: vi.fn() };
  internals.overlayAddon.showOverlay = vi.fn();
  // open() never runs in this test, so activate the addon against the stub.
  internals.lazyScrollbackAddon.activate(terminal as never);
  return { internals, terminal, buffer };
}

describe("reconnect scrollback restoration", () => {
  test("first connect does not reset the scrollback/frame addons", () => {
    const { internals } = makeXterm();
    const lazyReset = vi.spyOn(internals.lazyScrollbackAddon, "reset");
    const frameReset = vi.spyOn(internals.screenFrameAddon, "reset");

    internals.onSocketOpen();

    expect(lazyReset).not.toHaveBeenCalled();
    expect(frameReset).not.toHaveBeenCalled();
  });

  test("reconnect resets the scrollback/frame addons alongside the terminal", () => {
    const { internals, terminal } = makeXterm();
    const lazyReset = vi.spyOn(internals.lazyScrollbackAddon, "reset");
    const frameReset = vi.spyOn(internals.screenFrameAddon, "reset");

    internals.onSocketOpen(); // first connect
    internals.onSocketOpen(); // reconnect

    expect(terminal.reset).toHaveBeenCalledTimes(1);
    expect(lazyReset).toHaveBeenCalledTimes(1);
    expect(frameReset).toHaveBeenCalledTimes(1);
  });

  test("replayed same-generation HISTORY_META rebuilds scrollback after reconnect", () => {
    const { internals, buffer } = makeXterm();
    const metadata = makeMetadata();

    // First connect: the metadata handshake lays 50 placeholder rows.
    internals.onSocketOpen();
    internals.onSocketData({
      data: makeFrame("5", JSON.stringify(metadata)),
    });
    expect(buffer.ybase).toBe(50);
    expect(buffer.lines.length).toBe(50);

    // Reconnect: terminal.reset() wipes the buffer, then the server replays
    // the *same-generation* metadata (the session generation only bumps on
    // resize/invalidate, not on reconnect).
    internals.onSocketOpen();
    expect(buffer.ybase).toBe(0);
    expect(buffer.lines.length).toBe(0);

    internals.onSocketData({
      data: makeFrame("5", JSON.stringify(metadata)),
    });

    // The scrollback region must exist again, or the user cannot scroll up
    // and page splices would land at absolute indexes past the buffer end.
    expect(buffer.ybase).toBe(50);
    expect(buffer.lines.length).toBe(50);
  });
});
