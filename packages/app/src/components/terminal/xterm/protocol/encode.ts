import {
  ActiveScreen,
  CursorState,
  HistoryCell,
  HistoryRow,
  ScreenCellRun,
  ScreenDiff,
  ScreenSnapshot,
  TerminalColor,
  TerminalModes,
} from "./types";
import { SCREEN_DIFF_VERSION, SCREEN_SNAPSHOT_VERSION } from "./cons";

const CM_P16 = 0x1000000;
const CM_P256 = 0x2000000;
const CM_RGB = 0x3000000;

export function hasMagic(data: Uint8Array, magic: number[]): boolean {
  return (
    data.length >= magic.length &&
    magic.every((byte, index) => data[index] === byte)
  );
}

export function decodeU16(
  data: Uint8Array,
  offset: number,
): { value: number; offset: number } {
  const result = readVarUint(data, offset);
  if (result.value > 0xffff) {
    throw new Error(`u16 value is out of range: ${result.value}`);
  }
  return result;
}

export function encodeColor(color: TerminalColor): number {
  switch (color.kind) {
    case "Named":
      return color.value === 0 ? 0 : CM_P16 | color.value;
    case "Indexed":
      return CM_P256 | color.value;
    case "Rgb":
      return (
        CM_RGB | (color.value[0] << 16) | (color.value[1] << 8) | color.value[2]
      );
  }
}

export function decodeCell(
  data: Uint8Array,
  offset: number,
): { cell: HistoryCell; offset: number } {
  const textLen = readVarUint(data, offset);
  offset = textLen.offset;
  if (offset + textLen.value > data.length)
    throw new Error("cell text is truncated");
  const text = new TextDecoder().decode(
    data.slice(offset, offset + textLen.value),
  );
  offset += textLen.value;
  if (offset >= data.length) throw new Error("cell metadata is truncated");
  const width = data[offset++];
  const cellFlags = data[offset++];
  const fg = decodeColor(data, offset);
  offset = fg.offset;
  const bg = decodeColor(data, offset);
  offset = bg.offset;
  return {
    cell: {
      text,
      width,
      wide_continuation: (cellFlags & 0x01) !== 0,
      fg: fg.color,
      bg: bg.color,
      bold: (cellFlags & 0x02) !== 0,
      dim: (cellFlags & 0x04) !== 0,
      italic: (cellFlags & 0x08) !== 0,
      underline: (cellFlags & 0x10) !== 0,
      inverse: (cellFlags & 0x20) !== 0,
      stale: (cellFlags & 0x40) !== 0,
    },
    offset,
  };
}

export function decodeCells(
  data: Uint8Array,
  offset: number,
): { cells: HistoryCell[]; offset: number } {
  const runCount = readVarUint(data, offset);
  offset = runCount.offset;
  const cells: HistoryCell[] = [];
  for (let runIndex = 0; runIndex < runCount.value; runIndex++) {
    const repeat = readVarUint(data, offset);
    offset = repeat.offset;
    if (repeat.value === 0) throw new Error("cell run has zero repeats");
    const cell = decodeCell(data, offset);
    offset = cell.offset;
    for (let index = 0; index < repeat.value; index++) {
      cells.push(cell.cell);
    }
  }
  return { cells, offset };
}

export function decodeRow(
  data: Uint8Array,
  offset: number,
): { row: HistoryRow; offset: number } {
  if (offset >= data.length) throw new Error("row header is truncated");
  const rowFlags = data[offset++];
  const cells = decodeCells(data, offset);
  offset = cells.offset;
  return {
    row: { wrapped: (rowFlags & 0x01) !== 0, cells: cells.cells },
    offset,
  };
}

export function decodeCursor(
  data: Uint8Array,
  offset: number,
): { cursor: CursorState; offset: number } {
  const row = decodeU16(data, offset);
  offset = row.offset;
  const column = decodeU16(data, offset);
  offset = column.offset;
  if (offset >= data.length) throw new Error("cursor visibility is truncated");
  const visible = data[offset++] !== 0;
  return { cursor: { row: row.value, column: column.value, visible }, offset };
}

export function decodeModes(
  data: Uint8Array,
  offset: number,
): { modes: TerminalModes; offset: number } {
  if (offset >= data.length) throw new Error("terminal modes are truncated");
  const flags = data[offset++];
  const mouseTracking = decodeU16(data, offset);
  offset = mouseTracking.offset;
  const mouseEncoding = decodeU16(data, offset);
  offset = mouseEncoding.offset;
  return {
    modes: {
      application_cursor: (flags & 0x01) !== 0,
      application_keypad: (flags & 0x02) !== 0,
      insert_mode: (flags & 0x04) !== 0,
      origin_mode: (flags & 0x08) !== 0,
      warparound: (flags & 0x10) !== 0,
      bracketed_paste: (flags & 0x20) !== 0,
      mouse_tracking: mouseTracking.value,
      mouse_encoding: mouseEncoding.value,
    },
    offset,
  };
}

export function decodeActiveScreen(
  data: Uint8Array,
  offset: number,
): { activeScreen: ActiveScreen; offset: number } {
  if (offset >= data.length) throw new Error("active screen is truncated");
  const tag = data[offset++];
  switch (tag) {
    case 0:
      return { activeScreen: "normal", offset };
    case 1:
      return { activeScreen: "alternate", offset };
    default:
      throw new Error(`invalid active screen tag: ${tag}`);
  }
}

export function decodeTitle(
  data: Uint8Array,
  offset: number,
): { title: string | null; offset: number } {
  if (offset >= data.length) throw new Error("title is truncated");
  const tag = data[offset++];
  if (tag === 0) return { title: null, offset };
  if (tag !== 1) throw new Error(`invalid title tag: ${tag}`);
  const len = readVarUint(data, offset);
  offset = len.offset;
  if (offset + len.value > data.length)
    throw new Error("title texxt is truncated");
  const title = new TextDecoder().decode(
    data.slice(offset, offset + len.value),
  );
  offset += len.value;
  return { title, offset };
}

function decodeMetadata(data: Uint8Array, varint: "diff" | "snapshot") {
  let offset = 4;
  let extra: { base_revision?: number } = {};
  const generation = readVarUint(data, offset).value;
  offset = readVarUint(data, offset).offset;
  if (varint === "diff") {
    const baseRevision = readVarUint(data, offset).value;
    offset = readVarUint(data, offset).offset;
    extra.base_revision = baseRevision;
  } 

  const revision = readVarUint(data, offset).value;
  offset = readVarUint(data, offset).offset;
  const activeScreen = decodeActiveScreen(data, offset);
  offset = activeScreen.offset;

  const screenRows = decodeU16(data, offset);
  offset = screenRows.offset;
  const columns = decodeU16(data, offset);
  offset = columns.offset;
  const runCount = readVarUint(data, offset);
  offset = runCount.offset;

  return [
    {
      generation,
      revision,
      active_screen: activeScreen.activeScreen,
      screen_rows: screenRows.value,
      columns: columns.value,
      runCount,
      ...extra
    },
    offset,
  ] as const;
}

function decodeBackendTerm(data: Uint8Array, offset: number) {
  const cursor = decodeCursor(data, offset);
  offset = cursor.offset;
  const modes = decodeModes(data, offset);
  offset = modes.offset;
  const title = decodeTitle(data, offset);
  offset = title.offset;

  return [
    { cursor: cursor.cursor, modes: modes.modes, title: title.title },
    offset,
  ] as const;
}

export function decodeScreenDiffBinary(data: Uint8Array): ScreenDiff {
  if (data.length < 4)
    throw new Error("screen diff binary payload is too short");
  if (data[3] !== SCREEN_DIFF_VERSION)
    throw new Error(`unsupported screen diff version: ${data[3]}`);

  let [metadata, offset] = decodeMetadata(data, 'diff');

  const cellRuns: ScreenCellRun[] = [];
  for (let runIndex = 0; runIndex < metadata.runCount.value; runIndex++) {
    const row = decodeU16(data, offset);
    offset = row.offset;
    const column = decodeU16(data, offset);
    offset = column.offset;
    if (offset >= data.length)
      throw new Error("screen diff run header is truncated");
    const wrapped = data[offset++] !== 0;
    const cells = decodeCells(data, offset);
    offset = cells.offset;
    cellRuns.push({
      row: row.value,
      column: column.value,
      wrapped,
      cells: cells.cells,
    });
  }

  let [term] = decodeBackendTerm(data, offset);

  return {
    cell_runs: cellRuns,
    ...metadata,
    ...term,
  } as ScreenDiff;
}

export function decodeColor(
  data: Uint8Array,
  offset: number,
): { color: TerminalColor; offset: number } {
  if (offset >= data.length) throw new Error("history page color is truncated");
  const tag = data[offset++];
  switch (tag) {
    case 0: {
      if (offset >= data.length) throw new Error("named color is truncated");
      return { color: { kind: "Named", value: data[offset++] }, offset };
    }
    case 1: {
      if (offset >= data.length) throw new Error("indexed color is truncated");
      return { color: { kind: "Indexed", value: data[offset++] }, offset };
    }
    case 2: {
      if (offset + 2 >= data.length) throw new Error("rgb color is truncated");
      const value: [number, number, number] = [
        data[offset],
        data[offset + 1],
        data[offset + 2],
      ];
      return { color: { kind: "Rgb", value }, offset: offset + 3 };
    }
    default:
      throw new Error(`invalid history page color tag: ${tag}`);
  }
}

export function readVarUint(
  data: Uint8Array,
  offset: number,
): { value: number; offset: number } {
  let value = 0;
  let shift = 0;
  while (true) {
    if (offset >= data.length)
      throw new Error("history page varint is truncated");
    const byte = data[offset++];
    value |= (byte & 0x7f) << shift;
    if ((byte & 0x80) === 0) return { value, offset };
    shift += 7;
    if (shift > 63) throw new Error("history page varint is too large");
  }
}

export function decodeScreenSnapshotBinary(data: Uint8Array): ScreenSnapshot {
  if (data.length < 4)
    throw new Error("screen snapshot binary payload is too short");
  if (data[3] !== SCREEN_SNAPSHOT_VERSION)
    throw new Error(`unsupported screen snapshot version: ${data[3]}`);

  let [metadata, offset] = decodeMetadata(data, "snapshot");

  const screen: HistoryRow[] = [];
  for (let rowIndex = 0; rowIndex < metadata.runCount.value; rowIndex++) {
    const row = decodeRow(data, offset);
    offset = row.offset;
    screen.push(row.row);
  }

  const [term] = decodeBackendTerm(data, offset);

  return {
    ...metadata,
    screen,
    ...term,
  } as ScreenSnapshot;
}

export function decodeJsonFrame<T>(
  data: Uint8Array,
  isFrame: (value: unknown) => value is T,
): T | null {
  try {
    const value: unknown = JSON.parse(new TextDecoder().decode(data));
    return isFrame(value) ? value : null;
  } catch {
    return null;
  }
}
