import { ITerminalAddon, Terminal } from "@xterm/xterm";
import {
  InternalTerminal,
  XtermBuffer,
  XtermBufferLine,
  XtermCellData,
} from "../internals";
import { RenderQueue } from "../../renderQueue";
import {
  FrameContext,
  FrameCoverage,
  ScreenFrameAddon,
  ScreenFrameHook,
} from "./screenFrame";

export const LOCAL_ECHO_DEFAULT_TIMEOUT_MS = 200;
/** A single `onData` event longer than this is treated as paste. */
export const LOCAL_ECHO_MAX_PAYLOAD = 32;

/**
 * Minimal wcwidth subset for prompt typing: ASCII, CJK wide ranges, and the
 * common zero-width classes (combining marks, variation selectors, ZWJ/ZWSP,
 * format controls). Anything unknown falls back to width 1; frames stay
 * authoritative on the rare mismatch.
 *
 * Returns 0 when the code point is not predictable (control, combining,
 * zero-width, format), otherwise the cell width (1 or 2).
 */
export function predictableWidth(code: number): 0 | 1 | 2 {
  if (code < 0x20 || (code >= 0x7f && code < 0xa0)) return 0;
  if (inRanges(ZERO_WIDTH_RANGES, code)) return 0;
  if (inRanges(WIDE_RANGES, code)) return 2;
  return 1;
}

const WIDE_RANGES: [number, number][] = [
  [0x1100, 0x115f],
  [0x2329, 0x232a],
  [0x2e80, 0x303e],
  [0x3040, 0xa4cf],
  [0xa960, 0xa97c],
  [0xac00, 0xd7a3],
  [0xf900, 0xfaff],
  [0xfe30, 0xfe6f],
  [0xff00, 0xff60],
  [0xffe0, 0xffe6],
  [0x1b000, 0x1b0ff],
  [0x1f200, 0x1f2ff],
  [0x1f300, 0x1f64f],
  [0x1f900, 0x1f9ff],
  [0x20000, 0x2fffd],
  [0x30000, 0x3fffd],
];

const ZERO_WIDTH_RANGES: [number, number][] = [
  [0x0300, 0x036f], // combining diacriticals
  [0x0483, 0x0489],
  [0x0591, 0x05bf],
  [0x0610, 0x061a],
  [0x064b, 0x065f],
  [0x0e31, 0x0e3a], // thai/lao marks
  [0x1160, 0x11ff], // combining jamo
  [0x200b, 0x200f], // ZWSP/ZWNJ/ZWJ/LRM/RLM
  [0x202a, 0x202e],
  [0x2060, 0x206f],
  [0x20d0, 0x20f0], // combining marks for symbols
  [0xfe00, 0xfe0f], // variation selectors
  [0xfeff, 0xfeff], // ZWNBSP
  [0xe0001, 0xe007f], // tags
  [0xe0100, 0xe01ef], // variation selectors supplement
];

function inRanges(ranges: [number, number][], code: number): boolean {
  for (const [lo, hi] of ranges) {
    if (code < lo) return false;
    if (code <= hi) return true;
  }
  return false;
}

interface UndoEntry {
  line: number;
  column: number;
  previous: XtermCellData;
}

/** Absolute buffer coordinates (`ybase + viewport row`). */
interface BufferPosition {
  line: number;
  column: number;
}

interface DirtyTracker {
  min: number;
  max: number;
  painted: boolean;
}

function blankCellData(): XtermCellData {
  return {
    content: 1 << 22, // space, width 1
    combinedData: "",
    fg: 0,
    bg: 0,
    extended: { ext: 0, underlineStyle: 0, underlineColor: 0, urlId: 0 },
  };
}

/**
 * Speculative local echo for the cell-diff client: paints eligible input into
 * the real xterm buffer before the round trip completes, and reconciles
 * against authoritative frames. Every mutation goes through the shared
 * RenderQueue, carries an undo entry, and is either confirmed by frame
 * coverage or rolled back by timeout.
 */
export class LocalEchoAddon implements ITerminalAddon {
  enabled = true;
  timeoutMs = LOCAL_ECHO_DEFAULT_TIMEOUT_MS;

  private terminal?: InternalTerminal;
  private queue?: RenderQueue;
  private screenFrame?: ScreenFrameAddon;

  /** Undo log of the outstanding batch, keyed by `${line}:${column}`. */
  private undo = new Map<string, UndoEntry>();
  /** Where the oldest unconfirmed prediction began; predictions never cross it. */
  private batchStart?: BufferPosition;
  private savedCursor?: BufferPosition;
  /** Deferred wrap: the last predicted write ended in the last column. */
  private wrapPending = false;
  private pendingAt?: BufferPosition;
  /**
   * Forward cursor of the outstanding batch. Seeding each event from here —
   * instead of the buffer cursor that frames keep superseding — lets bursts
   * keep appending after unconfirmed characters (the server echoes input in
   * order, so the tail is where the next echo will land too).
   */
  private predictedCursor?: BufferPosition;
  /** A frame superseded the cursor since the batch began. */
  private cursorSuperseded = false;
  private expiryTimer?: ReturnType<typeof setTimeout>;
  private lastPaintAt = 0;

  constructor(options?: {
    queue?: RenderQueue;
    screenFrame?: ScreenFrameAddon;
    timeoutMs?: number;
    enabled?: boolean;
  }) {
    this.queue = options?.queue;
    this.screenFrame = options?.screenFrame;
    if (options?.timeoutMs !== undefined) this.timeoutMs = options.timeoutMs;
    if (options?.enabled !== undefined) this.enabled = options.enabled;
    this.screenFrame?.addFrameHook(this.frameHook);
  }

  private frameHook: ScreenFrameHook = {
    // Frame content must win on overlap: expired predictions roll back first.
    beforeApply: () => this.rollbackIfExpired(),
    afterApply: (coverage) => this.reconcile(coverage),
    onReset: () => this.dropAll(),
  };

  activate(terminal: Terminal): void {
    this.terminal = terminal as InternalTerminal;
  }

  dispose(): void {
    this.screenFrame?.removeFrameHook(this.frameHook);
    this.clearExpiry();
  }

  /** `onData` entry point; never called for `onBinary`. */
  predict(data: string): void {
    if (!this.enabled || typeof data !== "string") return;
    this.enqueue(() => this.predictSync(data));
  }

  private enqueue(task: () => void): void {
    if (this.queue) this.queue.enqueue(task);
    else task();
  }

  private predictSync(data: string): void {
    const ctx = this.screenFrame?.getFrameContext();
    if (!ctx || !isEligible(ctx, data)) return;
    const buffer = this.terminal?._core?._bufferService?.buffer;
    if (!buffer) return;

    const cursor = this.initialCursor(buffer, ctx);
    const tracker = newTracker();
    // The old cursor cell must repaint or a ghost cursor lingers.
    this.trackDirty(tracker, cursor.y);

    for (const ch of data) {
      const code = ch.codePointAt(0) ?? 0;
      if (code === 0x7f || code === 0x08) {
        this.predictBackspace(buffer, ctx, cursor, tracker);
        continue;
      }
      const width = predictableWidth(code);
      // An unpredictable byte ends the run; the painted prefix stands.
      if (width === 0) break;
      if (!this.predictPrintable(buffer, ctx, cursor, code, width, tracker)) {
        break;
      }
    }

    if (!tracker.painted) return;
    buffer.x = cursor.x;
    buffer.y = cursor.y;
    this.predictedCursor = { line: buffer.ybase + cursor.y, column: cursor.x };
    this.touchExpiry();
    this.flushDirty(tracker);
  }

  /**
   * Where the next event resumes: the prediction tail while a batch is
   * outstanding, otherwise the (freshly frame-synced) buffer cursor.
   */
  private initialCursor(
    buffer: XtermBuffer,
    ctx: FrameContext,
  ): { x: number; y: number } {
    const predicted = this.predictedCursor;
    if (!predicted) return { x: buffer.x, y: buffer.y };
    const y = Math.max(
      0,
      Math.min(predicted.line - buffer.ybase, ctx.screenRows - 1),
    );
    const x = Math.max(
      0,
      Math.min(predicted.column, this.colsFor(buffer, ctx, y) - 1),
    );
    return { x, y };
  }

  private predictPrintable(
    buffer: XtermBuffer,
    ctx: FrameContext,
    cursor: { x: number; y: number },
    code: number,
    width: 1 | 2,
    tracker: DirtyTracker,
  ): boolean {
    let cols = this.colsFor(buffer, ctx, cursor.y);

    // Deferred wrap materializes when the *next* printable arrives.
    if (this.wrapPending) {
      this.wrapPending = false;
      this.pendingAt = undefined;
      if (cursor.y >= ctx.screenRows - 1) return false; // scroll: leave to frames
      cursor.y += 1;
      cursor.x = 0;
      this.trackDirty(tracker, cursor.y);
      cols = this.colsFor(buffer, ctx, cursor.y);
    }
    // A wide character that does not fit wraps before writing.
    if (width === 2 && cursor.x >= cols - 1) {
      if (cursor.y >= ctx.screenRows - 1) return false;
      cursor.y += 1;
      cursor.x = 0;
      this.trackDirty(tracker, cursor.y);
      cols = this.colsFor(buffer, ctx, cursor.y);
    }

    const absLine = buffer.ybase + cursor.y;
    this.repairContinuationLeft(buffer, absLine, cursor.x, tracker);
    const over = this.cellOf(this.lineAt(buffer, absLine), cursor.x);
    if (
      !this.paint(buffer, absLine, cursor.x, charOver(code, width, over), tracker)
    ) {
      return false;
    }
    if (width === 2) {
      const continuationOver = this.cellOf(
        this.lineAt(buffer, absLine),
        cursor.x + 1,
      );
      this.paint(
        buffer,
        absLine,
        cursor.x + 1,
        charOver(0, 0, continuationOver),
        tracker,
      );
    }
    this.repairContinuationRight(buffer, absLine, cursor.x + width, tracker);

    if (ctx.modes.warparound) {
      if (cursor.x + width - 1 >= cols - 1) {
        this.wrapPending = true;
        this.pendingAt = { line: absLine, column: cursor.x };
        cursor.x = cols - 1;
      } else {
        cursor.x += width;
      }
    } else {
      cursor.x = Math.min(cursor.x + width, cols - 1);
    }
    return true;
  }

  private predictBackspace(
    buffer: XtermBuffer,
    ctx: FrameContext,
    cursor: { x: number; y: number },
    tracker: DirtyTracker,
  ): void {
    const start = this.batchStart;
    // Nothing predicted yet — never erase content the batch did not paint.
    if (!start) return;

    if (this.wrapPending) {
      // Erase the pending cell(s) in place; the cursor stays on that column.
      this.wrapPending = false;
      const at = this.pendingAt;
      this.pendingAt = undefined;
      if (at) {
        const line = this.lineAt(buffer, at.line);
        const width = Math.max(1, cellWidth(this.cellOf(line, at.column)));
        for (let i = 0; i < width; i++) {
          this.paint(
            buffer,
            at.line,
            at.column + i,
            blankOver(this.cellOf(line, at.column + i)),
            tracker,
          );
        }
      }
      return;
    }

    let targetY = cursor.y;
    let targetX = cursor.x;
    if (cursor.x === 0) {
      if (targetY <= 0) return;
      targetY -= 1;
      targetX = this.colsFor(buffer, ctx, targetY) - 1;
    } else {
      targetX = cursor.x - 1;
    }

    const absLine = buffer.ybase + targetY;
    const line = this.lineAt(buffer, absLine);
    let eraseX = targetX;
    // Wide-char aware: landing on a continuation cell erases from its lead.
    const landed = this.cellOf(line, targetX);
    let width = landed === undefined ? 1 : cellWidth(landed);
    if (width === 0 && eraseX > 0) {
      eraseX -= 1;
      width = 2;
    }

    // Never cross the batch start — prompt text belongs to the server.
    if (
      absLine < start.line ||
      (absLine === start.line && eraseX < start.column)
    ) {
      return;
    }

    for (let i = 0; i < width; i++) {
      this.paint(
        buffer,
        absLine,
        eraseX + i,
        blankOver(this.cellOf(line, eraseX + i)),
        tracker,
      );
    }
    cursor.y = targetY;
    cursor.x = eraseX;
  }

  /** Undo-log expiry: unconfirmed predictions roll back cells and cursor. */
  private rollbackAll(): void {
    this.clearExpiry();
    const bufferService = this.terminal?._core?._bufferService;
    const buffer = bufferService?.buffer;
    const tracker = newTracker();
    if (buffer) {
      for (const entry of this.undo.values()) {
        const line = this.lineAt(buffer, entry.line);
        if (!line || entry.column >= line.length) continue;
        line.setCell(entry.column, entry.previous);
        this.trackDirty(tracker, entry.line - buffer.ybase);
        tracker.painted = true;
      }
      // The cursor belongs to frames once one has superseded it.
      if (!this.cursorSuperseded && this.savedCursor) {
        // `rows` lives on the buffer *service*; the Buffer object has no such
        // property, and reading it yields NaN — which would then poison
        // buffer.y and the refresh range on every expiry rollback.
        const rows = bufferService?.rows ?? 1;
        const y = Math.max(
          0,
          Math.min(
            this.savedCursor.line - buffer.ybase,
            Math.max(0, rows - 1),
          ),
        );
        buffer.y = y;
        buffer.x = Math.max(0, this.savedCursor.column);
        this.trackDirty(tracker, y);
        tracker.painted = true;
      }
    }
    this.clearBatch();
    if (tracker.painted) this.flushDirty(tracker);
  }

  private rollbackIfExpired(): void {
    if (this.undo.size === 0) return;
    if (Date.now() - this.lastPaintAt >= this.timeoutMs) this.rollbackAll();
  }

  /** Post-apply reconciliation: covered cells are confirmed and drop their undo. */
  private reconcile(coverage: FrameCoverage): void {
    const { lineRange, runs } = coverage;
    if (lineRange) {
      for (const entry of [...this.undo.values()]) {
        if (entry.line >= lineRange.start && entry.line <= lineRange.end) {
          this.undo.delete(undoKey(entry.line, entry.column));
        }
      }
    }
    if (runs) {
      for (const run of runs) {
        for (let c = run.column; c < run.column + run.length; c++) {
          this.undo.delete(undoKey(run.line, c));
        }
      }
    }
    // The frame's cursor supersedes any predicted cursor...
    this.cursorSuperseded = true;

    const buffer = this.terminal?._core?._bufferService?.buffer;
    const ctx = this.screenFrame?.getFrameContext();

    // ...but a frame cursor that still sits where a deferred wrap would fire
    // does not disprove the pending wrap; any other position does.
    const frameAgreesWithPending =
      buffer &&
      ctx &&
      this.wrapPending &&
      this.pendingAt &&
      buffer.ybase + coverage.cursor.row === this.pendingAt.line &&
      coverage.cursor.column >=
        this.colsFor(buffer, ctx, coverage.cursor.row) - 1;
    if (!frameAgreesWithPending) {
      this.wrapPending = false;
      this.pendingAt = undefined;
    }

    if (this.undo.size === 0) {
      // Fully confirmed: the frame owns the cursor again. Preserve pending
      // wrap state across the boundary if the frame cursor agrees with it.
      const keepPending = Boolean(frameAgreesWithPending);
      const pendingAt = keepPending ? this.pendingAt : undefined;
      this.clearBatch();
      this.wrapPending = keepPending;
      this.pendingAt = pendingAt;
      return;
    }

    if (!buffer || !ctx || !this.predictedCursor) return;

    // While unconfirmed predictions remain, hold the buffer cursor at the
    // prediction tail so arriving frames cannot drag it backwards mid-burst.
    const y = Math.max(
      0,
      Math.min(this.predictedCursor.line - buffer.ybase, ctx.screenRows - 1),
    );
    const x = Math.max(
      0,
      Math.min(this.predictedCursor.column, this.colsFor(buffer, ctx, y) - 1),
    );
    buffer.y = y;
    buffer.x = x;
    const tracker = newTracker();
    this.trackDirty(tracker, y);
    this.trackDirty(tracker, coverage.cursor.row);
    tracker.painted = true;
    this.flushDirty(tracker);
  }

  /** Reset/generation change: drop prediction state without restoring it. */
  private dropAll(): void {
    this.clearBatch();
  }

  private clearBatch(): void {
    this.clearExpiry();
    this.undo.clear();
    this.batchStart = undefined;
    this.savedCursor = undefined;
    this.wrapPending = false;
    this.pendingAt = undefined;
    this.predictedCursor = undefined;
    this.cursorSuperseded = false;
  }

  private paint(
    buffer: XtermBuffer,
    absLine: number,
    column: number,
    next: XtermCellData,
    tracker: DirtyTracker,
  ): boolean {
    const line = this.lineAt(buffer, absLine);
    if (!line || column < 0 || column >= line.length) return false;
    if (!this.batchStart) {
      this.batchStart = { line: absLine, column };
      this.savedCursor = { line: absLine, column };
      this.cursorSuperseded = false;
    }
    const key = undoKey(absLine, column);
    if (!this.undo.has(key)) {
      this.undo.set(key, {
        line: absLine,
        column,
        previous: cloneCell(this.cellOf(line, column) ?? blankCellData()),
      });
    }
    line.setCell(column, next);
    this.trackDirty(tracker, absLine - buffer.ybase);
    tracker.painted = true;
    return true;
  }

  /** If `column` holds a continuation cell, blank its lead so no orphan half remains. */
  private repairContinuationLeft(
    buffer: XtermBuffer,
    absLine: number,
    column: number,
    tracker: DirtyTracker,
  ): void {
    if (column <= 0) return;
    const line = this.lineAt(buffer, absLine);
    if (cellWidth(this.cellOf(line, column)) !== 0) return;
    const lead = this.cellOf(line, column - 1);
    if (lead && cellWidth(lead) === 2) {
      this.paint(buffer, absLine, column - 1, blankOver(lead), tracker);
    }
  }

  /** If `column` holds an orphaned continuation whose lead we overwrote, blank it. */
  private repairContinuationRight(
    buffer: XtermBuffer,
    absLine: number,
    column: number,
    tracker: DirtyTracker,
  ): void {
    const line = this.lineAt(buffer, absLine);
    const cell = this.cellOf(line, column);
    if (!cell || cellWidth(cell) !== 0) return;
    if (cellWidth(this.cellOf(line, column - 1)) === 2) return;
    this.paint(buffer, absLine, column, blankOver(cell), tracker);
  }

  private lineAt(buffer: XtermBuffer, line: number): XtermBufferLine | undefined {
    return buffer.lines.get(line);
  }

  private cellOf(
    line: XtermBufferLine | undefined,
    column: number,
  ): XtermCellData | undefined {
    if (!line || column < 0 || column >= line.length) return undefined;
    return line.loadCell(column, blankCellData());
  }

  private colsFor(
    buffer: XtermBuffer,
    ctx: FrameContext,
    y: number,
  ): number {
    const line = buffer.lines.get(buffer.ybase + y);
    return Math.max(1, Math.min(ctx.columns, line?.length ?? ctx.columns));
  }

  private touchExpiry(): void {
    this.lastPaintAt = Date.now();
    this.clearExpiry();
    this.expiryTimer = setTimeout(() => {
      this.enqueue(() => this.rollbackAll());
    }, this.timeoutMs);
  }

  private clearExpiry(): void {
    if (this.expiryTimer !== undefined) {
      clearTimeout(this.expiryTimer);
      this.expiryTimer = undefined;
    }
  }

  private trackDirty(tracker: DirtyTracker, row: number): void {
    tracker.min = Math.min(tracker.min, row);
    tracker.max = Math.max(tracker.max, row);
  }

  private flushDirty(tracker: DirtyTracker): void {
    if (!this.terminal || tracker.max < 0) return;
    const rows = this.terminal._core?._bufferService?.rows;
    const min = Math.max(0, tracker.min);
    const max = rows === undefined ? tracker.max : Math.min(tracker.max, rows - 1);
    // A NaN row must never reach the dirty tracker or the renderer.
    if (!Number.isFinite(min) || !Number.isFinite(max) || max < min) return;
    const dirty = this.terminal._core?._inputHandler?._dirtyRowTracker;
    dirty?.markRangeDirty(min, max);
    this.terminal.refresh(min, max);
  }
}

function isEligible(ctx: FrameContext, data: string): boolean {
  if (ctx.activeScreen !== "normal") return false;
  if (ctx.modes.mouse_tracking !== 0) return false;
  if (ctx.modes.insert_mode) return false;
  if (ctx.screenRows <= 0 || ctx.columns <= 0) return false;
  if (data.length === 0 || data.length > LOCAL_ECHO_MAX_PAYLOAD) return false;
  // Escape-leading input (arrows, function keys, bracketed-paste envelopes).
  if (data.charCodeAt(0) === 0x1b) return false;
  return true;
}

function newTracker(): DirtyTracker {
  return { min: Number.POSITIVE_INFINITY, max: Number.NEGATIVE_INFINITY, painted: false };
}

function undoKey(line: number, column: number): string {
  return `${line}:${column}`;
}

function cellWidth(cell: XtermCellData | undefined): number {
  if (!cell) return 1;
  return (cell.content >>> 22) & 0x3ff;
}

function cloneCell(cell: XtermCellData): XtermCellData {
  return {
    content: cell.content,
    combinedData: cell.combinedData,
    fg: cell.fg,
    bg: cell.bg,
    extended: { ...cell.extended },
  };
}

/** Predicted cell: text/width replaced, style reused from the overwritten cell. */
function charOver(
  code: number,
  width: number,
  over: XtermCellData | undefined,
): XtermCellData {
  const base = over ?? blankCellData();
  return {
    content: (code & 0x1fffff) | (width << 22),
    combinedData: "",
    fg: base.fg,
    bg: base.bg,
    extended: base.extended,
  };
}

/** Blanking (backspace) reuses the overwritten cell's style as well. */
function blankOver(over: XtermCellData | undefined): XtermCellData {
  const base = over ?? blankCellData();
  return {
    content: 1 << 22,
    combinedData: "",
    fg: base.fg,
    bg: base.bg,
    extended: base.extended,
  };
}
