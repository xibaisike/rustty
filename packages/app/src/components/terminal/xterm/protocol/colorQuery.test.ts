import type { ITheme } from "@xterm/xterm";
import { describe, expect, test, vi } from "vitest";
import type { ClientOptions, XtermOptions } from "../index";
import { Xterm } from "../index";
import {
  decodeColorQuery,
  encodeColorQueryResponse,
  parseHexColor,
} from "./colorQuery";

function frame(payload: string): Uint8Array {
  return new TextEncoder().encode(payload);
}

describe("decodeColorQuery", () => {
  test("decodes foreground and background queries", () => {
    expect(decodeColorQuery(frame('{"kind":"foreground"}'))).toEqual({
      kind: "foreground",
    });
    expect(decodeColorQuery(frame('{"kind":"background"}'))).toEqual({
      kind: "background",
    });
  });

  test("decodes a palette query", () => {
    expect(decodeColorQuery(frame('{"kind":"palette","index":4}'))).toEqual({
      kind: "palette",
      index: 4,
    });
  });

  test("rejects malformed JSON and wrong shapes", () => {
    expect(decodeColorQuery(frame("not json"))).toBeNull();
    expect(decodeColorQuery(frame('"q"'))).toBeNull();
    expect(decodeColorQuery(frame('{"kind":"cursor"}'))).toBeNull();
    expect(
      decodeColorQuery(frame('{"kind":"foreground","index":0}')),
    ).toBeNull();
    expect(decodeColorQuery(frame('{"kind":"palette"}'))).toBeNull();
    expect(decodeColorQuery(frame('{"kind":"palette","index":-1}'))).toBeNull();
    expect(
      decodeColorQuery(frame('{"kind":"palette","index":256}')),
    ).toBeNull();
    expect(
      decodeColorQuery(frame('{"kind":"palette","index":"4"}')),
    ).toBeNull();
  });
});

describe("parseHexColor", () => {
  test("parses #rrggbb", () => {
    expect(parseHexColor("#2b2b2b")).toEqual({ r: 43, g: 43, b: 43 });
    expect(parseHexColor("#D81E00")).toEqual({ r: 216, g: 30, b: 0 });
  });

  test("rejects other shapes", () => {
    expect(parseHexColor("2b2b2b")).toBeNull();
    expect(parseHexColor("#2b2")).toBeNull();
    expect(parseHexColor("rgb(1,2,3)")).toBeNull();
  });
});

describe("encodeColorQueryResponse", () => {
  test("emits XTerm-style rgb answers terminated by BEL", () => {
    expect(
      encodeColorQueryResponse(
        { kind: "foreground" },
        { r: 0xd2, g: 0xd2, b: 0xd2 },
      ),
    ).toBe("\x1b]10;rgb:d2d2/d2d2/d2d2\x07");
    expect(
      encodeColorQueryResponse(
        { kind: "background" },
        { r: 0x2b, g: 0x2b, b: 0x2b },
      ),
    ).toBe("\x1b]11;rgb:2b2b/2b2b/2b2b\x07");
    expect(
      encodeColorQueryResponse(
        { kind: "palette", index: 4 },
        { r: 0x42, g: 0x7a, b: 0xb3 },
      ),
    ).toBe("\x1b]4;4;rgb:4242/7a7a/b3b3\x07");
  });

  test("zero-pads channels", () => {
    expect(
      encodeColorQueryResponse({ kind: "background" }, { r: 0, g: 0, b: 0 }),
    ).toBe("\x1b]11;rgb:0000/0000/0000\x07");
  });
});

describe("OSC color queries answer from the applied palette", () => {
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
    onSocketData(event: { data: ArrayBuffer }): void;
    terminal: { options: Record<string, unknown> };
    socket: { readyState: number; send(data: unknown): void };
  }

  function makeConnected(): {
    xterm: Xterm;
    internals: XtermInternals;
    sent: string[];
  } {
    const xterm = new Xterm(options, () => {});
    const internals = xterm as unknown as XtermInternals;
    internals.terminal = { options: {} };
    const sent: string[] = [];
    internals.socket = {
      readyState: WebSocket.OPEN,
      send: vi.fn((frame: Uint8Array) => {
        sent.push(new TextDecoder().decode(frame.subarray(1)));
      }),
    };
    return { xterm, internals, sent };
  }

  function colorQueryFrame(payload: string): ArrayBuffer {
    const bytes = new TextEncoder().encode(payload);
    const frame = new Uint8Array(1 + bytes.length);
    frame[0] = "q".charCodeAt(0);
    frame.set(bytes, 1);
    return frame.buffer;
  }

  test("answers foreground, palette, and post-change queries from setTheme", () => {
    const { xterm, internals, sent } = makeConnected();
    // Catalog-style palettes (dark backgrounds pre-dimmed, as the generator
    // bakes them); only the keys the queries read matter.
    const mocha: ITheme = {
      background: "#181825",
      foreground: "#cdd6f4",
      blue: "#89b4fa",
    };
    const latte: ITheme = {
      background: "#eff1f5",
      foreground: "#4c4f69",
      blue: "#1e66f5",
    };

    xterm.setTheme(mocha);
    internals.onSocketData({
      data: colorQueryFrame('{"kind":"foreground"}'),
    });
    expect(sent.at(-1)).toBe("\x1b]10;rgb:cdcd/d6d6/f4f4\x07");

    internals.onSocketData({
      data: colorQueryFrame('{"kind":"palette","index":4}'),
    });
    expect(sent.at(-1)).toBe("\x1b]4;4;rgb:8989/b4b4/fafa\x07");

    // A live theme swap changes the answers for subsequent queries.
    xterm.setTheme(latte);
    internals.onSocketData({
      data: colorQueryFrame('{"kind":"foreground"}'),
    });
    expect(sent.at(-1)).toBe("\x1b]10;rgb:4c4c/4f4f/6969\x07");
  });
});
