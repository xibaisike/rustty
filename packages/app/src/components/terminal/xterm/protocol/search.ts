import type {
  SearchError,
  SearchErrorKind,
  SearchMatch,
  SearchRequest,
  SearchResults,
} from "./types";

/**
 * Encode a find-in-history request as a `7` frame: prefix byte plus JSON.
 * Kept symmetric with the history request ('4') it parallels.
 */
export function encodeSearchRequest(
  request: SearchRequest,
  prefix: string,
): Uint8Array {
  const json = new TextEncoder().encode(JSON.stringify(request));
  const frame = new Uint8Array(1 + json.byteLength);
  frame[0] = prefix.charCodeAt(0);
  frame.set(json, 1);
  return frame;
}

function isSearchMatch(value: unknown): value is SearchMatch {
  return (
    Array.isArray(value) &&
    value.length === 3 &&
    typeof value[0] === "number" &&
    typeof value[1] === "number" &&
    typeof value[2] === "number"
  );
}

/**
 * Decode the JSON payload of an 'r' (search results) frame. Returns null
 * for payloads that are not valid UTF-8 JSON or whose shape is malformed, so
 * a bad frame leaves find-bar state untouched rather than inventing matches.
 */
export function decodeSearchResults(data: Uint8Array): SearchResults | null {
  let raw: unknown;
  try {
    raw = JSON.parse(new TextDecoder().decode(data));
  } catch {
    return null;
  }
  if (typeof raw !== "object" || raw === null) return null;
  const { id, generation, total, truncated, matches } = raw as Record<
    string,
    unknown
  >;
  if (
    typeof id !== "number" ||
    typeof generation !== "number" ||
    typeof total !== "number" ||
    typeof truncated !== "boolean" ||
    !Array.isArray(matches) ||
    !matches.every(isSearchMatch)
  ) {
    return null;
  }
  return { id, generation, total, truncated, matches };
}

function isSearchErrorKind(value: unknown): value is SearchErrorKind {
  return value === "stale-generation" || value === "invalid-regex";
}

/**
 * Decode the JSON payload of an 'e' (search error) frame; null for frames
 * whose kind is not one of the documented values.
 */
export function decodeSearchError(data: Uint8Array): SearchError | null {
  let raw: unknown;
  try {
    raw = JSON.parse(new TextDecoder().decode(data));
  } catch {
    return null;
  }
  if (typeof raw !== "object" || raw === null) return null;
  const { id, generation, kind, message } = raw as Record<string, unknown>;
  if (
    typeof id !== "number" ||
    typeof generation !== "number" ||
    !isSearchErrorKind(kind) ||
    typeof message !== "string"
  ) {
    return null;
  }
  return { id, generation, kind, message };
}
