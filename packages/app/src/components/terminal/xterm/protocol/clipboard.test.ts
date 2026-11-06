import { describe, expect, test } from "vitest";
import {
  base64ToText,
  decodeClipboardRequest,
  encodeClipboardQueryResponse,
  textToBase64,
} from "./clipboard";

function frame(payload: string): Uint8Array {
  return new TextEncoder().encode(payload);
}

describe("decodeClipboardRequest", () => {
  test("decodes a copy frame", () => {
    expect(
      decodeClipboardRequest(
        frame('{"selector":"c","data":"aGVsbG8="}'),
      ),
    ).toEqual({ selector: "c", data: "aGVsbG8=" });
  });

  test("decodes a query frame", () => {
    expect(
      decodeClipboardRequest(frame('{"selector":"p","data":null}')),
    ).toEqual({ selector: "p", data: null });
  });

  test("rejects malformed JSON", () => {
    expect(decodeClipboardRequest(frame("not json"))).toBeNull();
  });

  test("rejects non-object payloads", () => {
    expect(decodeClipboardRequest(frame('"c"'))).toBeNull();
  });

  test("rejects wrong field types", () => {
    expect(
      decodeClipboardRequest(frame('{"selector":42,"data":null}')),
    ).toBeNull();
    expect(
      decodeClipboardRequest(frame('{"selector":"c","data":3}')),
    ).toBeNull();
  });

  test("rejects selectors outside the vt100 set", () => {
    expect(
      decodeClipboardRequest(frame('{"selector":"z","data":null}')),
    ).toBeNull();
    // Escape bytes in a selector must never reach a query response.
    expect(
      decodeClipboardRequest(frame('{"selector":";7;evil","data":null}')),
    ).toBeNull();
  });

  test("accepts multi-register selectors", () => {
    expect(
      decodeClipboardRequest(frame('{"selector":"cp","data":"YQ=="}')),
    ).toEqual({ selector: "cp", data: "YQ==" });
  });
});

describe("base64 helpers", () => {
  test("round-trips utf-8 text", () => {
    const text = "héllo 世界 ✂";
    expect(base64ToText(textToBase64(text))).toBe(text);
  });

  test("base64ToText rejects invalid base64", () => {
    expect(base64ToText("***not-base64***")).toBeNull();
  });
});

describe("encodeClipboardQueryResponse", () => {
  test("emits an OSC 52 answer terminated by BEL", () => {
    const response = encodeClipboardQueryResponse("c", "hello");
    expect(new TextDecoder().decode(response)).toBe(
      "\x1b]52;c;aGVsbG8=\x07",
    );
  });

  test("utf-8 clipboard text is base64-safe", () => {
    const response = encodeClipboardQueryResponse("c", "世界");
    expect(new TextDecoder().decode(response)).toBe(
      `\x1b]52;c;${textToBase64("世界")}\x07`,
    );
  });
});
