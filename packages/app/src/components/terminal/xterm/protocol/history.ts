import { HISTORY_PAGE_VERSION, SCREEN_SNAPSHOT_MAGIC } from "./cons";
import {
  decodeJsonFrame,
  decodeRow,
  decodeScreenDiffBinary,
  decodeScreenSnapshotBinary,
  hasMagic,
  readVarUint,
} from "./encode";
import { HISTORY_PAGE_MAGIC, SCREEN_DIFF_MAGIC } from "./cons";
import type {
  CursorState,
  HistoryCell,
  HistoryPage,
  HistoryRow,
  ScreenCellRun,
  ScreenDiff,
  ScreenSnapshot,
  TerminalColor,
  TerminalModes,
} from "./types";

export function decodeHistoryPage(data: Uint8Array): HistoryPage | null {
  if (
    data.length >= 4 &&
    data[0] === HISTORY_PAGE_MAGIC[0] &&
    data[1] === HISTORY_PAGE_MAGIC[1] &&
    data[2] === HISTORY_PAGE_MAGIC[2]
  ) {
    try {
      return decodeHistoryPageBinary(data);
    } catch (error) {
      console.warn("[ttyd] history page binary payload is invalid", error);
      return null;
    }
  }

  let text = "";
  try {
    text = new TextDecoder().decode(data);
  } catch {
    return null;
  }

  try {
    const parsed = JSON.parse(text) as unknown;
    if (!isHistoryPage(parsed)) {
      return null;
    }
    return parsed as HistoryPage;
  } catch (error) {
    console.warn("[ttyd] history page payload is not valid JSON", error);
    return null;
  }
}

export function decodeScreenDiff(data: Uint8Array): ScreenDiff | null {
  if (hasMagic(data, SCREEN_DIFF_MAGIC)) {
    try {
      return decodeScreenDiffBinary(data);
    } catch (error) {
      console.warn("[ttyd] screen diff binary payload is invalid", error);
      return null;
    }
  }
  return decodeJsonFrame(data, isScreenDiff);
}

export function decodeScreenSnapshot(data: Uint8Array): ScreenSnapshot | null {
  if (hasMagic(data, SCREEN_SNAPSHOT_MAGIC)) {
    try {
      return decodeScreenSnapshotBinary(data);
    } catch (error) {
      console.warn("[ttyd] screen snapshot binary payload is invalid", error);
      return null;
    }
  }
  return decodeJsonFrame(data, isScreenSnapshot);
}

export function isHistoryPage(value: unknown): value is HistoryPage {
  if (!value || typeof value !== "object") return false;
  const page = value as Partial<HistoryPage>;
  return (
    typeof page.generation === "number" &&
    typeof page.start === "number" &&
    typeof page.end === "number" &&
    typeof page.oldest_row === "number" &&
    Array.isArray(page.rows)
  );
}

function decodeHistoryPageBinary(data: Uint8Array): HistoryPage {
  if (data.length < 4 + 1) {
    throw new Error("history page binary payload is too short");
  }

  if (data[3] !== HISTORY_PAGE_VERSION) {
    throw new Error(`unsupported history page version: ${data[3]}`);
  }

  let offset = 4;
  const generation = readVarUint(data, offset).value;
  offset = readVarUint(data, offset).offset;
  const start = readVarUint(data, offset).value;
  offset = readVarUint(data, offset).offset;
  const end = readVarUint(data, offset).value;
  offset = readVarUint(data, offset).offset;
  const oldest_row = readVarUint(data, offset).value;
  offset = readVarUint(data, offset).offset;
  const rowCount = readVarUint(data, offset).value;
  offset = readVarUint(data, offset).offset;

  const rows: HistoryRow[] = [];
  for (let rowIndex = 0; rowIndex < rowCount; rowIndex++) {
    const row = decodeRow(data, offset);
    offset = row.offset;
    rows.push(row.row);
  }

  return {
    generation,
    start,
    end,
    oldest_row,
    rows,
  };
}

function isScreenDiff(value: unknown): value is ScreenDiff {
  if (!value || typeof value !== "object") return false;
  const diff = value as Partial<ScreenDiff>;
  return (
    typeof diff.generation === "number" &&
    typeof diff.base_revision === "number" &&
    typeof diff.revision === "number" &&
    isScreenState(diff) &&
    Array.isArray(diff.cell_runs) &&
    diff.cell_runs.every(isScreenCellRun)
  );
}

function isScreenSnapshot(value: unknown): value is ScreenSnapshot {
  if (!value || typeof value !== "object") return false;
  const snapshot = value as Partial<ScreenSnapshot>;
  return (
    typeof snapshot.generation === "number" &&
    typeof snapshot.revision === "number" &&
    isScreenState(snapshot) &&
    Array.isArray(snapshot.screen) &&
    snapshot.screen.every(isHistoryRow)
  );
}

function isScreenState(
  value: Partial<ScreenDiff> | Partial<ScreenSnapshot>,
): boolean {
  return (
    (value.active_screen === "normal" || value.active_screen === "alternate") &&
    typeof value.screen_rows === "number" &&
    typeof value.columns === "number" &&
    isCursorState(value.cursor) &&
    isTerminalModes(value.modes) &&
    (typeof value.title === "string" || value.title === null)
  );
}

function isScreenCellRun(value: unknown): value is ScreenCellRun {
  if (!value || typeof value !== "object") return false;
  const run = value as Partial<ScreenCellRun>;
  return (
    typeof run.row === "number" &&
    typeof run.column === "number" &&
    typeof run.wrapped === "boolean" &&
    Array.isArray(run.cells) &&
    run.cells.every(isHistoryCell)
  );
}

function isHistoryRow(value: unknown): value is HistoryRow {
  if (!value || typeof value !== "object") return false;
  const row = value as Partial<HistoryRow>;
  return (
    typeof row.wrapped === "boolean" &&
    Array.isArray(row.cells) &&
    row.cells.every(isHistoryCell)
  );
}

function isHistoryCell(value: unknown): value is HistoryCell {
  if (!value || typeof value !== "object") return false;
  const cell = value as Partial<HistoryCell>;
  return (
    typeof cell.text === "string" &&
    typeof cell.width === "number" &&
    typeof cell.wide_continuation === "boolean" &&
    isTerminalColor(cell.fg) &&
    isTerminalColor(cell.bg) &&
    typeof cell.bold === "boolean" &&
    typeof cell.dim === "boolean" &&
    typeof cell.italic === "boolean" &&
    typeof cell.underline === "boolean" &&
    typeof cell.inverse === "boolean" &&
    typeof cell.stale === "boolean"
  );
}

function isTerminalColor(value: unknown): value is TerminalColor {
  if (!value || typeof value !== "object") return false;
  const color = value as Partial<TerminalColor>;
  if (
    (color.kind === "Named" || color.kind === "Indexed") &&
    typeof color.value === "number"
  )
    return true;

  return (
    color.kind === "Rgb" &&
    Array.isArray(color.value) &&
    color.value.length === 3 &&
    color.value.every((item) => typeof item === "number")
  );
}

function isCursorState(value: unknown): value is CursorState {
  if (!value || typeof value !== "object") return false;
  const cursor = value as Partial<CursorState>;
  return (
    typeof cursor.row === "number" &&
    typeof cursor.column === "number" &&
    typeof cursor.visible === "boolean"
  );
}

function isTerminalModes(value: unknown): value is TerminalModes {
  if (!value || typeof value !== "object") return false;
  const modes = value as Partial<TerminalModes>;
  return (
    typeof modes.application_cursor === "boolean" &&
    typeof modes.application_keypad === "boolean" &&
    typeof modes.insert_mode === "boolean" &&
    typeof modes.origin_mode === "boolean" &&
    typeof modes.warparound === "boolean" &&
    typeof modes.bracketed_paste === "boolean" &&
    typeof modes.mouse_tracking === "number" &&
    typeof modes.mouse_encoding === "number"
  );
}
