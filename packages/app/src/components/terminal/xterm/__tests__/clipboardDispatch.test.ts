import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { Xterm } from "../index";
import type { ClientOptions, XtermOptions } from "../index";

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
  onSocketData(ev: { data: ArrayBuffer }): void;
  socket: { readyState: number; send(data: unknown): void };
}

function makeFrame(prefix: string, payload: string): ArrayBuffer {
  const bytes = new TextEncoder().encode(payload);
  const frame = new Uint8Array(1 + bytes.length);
  frame[0] = prefix.charCodeAt(0);
  frame.set(bytes, 1);
  return frame.buffer;
}

function makeXterm(): {
  xterm: Xterm;
  internals: XtermInternals;
  sent: Uint8Array[];
} {
  const xterm = new Xterm(options, () => {});
  const internals = xterm as unknown as XtermInternals;
  const sent: Uint8Array[] = [];
  internals.socket = {
    readyState: WebSocket.OPEN,
    send: (data) => {
      sent.push(data as Uint8Array);
    },
  };
  return { xterm, internals, sent };
}

const writeText = vi.hoisted(() => ({ fn: vi.fn() }));
const readText = vi.hoisted(() => ({ fn: vi.fn() }));

beforeEach(() => {
  writeText.fn = vi.fn().mockResolvedValue(undefined);
  readText.fn = vi.fn().mockResolvedValue("");
  vi.stubGlobal("navigator", {
    clipboard: {
      writeText: (...args: unknown[]) => writeText.fn(...args),
      readText: (...args: unknown[]) => readText.fn(...args),
    },
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("CLIPBOARD frame dispatch", () => {
  test("'c' copy frames write the decoded text to the clipboard", () => {
    const { internals } = makeXterm();

    internals.onSocketData({
      data: makeFrame("c", '{"selector":"c","data":"aGVsbG8="}'),
    });

    expect(writeText.fn).toHaveBeenCalledWith("hello");
  });

  test("utf-8 payloads are decoded before writing", () => {
    const { internals } = makeXterm();
    const bytes = new TextEncoder().encode("héllo 世界");
    const b64 = btoa(String.fromCharCode(...bytes));

    internals.onSocketData({
      data: makeFrame("c", `{"selector":"c","data":"${b64}"}`),
    });

    expect(writeText.fn).toHaveBeenCalledWith("héllo 世界");
  });

  test("'c' query frames answer with the clipboard contents as PTY input", async () => {
    readText.fn = vi.fn().mockResolvedValue("hello");
    const { internals, sent } = makeXterm();

    internals.onSocketData({
      data: makeFrame("c", '{"selector":"c","data":null}'),
    });

    await vi.waitFor(() => expect(sent).toHaveLength(1));
    expect(new TextDecoder().decode(sent[0])).toBe(
      "0\x1b]52;c;aGVsbG8=\x07",
    );
  });

  test("failed reads answer with an empty payload instead of hanging", async () => {
    readText.fn = vi.fn().mockRejectedValue(new Error("denied"));
    const { internals, sent } = makeXterm();

    internals.onSocketData({
      data: makeFrame("c", '{"selector":"c","data":null}'),
    });

    await vi.waitFor(() => expect(sent).toHaveLength(1));
    expect(new TextDecoder().decode(sent[0])).toBe("0\x1b]52;c;\x07");
  });

  test("malformed 'c' frames never touch the clipboard", () => {
    const { internals } = makeXterm();

    internals.onSocketData({ data: makeFrame("c", "not json") });
    internals.onSocketData({
      data: makeFrame("c", '{"selector":";7;evil","data":null}'),
    });

    expect(writeText.fn).not.toHaveBeenCalled();
    expect(readText.fn).not.toHaveBeenCalled();
  });
});
