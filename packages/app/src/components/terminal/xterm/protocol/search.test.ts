import { describe, expect, test } from "vitest";
import {
  decodeSearchError,
  decodeSearchResults,
  encodeSearchRequest,
} from "./search";
import type { SearchRequest } from "./types";

const encode = (text: string) => new TextEncoder().encode(text);

describe("encodeSearchRequest", () => {
  test("prefixes JSON with the given frame byte", () => {
    const request: SearchRequest = {
      id: 3,
      generation: 9,
      query: "needle",
      case_sensitive: true,
      whole_word: false,
      regex: true,
    };
    const frame = encodeSearchRequest(request, "7");
    expect(frame[0]).toBe(0x37); // '7'
    expect(JSON.parse(new TextDecoder().decode(frame.subarray(1)))).toEqual(
      request,
    );
  });
});

describe("decodeSearchResults", () => {
  const fixture = {
    id: 7,
    generation: 3,
    total: 10001,
    truncated: true,
    matches: [
      [12, 0, 5],
      [1234567, 12, 5],
    ],
  };

  test("round-trips a results fixture frame", () => {
    const decoded = decodeSearchResults(encode(JSON.stringify(fixture)));
    expect(decoded).toEqual(fixture);
    expect(decoded?.matches[1]).toEqual([1234567, 12, 5]);
  });

  test("accepts an empty match list", () => {
    const decoded = decodeSearchResults(
      encode(
        JSON.stringify({
          id: 0,
          generation: 0,
          total: 0,
          truncated: false,
          matches: [],
        }),
      ),
    );
    expect(decoded?.total).toBe(0);
    expect(decoded?.matches).toEqual([]);
  });

  test("rejects malformed JSON and wrong shapes", () => {
    expect(decodeSearchResults(encode("not json"))).toBeNull();
    // match row with wrong arity
    expect(
      decodeSearchResults(
        encode(JSON.stringify({ ...fixture, matches: [[1, 2]] })),
      ),
    ).toBeNull();
    // non-array matches
    expect(
      decodeSearchResults(encode(JSON.stringify({ ...fixture, matches: {} }))),
    ).toBeNull();
    // missing fields
    expect(decodeSearchResults(encode(JSON.stringify({ id: 1 })))).toBeNull();
  });
});

describe("decodeSearchError", () => {
  test("decodes typed errors", () => {
    for (const kind of ["stale-generation", "invalid-regex"] as const) {
      const payload = { id: 4, generation: 11, kind, message: "boom" };
      expect(decodeSearchError(encode(JSON.stringify(payload)))).toEqual(
        payload,
      );
    }
  });

  test("rejects unknown kinds and bad shapes", () => {
    expect(
      decodeSearchError(
        encode(
          JSON.stringify({
            id: 4,
            generation: 11,
            kind: "nope",
            message: "boom",
          }),
        ),
      ),
    ).toBeNull();
    expect(decodeSearchError(encode("oops"))).toBeNull();
    expect(decodeSearchError(encode(JSON.stringify({ kind: "invalid-regex" }))))
      .toBeNull();
  });
});
