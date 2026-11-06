import { describe, expect, test, vi } from "vitest";
import { Xterm } from "../index";
import type { ClientOptions, Preferences, XtermOptions } from "../index";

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
  localEcho: true,
  localEchoTimeoutMs: 200,
};

const options: XtermOptions = {
  wsUrl: "ws://127.0.0.1:1/ws",
  tokenUrl: "/token",
  flowControl: { limit: 1000, highWater: 800, lowWater: 200 },
  clientOptions,
  termOptions: {},
};

interface XtermInternals {
  handleTerminalData(data: string): void;
  applyPreferences(prefs: Partial<Preferences>): void;
  localEchoAddon: {
    predict(data: string): void;
    enabled: boolean;
    timeoutMs: number;
  };
  localEchoEnabled: boolean;
  cellDiff: boolean;
  terminal: unknown;
  socket: { readyState: number; send(data: unknown): void };
}

function makeXterm(): {
  xterm: Xterm;
  internals: XtermInternals;
  predict: ReturnType<typeof vi.fn>;
  sent: unknown[];
} {
  const xterm = new Xterm(options, () => {});
  const internals = xterm as unknown as XtermInternals;
  // The input path schedules a debounced scrollToBottom; give it enough of a
  // terminal shape to stay a no-op outside tests that advance timers.
  internals.terminal = {
    buffer: { active: { viewportY: 0, baseY: 0 } },
    scrollToBottom: () => {},
  };
  const sent: unknown[] = [];
  internals.socket = {
    readyState: WebSocket.OPEN,
    send: (data) => sent.push(data),
  };
  const predict = vi.fn();
  internals.localEchoAddon.predict = predict;
  return { xterm, internals, predict, sent };
}

describe("local echo input wiring", () => {
  test("typed data is predicted before it is sent", () => {
    const { internals, predict, sent } = makeXterm();
    const order: string[] = [];
    predict.mockImplementation(() => order.push("predict"));
    const origSend = internals.socket.send;
    internals.socket.send = (data) => {
      order.push("send");
      origSend(data);
    };

    internals.handleTerminalData("a");

    expect(predict).toHaveBeenCalledWith("a");
    expect(order).toEqual(["predict", "send"]);
    expect(sent).toHaveLength(1);
  });

  test("legacy (cellDiff=false) clients never predict", () => {
    const { internals, predict } = makeXterm();
    internals.cellDiff = false;

    internals.handleTerminalData("a");

    expect(predict).not.toHaveBeenCalled();
  });

  test("disabled local echo never predicts", () => {
    const { internals, predict } = makeXterm();
    internals.applyPreferences({ localEcho: false });

    internals.handleTerminalData("a");

    expect(predict).not.toHaveBeenCalled();
    expect(internals.localEchoEnabled).toBe(false);
    expect(internals.localEchoAddon.enabled).toBe(false);
  });

  test("localEchoTimeoutMs preference reaches the addon", () => {
    const { internals } = makeXterm();
    internals.applyPreferences({ localEchoTimeoutMs: 500 });

    expect(internals.localEchoAddon.timeoutMs).toBe(500);
  });
});
