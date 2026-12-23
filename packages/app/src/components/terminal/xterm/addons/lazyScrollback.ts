import type { IDisposable, ITerminalAddon, Terminal } from "@xterm/xterm";
import type {
  HistoryMetadata,
  HistoryPage,
  HistoryRequest,
  HistoryCell,
} from "../protocol/types";
import { HISTORY_PAGE_LIMIT } from "../protocol";
import { encodeColor } from "../protocol";
import { createCell } from "../../cell";
import type { RenderQueue } from "../../renderQueue";

type HistoryRequestCallback = (request: HistoryRequest) => void;

type InternalBuffer = {
  cols: number;
  lines: {
    length: number;
    maxLength?: number;
    get(index: number): any;
    splice(start: number, deleteCount: number, ...items: any[]): void;
  };
  ybase: number;
  ydisp: number;
  y: number;
  x: number;
  getNullCell(attr?: any): any;
  getBlankLine(attr: any, isWrapped?: boolean): any;
};

type InternalTerminal = Terminal & {
  _core?: {
    _bufferService?: {
      /** The *active* buffer — never use this for history bookkeeping. */
      buffer: InternalBuffer;
      buffers?: {
        normal: InternalBuffer;
        alt: InternalBuffer;
        active: InternalBuffer;
      };
    };
    // xterm 6.x: viewport went private (`_viewport`) and `syncScrollArea()`
    // became `queueSync()` under the vs-base scrollable rewrite.
    _viewport?: { queueSync(ydisp?: number): void };
  };
};

export class LazyScrollbackAddon implements ITerminalAddon {
  private terminal!: InternalTerminal;
  private disposable?: IDisposable;
  private viewportDisposable?: IDisposable;
  private scrollCheckFrame?: number;
  private requestCallback?: HistoryRequestCallback;
  private metadata?: HistoryMetadata;
  private loadedStart = 0;
  private pendingBefore?: number;
  /** Single-flight target-row loader used by jump-to-match (find bar). */
  private ensureResolver?: (loaded: boolean) => void;
  private ensureTarget = 0;
  /** Fired after a history page is applied (find bar refreshes decorations). */
  public onPageApplied?: () => void;
  private queue?: RenderQueue;
  private cellDiff: boolean;
  private lastRelativeScreenStart?: number;
  private savedViewport?: { generation: number; ydisp: number; ybase: number };

  constructor(
    requestCallback?: HistoryRequestCallback,
    queue?: RenderQueue,
    cellDiff = false,
  ) {
    this.requestCallback = requestCallback;
    this.queue = queue;
    this.cellDiff = cellDiff;
  }

  activate(terminal: Terminal): void {
    this.terminal = terminal as InternalTerminal;
    const scroll = terminal.onScroll((viewportY) => {
      this.checkViewport(viewportY);
    });

    this.disposable = {
      dispose: () => {
        scroll.dispose();
      },
    };
  }

  dispose(): void {
    this.disposable?.dispose();
    this.viewportDisposable?.dispose();
    if (this.scrollCheckFrame !== undefined)
      cancelAnimationFrame(this.scrollCheckFrame);
    this.disposable = undefined;
    this.viewportDisposable = undefined;
    this.scrollCheckFrame = undefined;
    this.metadata = undefined;
    this.pendingBefore = undefined;
  }

  setRequestCallback(callback: HistoryRequestCallback): void {
    this.requestCallback = callback;
  }

  /** Rows at or above loadedStart are present in the buffer (pages insert
   *  contiguously upward; placeholders only exist below it). */
  public isRowLoaded(row: number): boolean {
    return (
      this.metadata !== undefined &&
      row >= this.loadedStart &&
      row < this.metadata.end_row
    );
  }

  public isAltScreenActive(): boolean {
    return this.isAltActive();
  }

  /** Oldest display row currently materialized in the buffer (absolute). */
  public get loadedStartRow(): number {
    return this.loadedStart;
  }

  /**
   * Page backward until `row` is present in the buffer, resolving true; the
   * promise resolves false when the row left the retained range, the
   * generation advanced, a page failed, or a newer ensureRow supersedes this
   * one. Requests reuse the regular contiguous paging chain, so they never
   * race or duplicate the scroll-driven loader (single pending page per
   * boundary).
   */
  public ensureRow(row: number): Promise<boolean> {
    const metadata = this.metadata;
    if (
      !metadata ||
      row < metadata.oldest_row ||
      row >= metadata.end_row ||
      this.isAltActive()
    ) {
      return Promise.resolve(false);
    }
    if (row >= this.loadedStart) return Promise.resolve(true);
    return new Promise((resolve) => {
      this.settleEnsure(false); // single-flight: supersede any older request
      this.ensureResolver = resolve;
      this.ensureTarget = row;
      this.requestOlderPage();
    });
  }

  private settleEnsure(loaded: boolean): void {
    const resolver = this.ensureResolver;
    this.ensureResolver = undefined;
    resolver?.(loaded);
  }

  private pumpEnsure(): void {
    if (!this.ensureResolver) return;
    const metadata = this.metadata;
    if (!metadata || this.ensureTarget < metadata.oldest_row) {
      this.settleEnsure(false); // retained range moved past the target
      return;
    }
    if (this.loadedStart <= this.ensureTarget) {
      this.settleEnsure(true);
      return;
    }
    this.requestOlderPage();
  }

  /**
   * Snapshot the normal buffer's scroll position before a reconnect wipes
   * it (Terminal.reset recreates the buffer). The next fresh-generation
   * setMetadata restores the position when the server replays metadata for
   * the same generation, so reconnecting does not dump a user who was
   * reading history back at the bottom.
   */
  captureViewportPosition(): void {
    const generation = this.metadata?.generation;
    const buffer = this.normalBuffer();
    this.savedViewport =
      generation !== undefined && buffer
        ? { generation, ydisp: buffer.ydisp, ybase: buffer.ybase }
        : undefined;
  }

  /**
   * History lives in the normal buffer only; the alternate buffer has no
   * scrollback. Paging into `_bufferService.buffer` (the *active* buffer)
   * would splice history rows into a live full-screen app and corrupt its
   * rendering — e.g. when a page requested during the reconnect handshake
   * lands after the snapshot switched to the alternate screen.
   */
  private normalBuffer(): InternalBuffer | undefined {
    const service = this.terminal._core?._bufferService;
    return service?.buffers?.normal ?? service?.buffer;
  }

  private isAltActive(): boolean {
    const buffers = this.terminal._core?._bufferService?.buffers;
    if (!buffers) return false;
    return buffers.active === buffers.alt;
  }

  setMetadata(metadata: HistoryMetadata): void {
    const previousMetadata = this.metadata;
    this.metadata = metadata;
    const buffer = this.normalBuffer();
    if (!buffer) return;
    const retainedRows = Math.max(0, metadata.end_row - metadata.oldest_row);
    const relativeScreenStart = Math.max(
      0,
      metadata.screen_start - metadata.oldest_row,
    );

    if (previousMetadata?.generation === metadata.generation) {
      const previousRelative = this.lastRelativeScreenStart;
      const delta =
        previousRelative === undefined
          ? 0
          : relativeScreenStart - previousRelative;
      // xterm's CircularList requires `length <= maxLength`. Capping below
      // the current length rebuilds the backing array (dropping every row
      // past the cap) and makes the splice below collapse all slots onto a
      // single line object, which then paints one row on every screen row.
      buffer.lines.maxLength = Math.max(
        retainedRows,
        this.terminal.rows,
        buffer.lines.length + Math.max(delta, 0),
      );
      if (metadata.screen_start < this.loadedStart) {
        this.loadedStart = metadata.screen_start;
        this.pendingBefore = undefined;
      }

      if (this.cellDiff) {
        if (previousRelative !== undefined) {
          if (delta > 0) {
            const placeholders = Array.from({ length: delta }, () =>
              buffer.getBlankLine(buffer.getNullCell()),
            );
            buffer.lines.splice(buffer.ybase, 0, ...placeholders);
            buffer.ybase += delta;
            buffer.ydisp += delta;
            this.loadedStart = metadata.screen_start;
          } else if (delta < 0) {
            const remove = Math.min(-delta, buffer.ybase);
            if (remove > 0) {
              buffer.lines.splice(0, remove);
              buffer.ybase -= remove;
              buffer.ydisp = Math.max(0, buffer.ydisp - remove);
            }
            this.loadedStart = metadata.screen_start;
          }
        }
      }
      this.lastRelativeScreenStart = relativeScreenStart;
      return;
    }

    this.loadedStart = metadata.screen_start;
    this.pendingBefore = undefined;
    this.lastRelativeScreenStart = relativeScreenStart;
    this.settleEnsure(false); // a new generation restarts the paging chain
    this.attachViewportListener();

    const historyRows = Math.max(
      0,
      metadata.screen_start - metadata.oldest_row,
    );
    this.terminal.options.scrollback = Math.max(
      this.terminal.options.scrollback ?? 0,
      historyRows,
    );
    // A reconnect replays the same generation's metadata into the wiped
    // buffer; placeholder rows land at generation-local coordinates, so the
    // pre-reset ydisp indexes the same rows again. Restore it unless the
    // user was following live output (at the bottom) — that case keeps
    // following the tail, per the history design.
    const saved = this.savedViewport;
    this.savedViewport = undefined;
    const restore =
      saved !== undefined &&
      saved.generation === metadata.generation &&
      saved.ydisp < saved.ybase;
    if (buffer.lines) {
      buffer.lines.maxLength = Math.max(
        retainedRows,
        this.terminal.rows,
        buffer.lines.length + historyRows,
      );
      const placeholders = Array.from({ length: historyRows }, () =>
        buffer.getBlankLine(buffer.getNullCell()),
      );
      if (placeholders.length > 0) {
        buffer.lines.splice(0, 0, ...placeholders);
        buffer.ybase = historyRows;
        buffer.ydisp = restore
          ? Math.min(saved.ydisp, historyRows)
          : historyRows;
        buffer.y = 0;
        buffer.x = 0;
        // xterm 6.x: `queueSync()` updates the scrollable's dimensions and
        // repositions it on mismatch, and is the only safe ordering here —
        // an explicit `_viewport.scrollToLine()` this early clamps against
        // the stale scroll height and the event chain clamps ydisp to 0.
        this.terminal._core?._viewport?.queueSync();
        if (!restore) {
          this.terminal.scrollToBottom();
        } else {
          this.terminal.refresh(0, this.terminal.rows - 1);
          // No scroll event follows a same-pixels restore, so nothing would
          // start paging; kick the chain or the restored view stays on
          // blank placeholders.
          this.checkViewport(buffer.ydisp);
        }
      }
    }
  }

  reset(): void {
    this.metadata = undefined;
    this.loadedStart = 0;
    this.pendingBefore = undefined;
    this.lastRelativeScreenStart = undefined;
    this.settleEnsure(false);
    if (this.scrollCheckFrame !== undefined)
      cancelAnimationFrame(this.scrollCheckFrame);
    this.scrollCheckFrame = undefined;
  }

  applyPage(page: HistoryPage): void {
    const run = () => this.applyPageSync(page);
    if (this.queue) {
      this.queue.enqueue(run);
    } else {
      run();
    }
  }

  applyPageSync(page: HistoryPage): void {
    const metadata = this.metadata;
    if (!metadata || page.generation !== metadata.generation) return;
    if (
      this.pendingBefore !== page.end ||
      page.end !== this.loadedStart ||
      page.start >= page.end
    )
      return;

    const core = this.terminal._core;
    const buffer = this.normalBuffer();
    if (!buffer) return;

    const lines = page.rows.map((row) =>
      this.createLine(row.cells, row.wrapped, buffer),
    );
    buffer.lines.splice(page.start, lines.length, ...lines);
    core?._viewport?.queueSync();
    this.terminal.refresh(0, this.terminal.rows - 1);
    this.loadedStart = page.start;
    this.pendingBefore = undefined;
    this.onPageApplied?.();
    this.pumpEnsure();
    // Keep paging while the viewport sits inside the unloaded placeholder
    // region. Scroll events only arrive on user input, so without this a
    // viewport restored to deep history (post-reconnect) would sit on blank
    // placeholders until the user wiggles the wheel.
    this.checkViewport(this.terminal.buffer.active.viewportY);
  }

  failPage(): void {
    this.pendingBefore = undefined;
    this.settleEnsure(false);
  }
  private attachViewportListener(): void {
    if (this.viewportDisposable) return;
    const viewport = this.terminal.element?.querySelector(".xterm-viewport");
    if (!viewport) return;

    const listener = () => {
      if (this.scrollCheckFrame !== undefined) return;
      this.scrollCheckFrame = requestAnimationFrame(() => {
        this.scrollCheckFrame = undefined;
        this.checkViewport(this.terminal.buffer.active.viewportY);
      });
    };
    viewport.addEventListener("scroll", listener, { passive: true });
    this.viewportDisposable = {
      dispose: () => viewport.removeEventListener("scroll", listener),
    };
  }

  private checkViewport(viewportY: number): void {
    const metadata = this.metadata;
    if (!metadata) return;
    // While the alternate screen is active the viewport has no scrollback,
    // so viewportY (pinned at 0) says nothing about the normal buffer's
    // scroll position. Paging here would needlessly pull the whole history.
    if (this.isAltActive()) return;

    const loadedBoundary = Math.max(0, this.loadedStart - metadata.oldest_row);
    const threshold = loadedBoundary + Math.max(2, this.terminal.rows);
    if (viewportY <= threshold) this.requestOlderPage();
  }

  private requestOlderPage(): void {
    const metadata = this.metadata;
    if (
      !metadata ||
      !this.requestCallback ||
      this.loadedStart <= metadata.oldest_row
    )
      return;
    if (this.pendingBefore === this.loadedStart) return;
    this.pendingBefore = this.loadedStart;
    this.requestCallback({
      generation: metadata.generation,
      before: this.loadedStart,
      limit: HISTORY_PAGE_LIMIT,
    });
  }

  private createLine(cells: HistoryCell[], wrapped: boolean, buffer: any): any {
    const line = buffer.getBlankLine(buffer.getNullCell(), wrapped);
    for (let index = 0; index < Math.min(cells.length, line.length); index++) {
      const cell = cells[index];
      line.setCell(index, createCell(cell));
    }
    return line;
  }
}
