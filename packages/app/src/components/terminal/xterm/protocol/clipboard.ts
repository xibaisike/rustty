import type { ClipboardRequest } from "./types";

/**
 * Decode the JSON payload of a 'c' (clipboard) frame. Returns null for
 * payloads that are not valid UTF-8 JSON or whose fields are malformed, so a
 * bad frame never touches the system clipboard. Selectors are restricted to
 * the set vt100 accepts (`cpqs01234567`) so a garbage selector cannot be used
 * to smuggle escape bytes into a query response.
 */
export function decodeClipboardRequest(
  data: Uint8Array,
): ClipboardRequest | null {
  let raw: unknown;
  try {
    raw = JSON.parse(new TextDecoder().decode(data));
  } catch {
    return null;
  }
  if (typeof raw !== "object" || raw === null) return null;
  const { selector, data: payload } = raw as Record<string, unknown>;
  if (typeof selector !== "string" || !/^[cpqs0-7]*$/.test(selector)) {
    return null;
  }
  if (payload !== null && typeof payload !== "string") return null;
  return { selector, data: payload };
}

/**
 * Decode a base64 OSC 52 payload into text; null when the payload is not
 * valid base64. atob yields a binary string, so UTF-8 decode through bytes.
 */
export function base64ToText(data: string): string | null {
  let binary: string;
  try {
    binary = atob(data);
  } catch {
    return null;
  }
  const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

/** UTF-8-safe base64 encoding (btoa operates on binary strings). */
export function textToBase64(text: string): string {
  let binary = "";
  for (const byte of new TextEncoder().encode(text)) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary);
}

/**
 * Compose the terminal's answer to an OSC 52 clipboard query, written back to
 * the PTY as though a local terminal had answered:
 * `ESC ] 52 ; <selector> ; <base64> BEL`.
 */
export function encodeClipboardQueryResponse(
  selector: string,
  text: string,
): Uint8Array {
  return new TextEncoder().encode(
    `\x1b]52;${selector};${textToBase64(text)}\x07`,
  );
}
