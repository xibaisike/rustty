import { describe, expect, test, vi } from "vitest";
import {
  decodeHistoryPage,
  decodeScreenDiff,
  decodeScreenSnapshot,
  isHistoryPage,
} from "./history";
import {
  HISTORY_PAGE_MAGIC,
  HISTORY_PAGE_VERSION,
  SCREEN_DIFF_MAGIC,
  SCREEN_DIFF_VERSION,
  SCREEN_SNAPSHOT_MAGIC,
  SCREEN_SNAPSHOT_VERSION,
} from "./cons";
import type {
  HistoryCell,
  ScreenDiff,
  ScreenSnapshot,
  TerminalColor,
  TerminalModes,
} from "./types";

function concat(...parts: Array<Uint8Array | number[]>): Uint8Array {
  const chunks: number[] = [];
  for (const part of parts) {
    if (part instanceof Uint8Array) {
      for (let i = 0; i < part.length; i++) chunks.push(part[i]);
    } else {
      chunks.push(...part);
    }
  }
  return new Uint8Array(chunks);
}

function encodeVarUint(value: number): number[] {
  if (value < 0) throw new Error("varint must be non-negative");
  const bytes: number[] = [];
  let remaining = value >>> 0;
  while (remaining >= 0x80) {
    bytes.push((remaining & 0x7f) | 0x80);
    remaining >>>= 7;
  }
  bytes.push(remaining & 0x7f);
  return bytes;
}

function encodeColor(color: TerminalColor): number[] {
  if (color.kind === "Named") return [0, color.value & 0xff];
  if (color.kind === "Indexed") return [1, color.value & 0xff];
  return [2, color.value[0] & 0xff, color.value[1] & 0xff, color.value[2] & 0xff];
}

function encodeCell(cell: HistoryCell): number[] {
  const textBytes = new TextEncoder().encode(cell.text);
  let flags = 0;
  if (cell.wide_continuation) flags |= 0x01;
  if (cell.bold) flags |= 0x02;
  if (cell.dim) flags |= 0x04;
  if (cell.italic) flags |= 0x08;
  if (cell.underline) flags |= 0x10;
  if (cell.inverse) flags |= 0x20;
  if (cell.stale) flags |= 0x40;
  return [
    ...encodeVarUint(textBytes.length),
    ...Array.from(textBytes),
    cell.width & 0xff,
    flags,
    ...encodeColor(cell.fg),
    ...encodeColor(cell.bg),
  ];
}

function encodeCellRun(repeat: number, cell: HistoryCell): number[] {
  return [...encodeVarUint(repeat), ...encodeCell(cell)];
}

function encodeCellRuns(runs: Array<{ repeat: number; cell: HistoryCell }>): number[] {
  return [
    ...encodeVarUint(runs.length),
    ...runs.flatMap((r) => encodeCellRun(r.repeat, r.cell)),
  ];
}

function encodeMetadata(opts: {
  generation: number;
  base_revision: number | null;
  revision: number;
  active_screen: "normal" | "alternate";
  screen_rows: number;
  columns: number;
  payloadSize: number;
}): number[] {
  return [
    ...encodeVarUint(opts.generation),
    ...(opts.base_revision === null ? [] : encodeVarUint(opts.base_revision)),
    ...encodeVarUint(opts.revision),
    opts.active_screen === "normal" ? 0 : 1,
    ...encodeVarUint(opts.screen_rows),
    ...encodeVarUint(opts.columns),
    ...encodeVarUint(opts.payloadSize),
  ];
}

function encodeBackendTerm(
  cursor: { row: number; column: number; visible: boolean },
  modes: TerminalModes,
  title: string | null,
): number[] {
  let modeFlags = 0;
  if (modes.application_cursor) modeFlags |= 0x01;
  if (modes.application_keypad) modeFlags |= 0x02;
  if (modes.insert_mode) modeFlags |= 0x04;
  if (modes.origin_mode) modeFlags |= 0x08;
  if (modes.warparound) modeFlags |= 0x10;
  if (modes.bracketed_paste) modeFlags |= 0x20;
  const titleBytes = title === null ? [0] : [
    1,
    ...encodeVarUint(new TextEncoder().encode(title).length),
    ...Array.from(new TextEncoder().encode(title)),
  ];
  return [
    ...encodeVarUint(cursor.row),
    ...encodeVarUint(cursor.column),
    cursor.visible ? 1 : 0,
    modeFlags,
    ...encodeVarUint(modes.mouse_tracking),
    ...encodeVarUint(modes.mouse_encoding),
    ...titleBytes,
  ];
}

function makeCell(overrides: Partial<HistoryCell> = {}): HistoryCell {
  return {
    text: "",
    width: 1,
    wide_continuation: false,
    fg: { kind: "Named", value: 0 },
    bg: { kind: "Named", value: 0 },
    bold: false,
    dim: false,
    italic: false,
    underline: false,
    inverse: false,
    stale: false,
    ...overrides,
  };
}

function makeModes(overrides: Partial<TerminalModes> = {}): TerminalModes {
  return {
    application_cursor: false,
    application_keypad: false,
    insert_mode: false,
    origin_mode: false,
    warparound: true,
    bracketed_paste: false,
    mouse_tracking: 0,
    mouse_encoding: 0,
    ...overrides,
  };
}

const baseCursor = { row: 0, column: 0, visible: true };

describe("decodeScreenDiff (JSON)", () => {
  test("decodes a diff with styled, combined, and erased cells", () => {
    const styled = makeCell({
      text: "héllo",
      width: 5,
      fg: { kind: "Indexed", value: 5 },
      bg: { kind: "Rgb", value: [255, 128, 0] },
      bold: true,
      italic: true,
      underline: true,
    });
    const combined = makeCell({
      text: "é",
      width: 1,
      wide_continuation: false,
      fg: { kind: "Named", value: 0 },
      bg: { kind: "Named", value: 0 },
    });
    const wideContinuation = makeCell({ width: 0, wide_continuation: true });
    const erased = makeCell({ width: 1 });

    const payload: ScreenDiff = {
      generation: 7,
      base_revision: 11,
      revision: 12,
      active_screen: "normal",
      screen_rows: 24,
      columns: 80,
      cell_runs: [
        {
          row: 0,
          column: 0,
          wrapped: false,
          cells: [styled, combined, wideContinuation, erased],
        },
      ],
      cursor: { row: 1, column: 2, visible: false },
      modes: makeModes({
        application_cursor: true,
        insert_mode: true,
        warparound: false,
        mouse_tracking: 1002,
      }),
      title: "diff title",
    };

    const data = new TextEncoder().encode(JSON.stringify(payload));
    const decoded = decodeScreenDiff(data);

    expect(decoded).not.toBeNull();
    expect(decoded!.generation).toBe(7);
    expect(decoded!.base_revision).toBe(11);
    expect(decoded!.revision).toBe(12);
    expect(decoded!.active_screen).toBe("normal");
    expect(decoded!.screen_rows).toBe(24);
    expect(decoded!.columns).toBe(80);

    const cells = decoded!.cell_runs[0].cells;
    expect(cells).toHaveLength(4);
    expect(cells[0]).toMatchObject({
      text: "héllo",
      width: 5,
      fg: { kind: "Indexed", value: 5 },
      bg: { kind: "Rgb", value: [255, 128, 0] },
      bold: true,
      italic: true,
      underline: true,
    });
    expect(cells[1]).toMatchObject({ text: "é", wide_continuation: false });
    expect(cells[2]).toMatchObject({ width: 0, wide_continuation: true });
    expect(cells[3]).toMatchObject({ text: "", width: 1 });

    expect(decoded!.cursor).toEqual({ row: 1, column: 2, visible: false });
    expect(decoded!.modes).toMatchObject({
      application_cursor: true,
      insert_mode: true,
      warparound: false,
      mouse_tracking: 1002,
    });
    expect(decoded!.title).toBe("diff title");

    expect(decoded!.cell_runs[0].row).toBe(0);
    expect(decoded!.cell_runs[0].column).toBe(0);
    expect(decoded!.cell_runs[0].wrapped).toBe(false);
  });

  test("returns null for malformed JSON", () => {
    expect(decodeScreenDiff(new TextEncoder().encode("{not json"))).toBeNull();
  });

  test("returns null when a required field is wrong type", () => {
    const bad = {
      generation: "1",
      base_revision: 0,
      revision: 1,
      active_screen: "normal",
      screen_rows: 24,
      columns: 80,
      cell_runs: [],
      cursor: baseCursor,
      modes: makeModes(),
      title: null,
    };
    expect(decodeScreenDiff(new TextEncoder().encode(JSON.stringify(bad)))).toBeNull();
  });

  test("returns null when a cell run has the wrong shape", () => {
    const bad = {
      generation: 1,
      base_revision: 0,
      revision: 1,
      active_screen: "normal",
      screen_rows: 24,
      columns: 80,
      cell_runs: [{ row: 0, column: 0, wrapped: "no", cells: [] }],
      cursor: baseCursor,
      modes: makeModes(),
      title: null,
    };
    expect(decodeScreenDiff(new TextEncoder().encode(JSON.stringify(bad)))).toBeNull();
  });

  test("returns null when modes is missing required booleans", () => {
    const badModes = { mouse_tracking: 0 } as unknown;
    const bad = {
      generation: 1,
      base_revision: 0,
      revision: 1,
      active_screen: "normal",
      screen_rows: 24,
      columns: 80,
      cell_runs: [],
      cursor: baseCursor,
      modes: badModes,
      title: null,
    };
    expect(decodeScreenDiff(new TextEncoder().encode(JSON.stringify(bad)))).toBeNull();
  });
});

describe("decodeScreenSnapshot (JSON)", () => {
  test("decodes a complete snapshot", () => {
    const payload: ScreenSnapshot = {
      generation: 3,
      revision: 100,
      active_screen: "alternate",
      screen_rows: 24,
      columns: 80,
      screen: [
        {
          wrapped: false,
          cells: [
            makeCell({ text: "$ ", width: 2, bold: true, fg: { kind: "Named", value: 2 } }),
            makeCell({ text: "ls", width: 2 }),
          ],
        },
        {
          wrapped: true,
          cells: [
            makeCell({ text: "very long wrapped line", width: 21 }),
          ],
        },
      ],
      cursor: { row: 2, column: 5, visible: true },
      modes: makeModes({
        application_cursor: true,
        application_keypad: true,
        origin_mode: true,
        bracketed_paste: true,
      }),
      title: null,
    };

    const data = new TextEncoder().encode(JSON.stringify(payload));
    const decoded = decodeScreenSnapshot(data);

    expect(decoded).not.toBeNull();
    expect(decoded!.generation).toBe(3);
    expect(decoded!.revision).toBe(100);
    expect(decoded!.active_screen).toBe("alternate");
    expect(decoded!.screen_rows).toBe(24);
    expect(decoded!.columns).toBe(80);
    expect(decoded!.screen).toHaveLength(2);
    expect(decoded!.screen[0].wrapped).toBe(false);
    expect(decoded!.screen[0].cells).toHaveLength(2);
    expect(decoded!.screen[0].cells[0]).toMatchObject({
      text: "$ ",
      width: 2,
      bold: true,
      fg: { kind: "Named", value: 2 },
    });
    expect(decoded!.screen[1].wrapped).toBe(true);
    expect(decoded!.screen[1].cells[0].text).toBe("very long wrapped line");
    expect(decoded!.cursor).toEqual({ row: 2, column: 5, visible: true });
    expect(decoded!.modes).toMatchObject({
      application_cursor: true,
      application_keypad: true,
      origin_mode: true,
      bracketed_paste: true,
    });
    expect(decoded!.title).toBeNull();
  });

  test("returns null for malformed JSON", () => {
    expect(decodeScreenSnapshot(new TextEncoder().encode("nope"))).toBeNull();
  });

  test("returns null when active_screen is invalid", () => {
    const bad = {
      generation: 1,
      revision: 1,
      active_screen: "split",
      screen_rows: 24,
      columns: 80,
      screen: [],
      cursor: baseCursor,
      modes: makeModes(),
      title: null,
    };
    expect(decodeScreenSnapshot(new TextEncoder().encode(JSON.stringify(bad)))).toBeNull();
  });

  test("returns null when a screen row has the wrong shape", () => {
    const bad = {
      generation: 1,
      revision: 1,
      active_screen: "normal",
      screen_rows: 24,
      columns: 80,
      screen: [{ wrapped: false, cells: "not-an-array" }],
      cursor: baseCursor,
      modes: makeModes(),
      title: null,
    };
    expect(decodeScreenSnapshot(new TextEncoder().encode(JSON.stringify(bad)))).toBeNull();
  });
});

describe("decodeScreenDiff (binary)", () => {
  test("decodes a binary diff", () => {
    const cell = makeCell({ text: "X", width: 1, bold: true });
    const payload = concat(
      [...SCREEN_DIFF_MAGIC, SCREEN_DIFF_VERSION],
      encodeMetadata({
        generation: 2,
        base_revision: 9,
        revision: 10,
        active_screen: "normal",
        screen_rows: 24,
        columns: 80,
        payloadSize: 1,
      }),
      encodeVarUint(0), // row
      encodeVarUint(0), // column
      [0], // wrapped = false
      encodeCellRuns([{ repeat: 1, cell }]),
      encodeBackendTerm(
        { row: 0, column: 1, visible: true },
        makeModes({
          application_cursor: true,
          warparound: false,
          mouse_tracking: 1002,
          mouse_encoding: 1006,
        }),
        null,
      ),
    );

    const decoded = decodeScreenDiff(payload);
    expect(decoded).not.toBeNull();
    expect(decoded!.generation).toBe(2);
    expect(decoded!.base_revision).toBe(9);
    expect(decoded!.revision).toBe(10);
    expect(decoded!.active_screen).toBe("normal");
    expect(decoded!.screen_rows).toBe(24);
    expect(decoded!.columns).toBe(80);
    expect(decoded!.cell_runs).toHaveLength(1);
    expect(decoded!.cell_runs[0]).toMatchObject({
      row: 0,
      column: 0,
      wrapped: false,
    });
    expect(decoded!.cell_runs[0].cells).toHaveLength(1);
    expect(decoded!.cell_runs[0].cells[0]).toMatchObject({
      text: "X",
      width: 1,
      bold: true,
    });
    expect(decoded!.cursor).toEqual({ row: 0, column: 1, visible: true });
    expect(decoded!.modes).toMatchObject({
      application_cursor: true,
      warparound: false,
      mouse_tracking: 1002,
      mouse_encoding: 1006,
    });
    expect(decoded!.title).toBeNull();
  });

  test("decodes a binary diff with an alternate active screen and non-null title", () => {
    const cell = makeCell({ text: "a", width: 1 });
    const payload = concat(
      [...SCREEN_DIFF_MAGIC, SCREEN_DIFF_VERSION],
      encodeMetadata({
        generation: 1,
        base_revision: 0,
        revision: 1,
        active_screen: "alternate",
        screen_rows: 24,
        columns: 80,
        payloadSize: 1,
      }),
      encodeVarUint(5),
      encodeVarUint(2),
      [1], // wrapped = true
      encodeCellRuns([{ repeat: 1, cell }]),
      encodeBackendTerm(
        { row: 5, column: 3, visible: true },
        makeModes(),
        "binary title",
      ),
    );

    const decoded = decodeScreenDiff(payload);
    expect(decoded).not.toBeNull();
    expect(decoded!.active_screen).toBe("alternate");
    expect(decoded!.cell_runs[0]).toMatchObject({ row: 5, column: 2, wrapped: true });
    expect(decoded!.title).toBe("binary title");
  });

  test("returns null and logs when the binary payload is corrupt", () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const payload = concat(
        [...SCREEN_DIFF_MAGIC, SCREEN_DIFF_VERSION],
        encodeVarUint(1), // generation
        // missing the rest of the metadata — payload too short for the rest
      );
      expect(decodeScreenDiff(payload)).toBeNull();
      expect(warnSpy).toHaveBeenCalled();
    } finally {
      warnSpy.mockRestore();
    }
  });

  test("preserves the stale flag on diff cells", () => {
    const cell = makeCell({ text: "t", stale: true });
    const payload = concat(
      [...SCREEN_DIFF_MAGIC, SCREEN_DIFF_VERSION],
      encodeMetadata({
        generation: 2,
        base_revision: 9,
        revision: 10,
        active_screen: "normal",
        screen_rows: 24,
        columns: 80,
        payloadSize: 1,
      }),
      encodeVarUint(0),
      encodeVarUint(60),
      [0],
      encodeCellRuns([{ repeat: 1, cell }]),
      encodeBackendTerm({ row: 0, column: 0, visible: true }, makeModes(), null),
    );

    const decoded = decodeScreenDiff(payload);
    expect(decoded).not.toBeNull();
    expect(decoded!.cell_runs[0].column).toBe(60);
    expect(decoded!.cell_runs[0].cells[0].stale).toBe(true);
  });

  test("rejects an outdated binary diff version", () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const payload = concat(
        [...SCREEN_DIFF_MAGIC, SCREEN_DIFF_VERSION - 1],
        encodeVarUint(1),
      );
      expect(decodeScreenDiff(payload)).toBeNull();
    } finally {
      warnSpy.mockRestore();
    }
  });

  test("returns null when the magic is unknown", () => {
    const payload = new Uint8Array([0xff, 0xff, 0xff, 1, 0]);
    expect(decodeScreenDiff(payload)).toBeNull();
  });
});

describe("decodeScreenSnapshot (binary)", () => {
  test("decodes a binary snapshot", () => {
    const cell = makeCell({
      text: "Y",
      width: 1,
      fg: { kind: "Indexed", value: 9 },
      bg: { kind: "Named", value: 0 },
    });
    const payload = concat(
      [...SCREEN_SNAPSHOT_MAGIC, SCREEN_SNAPSHOT_VERSION],
      encodeMetadata({
        generation: 4,
        base_revision: null,
        revision: 1,
        active_screen: "normal",
        screen_rows: 24,
        columns: 80,
        payloadSize: 1,
      }),
      // one row: rowFlags + cells
      [0],
      encodeCellRuns([{ repeat: 1, cell }]),
      encodeBackendTerm(
        { row: 0, column: 1, visible: true },
        makeModes({ insert_mode: true, mouse_tracking: 1006 }),
        "snapshot title",
      ),
    );

    const decoded = decodeScreenSnapshot(payload);
    expect(decoded).not.toBeNull();
    expect(decoded!.generation).toBe(4);
    expect(decoded!.revision).toBe(1);
    expect(decoded!.active_screen).toBe("normal");
    expect(decoded!.screen_rows).toBe(24);
    expect(decoded!.columns).toBe(80);
    expect(decoded!.screen).toHaveLength(1);
    expect(decoded!.screen[0]).toMatchObject({ wrapped: false });
    expect(decoded!.screen[0].cells).toHaveLength(1);
    expect(decoded!.screen[0].cells[0]).toMatchObject({
      text: "Y",
      width: 1,
      fg: { kind: "Indexed", value: 9 },
    });
    expect(decoded!.cursor).toEqual({ row: 0, column: 1, visible: true });
    expect(decoded!.modes).toMatchObject({
      insert_mode: true,
      mouse_tracking: 1006,
    });
    expect(decoded!.title).toBe("snapshot title");
  });

  test("returns null and logs when the binary payload is corrupt", () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const payload = concat(
        [...SCREEN_SNAPSHOT_MAGIC, SCREEN_SNAPSHOT_VERSION],
        encodeVarUint(1),
        // truncated mid-metadata
      );
      expect(decodeScreenSnapshot(payload)).toBeNull();
      expect(warnSpy).toHaveBeenCalled();
    } finally {
      warnSpy.mockRestore();
    }
  });

  test("returns null for an unknown magic", () => {
    expect(decodeScreenSnapshot(new Uint8Array([1, 2, 3, 1, 0]))).toBeNull();
  });
});

describe("decodeHistoryPage", () => {
  test("expands merged identical cells", () => {
    const repeatedCell = makeCell({ text: "a", width: 1 });
    const otherCell = makeCell({ text: "b", width: 1 });

    const payload = concat(
      [...HISTORY_PAGE_MAGIC, HISTORY_PAGE_VERSION],
      encodeVarUint(1), // generation
      encodeVarUint(10), // start
      encodeVarUint(12), // end
      encodeVarUint(0), // oldest_row
      encodeVarUint(1), // rowCount
      // one row with two runs: repeat=3 of "a", repeat=1 of "b"
      [0], // rowFlags (not wrapped)
      encodeCellRuns([
        { repeat: 3, cell: repeatedCell },
        { repeat: 1, cell: otherCell },
      ]),
    );

    const decoded = decodeHistoryPage(payload);
    expect(decoded).not.toBeNull();
    expect(decoded!.generation).toBe(1);
    expect(decoded!.start).toBe(10);
    expect(decoded!.end).toBe(12);
    expect(decoded!.oldest_row).toBe(0);
    expect(decoded!.rows).toHaveLength(1);
    expect(decoded!.rows[0].wrapped).toBe(false);
    expect(decoded!.rows[0].cells).toHaveLength(4);
    expect(decoded!.rows[0].cells[0].text).toBe("a");
    expect(decoded!.rows[0].cells[1].text).toBe("a");
    expect(decoded!.rows[0].cells[2].text).toBe("a");
    expect(decoded!.rows[0].cells[3].text).toBe("b");
  });

  test("preserves per-cell stale flags in a history row", () => {
    const fresh = makeCell({ text: "a" });
    const stale = makeCell({ text: "t", stale: true });
    const payload = concat(
      [...HISTORY_PAGE_MAGIC, HISTORY_PAGE_VERSION],
      encodeVarUint(1), // generation
      encodeVarUint(10), // start
      encodeVarUint(11), // end
      encodeVarUint(0), // oldest_row
      encodeVarUint(1), // rowCount
      [0], // rowFlags (not wrapped)
      encodeCellRuns([
        { repeat: 1, cell: fresh },
        { repeat: 1, cell: stale },
      ]),
    );

    const decoded = decodeHistoryPage(payload);
    expect(decoded).not.toBeNull();
    expect(decoded!.rows[0].cells[0].stale).toBe(false);
    expect(decoded!.rows[0].cells[1].stale).toBe(true);
    expect(decoded!.rows[0].cells[1].text).toBe("t");
  });

  test("rejects an outdated binary history page version", () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const payload = concat(
        [...HISTORY_PAGE_MAGIC, HISTORY_PAGE_VERSION - 1],
        encodeVarUint(1),
      );
      expect(decodeHistoryPage(payload)).toBeNull();
    } finally {
      warnSpy.mockRestore();
    }
  });

  test("decodes a JSON history page when magic is absent", () => {
    const page = {
      generation: 5,
      start: 0,
      end: 3,
      oldest_row: 0,
      rows: [
        { wrapped: false, cells: [makeCell({ text: "x", width: 1 })] },
        { wrapped: true, cells: [makeCell({ text: "y", width: 1 })] },
      ],
    };
    const data = new TextEncoder().encode(JSON.stringify(page));
    const decoded = decodeHistoryPage(data);
    expect(decoded).toEqual(page);
  });

  test("returns null for JSON that lacks required history page fields", () => {
    const bad = { generation: 1, start: 0 };
    expect(decodeHistoryPage(new TextEncoder().encode(JSON.stringify(bad)))).toBeNull();
  });

  test("returns null for invalid JSON", () => {
    expect(decodeHistoryPage(new TextEncoder().encode("not json"))).toBeNull();
  });

  test("returns null and logs when the binary payload is corrupt", () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const payload = concat([...HISTORY_PAGE_MAGIC, HISTORY_PAGE_VERSION], [0]);
      expect(decodeHistoryPage(payload)).toBeNull();
      expect(warnSpy).toHaveBeenCalled();
    } finally {
      warnSpy.mockRestore();
    }
  });
});

describe("isHistoryPage", () => {
  test("accepts well-formed history pages", () => {
    expect(
      isHistoryPage({
        generation: 1,
        start: 0,
        end: 5,
        oldest_row: 0,
        rows: [],
      }),
    ).toBe(true);
  });

  test("rejects history pages missing required numeric fields", () => {
    expect(isHistoryPage({ generation: 1, start: 0, end: 1, rows: [] })).toBe(false);
    expect(
      isHistoryPage({ generation: "1", start: 0, end: 1, oldest_row: 0, rows: [] }),
    ).toBe(false);
  });

  test("rejects non-object and null inputs", () => {
    expect(isHistoryPage(null)).toBe(false);
    expect(isHistoryPage(undefined)).toBe(false);
    expect(isHistoryPage("page")).toBe(false);
    expect(isHistoryPage(42)).toBe(false);
    expect(isHistoryPage([])).toBe(false);
  });
});
