import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { __resetHotkeysForTests, setChord } from "../../../../hotkeys/store";
import type { ClientOptions, XtermOptions } from "../index";
import { Xterm } from "../index";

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

function makeTerminalStub() {
  const listener = () => ({ dispose: () => {} });
  return {
    rows: 24,
    cols: 80,
    options: {} as Record<string, unknown>,
    buffer: { active: { viewportY: 0, baseY: 0 } },
    _core: { _bufferService: {}, viewport: {} },
    reset: vi.fn(),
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
}

interface Harness {
  handler: (event: KeyboardEvent) => boolean;
  open: ReturnType<typeof vi.fn>;
}

function makeHarness(): Harness {
  const xterm = new Xterm(options, () => {});
  const internals = xterm as unknown as {
    terminal: ReturnType<typeof makeTerminalStub>;
    initListeners(): void;
    searchController: { open(): void; close(): void; isOpen: boolean };
  };
  const terminal = makeTerminalStub();
  internals.terminal = terminal;
  const open = vi.fn();
  internals.searchController = { open, close: vi.fn(), isOpen: false };
  internals.initListeners();
  const calls = terminal.attachCustomKeyEventHandler.mock.calls;
  expect(calls.length).toBeGreaterThan(0);
  return { handler: calls[0][0] as (event: KeyboardEvent) => boolean, open };
}

function keydown(init: KeyboardEventInit): KeyboardEvent {
  return new KeyboardEvent("keydown", {
    cancelable: true,
    ...init,
  });
}

describe("terminal find chord", () => {
  beforeEach(() => {
    __resetHotkeysForTests();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  test("opens find on the effective default and consumes the event", () => {
    const { handler, open } = makeHarness();
    const event = keydown({ code: "KeyF", key: "f", ctrlKey: true });
    const stop = vi.spyOn(event, "stopPropagation");

    expect(handler(event)).toBe(false);
    expect(open).toHaveBeenCalledTimes(1);
    expect(stop).toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(true);
  });

  test("follows a rebound find chord", () => {
    setChord("terminal.find", {
      code: "KeyG",
      meta: false,
      ctrl: true,
      alt: false,
      shift: true,
    });
    const { handler, open } = makeHarness();

    expect(
      handler(
        keydown({ code: "KeyG", key: "G", ctrlKey: true, shiftKey: true }),
      ),
    ).toBe(false);
    expect(open).toHaveBeenCalledTimes(1);

    // The previous default now belongs to the PTY again.
    expect(handler(keydown({ code: "KeyF", key: "f", ctrlKey: true }))).toBe(
      true,
    );
    expect(open).toHaveBeenCalledTimes(1);
  });

  test("leaves a shell chord for the shell's capture listener", () => {
    const { handler, open } = makeHarness();
    // Ctrl+B is the shell's sidebar toggle; the terminal must not claim it.
    expect(handler(keydown({ code: "KeyB", key: "b", ctrlKey: true }))).toBe(
      true,
    );
    expect(open).not.toHaveBeenCalled();
  });
});
