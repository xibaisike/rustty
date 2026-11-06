import type { ColorQuery } from "./types";

export interface RgbColor {
  r: number;
  g: number;
  b: number;
}

/**
 * Decode the JSON payload of a 'q' (color query) frame. Returns null for
 * payloads that are not valid UTF-8 JSON or whose shape is malformed, so a
 * bad frame never turns into a bogus reply on the PTY input channel.
 */
export function decodeColorQuery(data: Uint8Array): ColorQuery | null {
  let raw: unknown;
  try {
    raw = JSON.parse(new TextDecoder().decode(data));
  } catch {
    return null;
  }
  if (typeof raw !== "object" || raw === null) return null;
  const { kind, index } = raw as Record<string, unknown>;
  switch (kind) {
    case "foreground":
    case "background":
      return index === undefined ? { kind } : null;
    case "palette":
      if (typeof index !== "number" || !(index >= 0 && index <= 255)) {
        return null;
      }
      return { kind, index };
    default:
      return null;
  }
}

/** Parse a theme color of the form `#rrggbb`. */
export function parseHexColor(value: string): RgbColor | null {
  const match = /^#([\da-f]{6})$/i.exec(value);
  if (!match) return null;
  return {
    r: Number.parseInt(match[1].slice(0, 2), 16),
    g: Number.parseInt(match[1].slice(2, 4), 16),
    b: Number.parseInt(match[1].slice(4, 6), 16),
  };
}

/**
 * Compose the terminal's answer to a dynamic color query, written back to
 * the PTY as though a local terminal had answered:
 * `ESC ] 10 ; rgb:RRRR/GGGG/BBBB BEL` (foreground), `11` (background), or
 * `4 ; index` (palette). Channels carry four hex digits — the 8-bit value
 * scaled to 16 bits, the form XTerm reports colors in.
 */
export function encodeColorQueryResponse(
  query: ColorQuery,
  color: RgbColor,
): string {
  const channel = (value: number) =>
    ((value << 8) | value).toString(16).padStart(4, "0");
  const rgb = `rgb:${channel(color.r)}/${channel(color.g)}/${channel(color.b)}`;
  switch (query.kind) {
    case "foreground":
      return `\x1b]10;${rgb}\x07`;
    case "background":
      return `\x1b]11;${rgb}\x07`;
    case "palette":
      return `\x1b]4;${query.index};${rgb}\x07`;
  }
}
