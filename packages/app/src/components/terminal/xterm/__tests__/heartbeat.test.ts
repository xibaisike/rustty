import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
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
};

const options: XtermOptions = {
  wsUrl: "ws://127.0.0.1:1/ws",
  tokenUrl: "/token",
  flowControl: { limit: 1000, highWater: 800, lowWater: 200 },
  clientOptions,
  termOptions: {},
};

interface XtermInternals {
  applyPreferences(prefs: Partial<Preferences>): void;
  configureHeartbeat(intervalMs: number): void;
  markActivity(): void;
  sendData(data: string | Uint8Array): void;
  onSocketData(event: MessageEvent): void;
  disposeConnectionListeners(): void;
  heartbeatMs: number;
  terminal: unknown;
  socket: { readyState: number; send(data: unknown): void };
}

/**
 * Bare socket/terminal harness in the style of localEchoWiring.test.ts: the
 * socket records frames, `markActivity` stands in for the connect handshake
 * stamp so beats are measured from a known quiet instant.
 */
function makeXterm(): {
  xterm: Xterm;
  internals: XtermInternals;
  sent: Uint8Array[];
} {
  const xterm = new Xterm(options, () => {});
  const internals = xterm as unknown as XtermInternals;
  internals.terminal = {
    buffer: { active: { viewportY: 0, baseY: 0 } },
    scrollToBottom: () => {},
    write: (_data: unknown, cb?: () => void) => cb?.(),
  };
  const sent: Uint8Array[] = [];
  internals.socket = {
    readyState: WebSocket.OPEN,
    send: (data) => sent.push(data as Uint8Array),
  };
  internals.markActivity();
  return { xterm, internals, sent };
}

const PING = 0x36; // "6" = MSG_PING / Command.PING
const OUTPUT = 0x30; // "0" = Command.OUTPUT (raw PTY bytes)

function pings(sent: Uint8Array[]): Uint8Array[] {
  return sent.filter(
    (f) => f.length === 1 && f[0] === PING && f.constructor !== String,
  );
}

function outputFrame(): MessageEvent {
  const frame = new Uint8Array([OUTPUT, 0x61]); // '0' + "a"
  return { data: frame.buffer } as MessageEvent;
}

describe("terminal idle heartbeat", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  test("beats once per interval while both directions are silent", () => {
    const { internals, sent } = makeXterm();
    internals.applyPreferences({ pingInterval: 5 });

    internals.markActivity();
    sent.length = 0;

    vi.advanceTimersByTime(5000);
    expect(pings(sent)).toHaveLength(1);
    expect(pings(sent)[0]).toHaveLength(1);

    vi.advanceTimersByTime(5000);
    expect(pings(sent)).toHaveLength(2);
  });

  test("typed input suppresses the beat", () => {
    const { internals, sent } = makeXterm();
    internals.applyPreferences({ pingInterval: 5 });

    // Continuous typing every 3s: no tick ever sees a full silent interval.
    for (let i = 0; i < 5; i++) {
      vi.advanceTimersByTime(3000);
      internals.sendData("a");
    }
    expect(pings(sent)).toHaveLength(0);
  });

  test("server output alone counts as activity and suppresses beats", () => {
    const { internals, sent } = makeXterm();
    internals.applyPreferences({ pingInterval: 5 });

    for (let i = 0; i < 5; i++) {
      vi.advanceTimersByTime(3000);
      internals.onSocketData(outputFrame());
    }
    expect(pings(sent)).toHaveLength(0);
  });

  test("no heartbeat without the pref (old server) or with interval 0", () => {
    const { internals, sent } = makeXterm();

    // Field absent: legacy behavior, nothing is ever armed.
    internals.applyPreferences({});
    vi.advanceTimersByTime(30000);
    expect(pings(sent)).toHaveLength(0);

    // Nonzero then 0: a server that disables it stops existing beats.
    internals.applyPreferences({ pingInterval: 5 });
    vi.advanceTimersByTime(5000);
    expect(pings(sent)).toHaveLength(1);
    internals.applyPreferences({ pingInterval: 0 });
    sent.length = 0;
    vi.advanceTimersByTime(30000);
    expect(pings(sent)).toHaveLength(0);
  });

  test("disconnect disposes the timer; reconnect re-paces from fresh prefs", () => {
    const { internals, sent } = makeXterm();
    internals.applyPreferences({ pingInterval: 5 });

    // Socket close tears down the connection-scoped timer.
    internals.disposeConnectionListeners();
    internals.markActivity();
    sent.length = 0;
    vi.advanceTimersByTime(30000);
    expect(pings(sent)).toHaveLength(0);

    // Reconnect: SET_PREFERENCES arrives again with a different interval.
    internals.applyPreferences({ pingInterval: 10 });
    internals.markActivity();
    vi.advanceTimersByTime(6000);
    expect(pings(sent)).toHaveLength(0); // the old 5s cadence is gone
    vi.advanceTimersByTime(4000);
    expect(pings(sent)).toHaveLength(1); // re-paced to 10s
  });
});
