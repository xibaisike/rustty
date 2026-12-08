import { describe, expect, it } from "vitest";
import {
  decodeScreenDiffBinary,
  decodeScreenSnapshotBinary,
  encodeColor,
} from "./encode";
import { createCell } from "../../cell";

const CM_P256 = 0x2000000;

/**
 * Regression coverage for `ESC[38;5;242m` (256-color foreground). The byte
 * arrays below are verbatim payloads produced by the Rust encoder (see
 * `sgr_256_colors_reach_binary_frame_bytes` in src/term_state.rs) for the
 * input `\x1b[38;5;242mX\x1b[48;5;196mY\x1b[0mZ` on a 2x10 screen.
 */

// SSN v3, generation 0, revision 1: row 0 = X(fg 242) Y(fg 242, bg 196) Z(default) + 7 blanks, row 1 = 10 blanks.
const SNAPSHOT_BYTES = new Uint8Array([
  83, 83, 78, 3, 0, 1, 0, 2, 10, 2, 0, 4, 1, 1, 88, 1, 0, 1, 242, 0, 0, 1, 1,
  89, 1, 0, 1, 242, 1, 196, 1, 1, 90, 1, 0, 0, 0, 0, 0, 7, 0, 1, 0, 0, 0, 0,
  0, 0, 1, 10, 0, 1, 0, 0, 0, 0, 0, 0, 3, 1, 16, 0, 0, 0,
]);

// SDI v3, generation 0, base revision 1, revision 2: single run at row 0, column 0 with the three colored cells.
const DIFF_BYTES = new Uint8Array([
  83, 68, 73, 3, 0, 1, 2, 0, 2, 10, 1, 0, 0, 0, 3, 1, 1, 88, 1, 0, 1, 242, 0,
  0, 1, 1, 89, 1, 0, 1, 242, 1, 196, 1, 1, 90, 1, 0, 0, 0, 0, 0, 0, 3, 1, 16,
  0, 0, 0,
]);

// SDI v3: single run at row 0, column 0 with X(bg Indexed 17), emitted for
// `\x1b[48;5;17mX\x1b[0m` on a 2x10 screen.
const DIFF_BG17_BYTES = new Uint8Array([
  83, 68, 73, 3, 0, 1, 2, 0, 2, 10, 1, 0, 0, 0, 1, 1, 1, 88, 1, 0, 0, 0, 1,
  17, 0, 1, 1, 16, 0, 0, 0,
]);

describe("server-generated frames with 256-color SGR (38;5;242)", () => {
  it("decodes snapshot fg/bg as Indexed 242/196", () => {
    const snap = decodeScreenSnapshotBinary(SNAPSHOT_BYTES);
    expect(snap.screen[0].cells[0].text).toBe("X");
    expect(snap.screen[0].cells[0].fg).toEqual({ kind: "Indexed", value: 242 });
    expect(snap.screen[0].cells[1].fg).toEqual({ kind: "Indexed", value: 242 });
    expect(snap.screen[0].cells[1].bg).toEqual({ kind: "Indexed", value: 196 });
    expect(snap.screen[0].cells[2].fg).toEqual({ kind: "Named", value: 0 });
  });

  it("decodes diff runs with the same colors", () => {
    const diff = decodeScreenDiffBinary(DIFF_BYTES);
    const run = diff.cell_runs.find((r) => r.row === 0);
    expect(run).toBeDefined();
    expect(run!.cells[0].fg).toEqual({ kind: "Indexed", value: 242 });
    expect(run!.cells[1].bg).toEqual({ kind: "Indexed", value: 196 });
  });

  it("decodes 48;5;17 diff runs as bg Indexed 17", () => {
    const diff = decodeScreenDiffBinary(DIFF_BG17_BYTES);
    const run = diff.cell_runs.find((r) => r.row === 0);
    expect(run).toBeDefined();
    expect(run!.cells[0].text).toBe("X");
    expect(run!.cells[0].fg).toEqual({ kind: "Named", value: 0 });
    expect(run!.cells[0].bg).toEqual({ kind: "Indexed", value: 17 });

    // Background palette color maps to bg P256 bits.
    const cell = createCell({
      ...run!.cells[0],
    });
    expect(cell.bg & 0x3000000).toBe(CM_P256);
    expect(cell.bg & 0xff).toBe(17);
  });

  it("encodeColor / createCell produce xterm P256 attributes", () => {
    expect(encodeColor({ kind: "Indexed", value: 242 })).toBe(CM_P256 | 242);
    const cell = createCell({
      text: "X",
      width: 1,
      wide_continuation: false,
      fg: { kind: "Indexed", value: 242 },
      bg: { kind: "Named", value: 0 },
      bold: false,
      dim: false,
      italic: false,
      underline: false,
      inverse: false,
      stale: false,
    });
    // P256 mode bits set, palette index intact (xterm.js 5.5 Attributes ABI).
    expect(cell.fg & 0x3000000).toBe(CM_P256);
    expect(cell.fg & 0xff).toBe(242);
  });
});
