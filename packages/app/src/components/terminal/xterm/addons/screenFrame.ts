import { ITerminalAddon, Terminal } from "@xterm/xterm";
import { InternalTerminal, XtermBuffer, XtermBufferLine } from "../internals";
import { RenderQueue } from "../../renderQueue";
import {
  ActiveScreen,
  CursorState,
  HistoryMetadata,
  HistoryRow,
  ScreenDiff,
  ScreenSnapshot,
  TerminalModes,
} from "../protocol/types";
import { blankCell, createCell } from "../../cell";

type SnapshotRequestCallback = () => void;
type TitleCallback = (title: string | null) => void;

/**
 * The latest applied frame state, exposed so speculative consumers (local
 * echo) can gate themselves against the server's view of the screen.
 */
export interface FrameContext {
  generation: number;
  revision: number;
  activeScreen: ActiveScreen;
  modes: TerminalModes;
  cursor: CursorState;
  screenRows: number;
  columns: number;
}

/**
 * Which cells a successfully applied frame covered, in absolute buffer line
 * indexes (`ybase + viewport row` at apply time), plus the frame's cursor.
 */
export interface FrameCoverage {
  kind: "diff" | "snapshot";
  cursor: CursorState;
  /** Diff coverage: one span per cell run. */
  runs?: { line: number; column: number; length: number }[];
  /** Snapshot coverage: inclusive range of absolute line indexes. */
  lineRange?: { start: number; end: number };
}

/**
 * Frame-path lifecycle hooks. All hooks run inside the same queued task as
 * the apply itself, so hook mutations cannot interleave with frame mutation.
 */
export interface ScreenFrameHook {
  /** Runs before the frame mutates the buffer. */
  beforeApply?(): void;
  /** Runs after a frame was fully applied. */
  afterApply?(coverage: FrameCoverage): void;
  /**
   * Runs when rendered state resets or the generation changes; speculative
   * consumers must drop their state without restoring it.
   */
  onReset?(): void;
}

export class ScreenFrameAddon implements ITerminalAddon {
  private terminal!: InternalTerminal;
  private queue?: RenderQueue;
  private generation?: number;
  private revision?: number;
  private activeScreen: ActiveScreen = "normal";
  private requestSnapshot?: SnapshotRequestCallback;
  private onTitle?: TitleCallback;
  private hooks = new Set<ScreenFrameHook>();
  private lastModes?: TerminalModes;
  private lastCursor?: CursorState;
  private lastScreenRows?: number;
  private lastColumns?: number;

  constructor(options?: {
    requestSnapshot?: SnapshotRequestCallback;
    onTitle?: TitleCallback;
    queue?: RenderQueue;
  }) {
    this.requestSnapshot = options?.requestSnapshot;
    this.onTitle = options?.onTitle;
    this.queue = options?.queue;
  }

  activate(terminal: Terminal): void {
    this.terminal = terminal as InternalTerminal;
  }

  dispose(): void {}

  addFrameHook(hook: ScreenFrameHook): void {
    this.hooks.add(hook);
  }

  removeFrameHook(hook: ScreenFrameHook): void {
    this.hooks.delete(hook);
  }

  /**
   * The latest applied frame state, or undefined until the first frame has
   * landed / after a reset, so consumers can distinguish "known context".
   */
  getFrameContext(): FrameContext | undefined {
    const { generation, activeScreen, lastModes, lastCursor } = this;
    if (
      generation === undefined ||
      !lastModes ||
      !lastCursor ||
      !this.lastScreenRows ||
      !this.lastColumns
    ) {
      return undefined;
    }
    return {
      generation,
      revision: this.revision ?? 0,
      activeScreen,
      modes: lastModes,
      cursor: lastCursor,
      screenRows: this.lastScreenRows,
      columns: this.lastColumns,
    };
  }

  private notifyBeforeApply(): void {
    for (const hook of this.hooks) hook.beforeApply?.();
  }

  private notifyAfterApply(coverage: FrameCoverage): void {
    for (const hook of this.hooks) hook.afterApply?.(coverage);
  }

  private notifyReset(): void {
    for (const hook of this.hooks) hook.onReset?.();
  }

  setMetadata(metadata: HistoryMetadata): void {
    if (
      this.generation !== undefined &&
      this.generation !== metadata.generation
    ) {
      this.generation = undefined;
      this.revision = undefined;
      this.notifyReset();
    }
  }

  reset(): void {
    this.generation = undefined;
    this.revision = undefined;
    this.activeScreen = "normal";
    this.notifyReset();
  }

  applySnapshot(snapshot: ScreenSnapshot): void {
    this.run(() => {
      this.notifyBeforeApply();
      const coverage = this.applySnapshotSync(snapshot);
      if (coverage) this.notifyAfterApply(coverage);
    });
  }

  applyDiff(diff: ScreenDiff): void {
    this.run(() => {
      this.notifyBeforeApply();
      if (
        this.generation === diff.generation &&
        this.revision === diff.base_revision &&
        this.activeScreen === diff.active_screen
      ) {
        const coverage = this.applyDiffSync(diff);
        if (coverage) this.notifyAfterApply(coverage);
        return;
      }

      this.generation = undefined;
      this.revision = undefined;
      this.notifyReset();
      this.requestSnapshot?.();
    });
  }

  private run(task: () => void): void {
    if (this.queue) {
      this.queue.enqueue(task);
    } else {
      task();
    }
  }

  private applySnapshotSync(snapshot: ScreenSnapshot): FrameCoverage | undefined {
    const core = this.terminal._core;
    const bufferService = core?._bufferService;
    if (!bufferService) return undefined;

    const target = this.activateScreen(snapshot.active_screen);
    this.ensureViewportRows(target, snapshot.screen_rows);

    const viewportBase = target.ybase;
    for (let row = 0; row < snapshot.screen.length; row++) {
      const lineIndex = viewportBase + row;
      const line =
        target.lines.get(lineIndex) ??
        target.getBlankLine(target.getNullCell());
      this.applyRow(line, snapshot.screen[row]);
      target.lines.set(lineIndex, line);
      // isWrapped is getter-only on xterm 6.x; set via the buffer's setter.
      target.setWrapped(lineIndex, snapshot.screen[row].wrapped);
    }

    target.y = snapshot.cursor.row;
    target.x = snapshot.cursor.column;
    this.applyModes(snapshot.modes);
    this.applyCursorVisibility(snapshot.cursor.visible);
    this.applyTitle(snapshot.title);

    this.markRowsDirty(0, snapshot.screen_rows - 1);
    core._viewport?.queueSync();
    this.terminal.refresh(0, snapshot.screen_rows - 1);

    this.generation = snapshot.generation;
    this.revision = snapshot.revision;
    this.activeScreen = snapshot.active_screen;
    this.rememberFrameState(
      snapshot.modes,
      snapshot.cursor,
      snapshot.screen_rows,
      snapshot.columns,
    );

    return {
      kind: "snapshot",
      cursor: snapshot.cursor,
      lineRange: {
        start: viewportBase,
        end: viewportBase + snapshot.screen_rows - 1,
      },
    };
  }

  private applyDiffSync(diff: ScreenDiff): FrameCoverage | undefined {
    const core = this.terminal._core;
    const bufferService = core?._bufferService;
    if (!bufferService) return undefined;

    const target =
      diff.active_screen === "alternate"
        ? bufferService.buffers.alt
        : bufferService.buffers.normal;
    const viewportBase = target.ybase;

    for (const run of diff.cell_runs) {
      const lineIndex = viewportBase + run.row;
      const line =
        target.lines.get(lineIndex) ??
        target.getBlankLine(target.getNullCell());
      for (let index = 0; index < run.cells.length; index++) {
        const column = run.column + index;
        if (column < line.length) {
          line.setCell(column, createCell(run.cells[index]));
        }
      }
      target.lines.set(lineIndex, line);
      // isWrapped is getter-only on xterm 6.x; set via the buffer's setter.
      target.setWrapped(lineIndex, run.wrapped);
    }

    // The cursor the renderer last drew lives at `target.y`; it must be
    // repainted or its old cell keeps showing a ghost cursor. Read it before
    // overwriting so it can join the repaint range.
    const previousCursorRow = target.y;
    target.y = diff.cursor.row;
    target.x = diff.cursor.column;
    this.applyModes(diff.modes);
    this.applyCursorVisibility(diff.cursor.visible);
    this.applyTitle(diff.title);


    (() => {
      const rows = diff.cell_runs.map((run) => run.row);
      rows.push(previousCursorRow, diff.cursor.row);
      const start = Math.max(Math.min(...rows), 0);
      const end = Math.min(Math.max(...rows), diff.screen_rows - 1);
      if (start <= end) {
        this.markRowsDirty(start, end);
        this.terminal.refresh(start, end);
      }
    })();

    core._viewport?.queueSync();

    this.generation = diff.generation;
    this.revision = diff.revision;
    this.activeScreen = diff.active_screen;
    this.rememberFrameState(
      diff.modes,
      diff.cursor,
      diff.screen_rows,
      diff.columns,
    );

    return {
      kind: "diff",
      cursor: diff.cursor,
      runs: diff.cell_runs.map((run) => ({
        line: viewportBase + run.row,
        column: run.column,
        length: run.cells.length,
      })),
    };
  }

  private rememberFrameState(
    modes: TerminalModes,
    cursor: CursorState,
    screenRows: number,
    columns: number,
  ): void {
    this.lastModes = modes;
    this.lastCursor = cursor;
    this.lastScreenRows = screenRows;
    this.lastColumns = columns;
  }

  private activateScreen(active: ActiveScreen): XtermBuffer {
    const buffers = this.terminal._core?._bufferService?.buffers;
    if (!buffers) throw new Error("xterm buffers unavailable");
    if (active === "alternate") {
      if (buffers.active !== buffers.alt) {
        buffers.activateAltBuffer();
      }
      return buffers.alt;
    }
    if (buffers.active !== buffers.normal) {
      buffers.activateNormalBuffer();
    }
    return buffers.normal;
  }

  private ensureViewportRows(buffer: XtermBuffer, rows: number): void {
    const needed = buffer.ybase + rows;
    // xterm's CircularList.push() trims the oldest line instead of growing
    // once the list hits maxLength, so a capped list (e.g. shrunk by
    // lazyScrollback from stale history metadata) would spin the loop below
    // forever and freeze the page. Grow the cap before pushing.
    if (buffer.lines.maxLength !== undefined && buffer.lines.maxLength < needed) {
      buffer.lines.maxLength = needed;
    }
    while (buffer.lines.length < needed) {
      buffer.lines.push(buffer.getBlankLine(buffer.getNullCell()));
    }
  }

  private applyRow(line: XtermBufferLine, row: HistoryRow): void {
    for (let column = 0; column < row.cells.length; column++) {
      line.setCell(column, createCell(row.cells[column]));
    }

    for (let column = row.cells.length; column < line.length; column++) {
      line.setCell(column, createCell(blankCell()));
    }
  }

  private applyModes(modes: TerminalModes): void {
    const core = this.terminal._core;
    const coreService = core?.coreService;

    if (coreService) {
      coreService.modes.insertMode = modes.insert_mode;
      const dec = coreService.decPrivateModes;
      dec.applicationCursorKeys = modes.application_cursor;
      dec.applicationKeypad = modes.application_keypad;
      dec.bracketdPasteMode = modes.bracketed_paste;
      dec.origin = modes.origin_mode;
      dec.wraparound = modes.warparound;
    }

    const mouseService = core?.mouseStateService;
    if (mouseService) {
      mouseService.activeProtocol = mouseTrackingProtocol(modes.mouse_tracking);
      mouseService.activeEncoding = mouseTrackingEncoding(modes.mouse_encoding);
    }
  }

  private applyCursorVisibility(visible: boolean): void {
    const coreService = this.terminal._core?.coreService;
    if (coreService) {
      coreService.isCursorHidden = !visible;
    }
  }

  private applyTitle(title: string | null): void {
    this.onTitle?.(title);
  }

  private markRowsDirty(start: number, end: number): void {
    const tracker = this.terminal._core?._inputHandler?._dirtyRowTracker;
    tracker?.markRangeDirty(start, end);
  }
}

function mouseTrackingProtocol(tracking: number): string {
  switch (tracking) {
    case 9:
      return "X10";
    case 1000:
      return "VT200";
    case 1002:
      return "DRAG";
    case 1003:
      return "ANY";
    default:
      return "NONE";
  }
}

function mouseTrackingEncoding(encoding: number): string {
  switch (encoding) {
    case 1006:
      return "SGR";
    default:
      return "DEFAULT";
  }
}
