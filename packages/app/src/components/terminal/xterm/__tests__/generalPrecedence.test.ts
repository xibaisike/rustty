import type { ITerminalOptions } from "@xterm/xterm";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type { ClientOptions, Preferences, XtermOptions } from "../index";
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

interface XtermInternals {
  applyPreferences(
    prefs: Partial<Preferences>,
    urlOverrides?: Partial<Preferences>,
  ): void;
  onSocketData(event: MessageEvent): void;
  markActivity(): void;
  fitAddon: { fit: ReturnType<typeof vi.fn> };
  terminal: {
    options: Record<string, unknown>;
    loadAddon: ReturnType<typeof vi.fn>;
    unicode: { activeVersion: string };
  };
  options: XtermOptions;
  socket: { readyState: number; send(data: unknown): void };
}

/**
 * Bare terminal harness in the style of heartbeat.test.ts: the terminal stub
 * records option writes, and the fit addon is a spy so metric-driven re-fits
 * are observable without a real renderer.
 */
function makeXterm(termOptions: Record<string, unknown> = {}) {
  const xterm = new Xterm(options, () => {});
  const internals = xterm as unknown as XtermInternals;
  internals.fitAddon = { fit: vi.fn() };
  internals.terminal = {
    options: { ...termOptions },
    loadAddon: vi.fn(),
    unicode: { activeVersion: "6" },
  };
  internals.socket = { readyState: WebSocket.OPEN, send: () => {} };
  internals.markActivity();
  return { xterm, internals };
}

function preferencesFrame(prefs: Record<string, unknown>): MessageEvent {
  const json = new TextEncoder().encode(JSON.stringify(prefs));
  const frame = new Uint8Array(1 + json.length);
  frame[0] = 0x32; // "2" = Command.SET_PREFERENCES
  frame.set(json, 1);
  return { data: frame.buffer } as MessageEvent;
}

beforeEach(() => {
  window.history.replaceState(null, "", "/");
});

afterEach(() => {
  window.history.replaceState(null, "", "/");
});

describe("General-owned keys vs server preferences", () => {
  test("a server frame does not overwrite General-owned options", () => {
    const { internals } = makeXterm({ fontSize: 14, cursorStyle: "bar" });

    internals.applyPreferences({
      fontSize: 30,
      cursorStyle: "block",
      fontFamily: "Comic Sans MS",
      fontWeight: "bold",
      lineHeight: 2,
      cursorBlink: true,
      macOptionIsMeta: false,
    });

    expect(internals.terminal.options.fontSize).toBe(14);
    expect(internals.terminal.options.cursorStyle).toBe("bar");
    expect(internals.terminal.options.fontFamily).toBeUndefined();
    expect(internals.terminal.options.fontWeight).toBeUndefined();
    expect(internals.terminal.options.lineHeight).toBeUndefined();
    expect(internals.terminal.options.cursorBlink).toBeUndefined();
    expect(internals.terminal.options.macOptionIsMeta).toBeUndefined();
    expect(internals.fitAddon.fit).not.toHaveBeenCalled();
  });

  test("non-owned options still apply from the server frame", () => {
    const { internals } = makeXterm({});

    internals.applyPreferences({ cursorWidth: 3 });

    expect(internals.terminal.options.cursorWidth).toBe(3);
  });

  test("an explicit URL-query override still applies a owned key", () => {
    const { internals } = makeXterm({ fontSize: 14 });

    internals.applyPreferences({ fontSize: 20 }, { fontSize: 20 });

    expect(internals.terminal.options.fontSize).toBe(20);
    expect(internals.fitAddon.fit).toHaveBeenCalledTimes(1);
  });

  test("SET_PREFERENCES dispatch: URL query wins over the server value", () => {
    window.history.replaceState(null, "", "/?fontSize=20");
    const { internals } = makeXterm({ fontSize: 14 });

    internals.onSocketData(preferencesFrame({ fontSize: 30 }));

    expect(internals.terminal.options.fontSize).toBe(20);
  });

  test("SET_PREFERENCES dispatch without a query keeps the user's value", () => {
    const { internals } = makeXterm({ fontSize: 14 });

    internals.onSocketData(preferencesFrame({ fontSize: 30 }));

    expect(internals.terminal.options.fontSize).toBe(14);
  });
});

describe("updateTerminalPreferences (live General changes)", () => {
  test("applies only the changed owned keys and re-fits on metric changes", () => {
    const { xterm, internals } = makeXterm({
      fontSize: 13,
      cursorStyle: "block",
      lineHeight: 1.2,
    });
    const prev: ITerminalOptions = { fontSize: 13, cursorStyle: "block" };
    const next: ITerminalOptions = { fontSize: 16, cursorStyle: "block" };

    xterm.updateTerminalPreferences(prev, next);

    expect(internals.terminal.options.fontSize).toBe(16);
    expect(internals.terminal.options.cursorStyle).toBe("block");
    expect(internals.fitAddon.fit).toHaveBeenCalledTimes(1);

    // A non-metric change applies without another re-fit.
    const next2: ITerminalOptions = { fontSize: 16, cursorStyle: "bar" };
    xterm.updateTerminalPreferences(next, next2);
    expect(internals.terminal.options.cursorStyle).toBe("bar");
    expect(internals.fitAddon.fit).toHaveBeenCalledTimes(1);
  });

  test("line-height changes re-fit; an unchanged diff is a no-op", () => {
    const { xterm, internals } = makeXterm({ lineHeight: 1.2 });
    const prev: ITerminalOptions = { lineHeight: 1.2 };

    xterm.updateTerminalPreferences(prev, prev);
    expect(internals.fitAddon.fit).not.toHaveBeenCalled();

    xterm.updateTerminalPreferences(prev, { lineHeight: 1.5 });
    expect(internals.terminal.options.lineHeight).toBe(1.5);
    expect(internals.fitAddon.fit).toHaveBeenCalledTimes(1);
  });

  test("before open it records the latest options without touching a terminal", () => {
    const xterm = new Xterm(options, () => {});
    const internals = xterm as unknown as XtermInternals;
    const next: ITerminalOptions = { fontSize: 18 };

    expect(() => xterm.updateTerminalPreferences({}, next)).not.toThrow();
    expect(internals.options.termOptions).toBe(next);
  });
});
