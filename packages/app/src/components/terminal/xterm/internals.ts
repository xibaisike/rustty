import type {} from "@xterm/xterm";
import type { Terminal } from "@xterm/xterm";

export interface XtermCellData {
  content: number;
  combinedData: string;
  fg: number;
  bg: number;
  extended: {
    ext: number;
    underlineStyle: number;
    underlineColor: number;
    urlId: number;
  };
}

export interface XtermBufferLine {
  length: number;
  // Read-only on xterm 6.x (getter over `_isWrapped`); mutate wrapped state
  // via `XtermBuffer.setWrapped` instead — assignments here throw under
  // ESM strict mode at runtime.
  readonly isWrapped: boolean;
  setCell(index: number, cell: XtermCellData): void;
  loadCell(index: number, cell: XtermCellData): XtermCellData;
}

export interface XtermAtrributeData {
  fg: number;
  bg: number;
  extended: unknown;
}

export interface XtermBuffer {
  // Note: `cols`/`rows` are intentionally absent — the real xterm Buffer
  // object does not expose them; they live on the buffer service.
  lines: {
    length: number;
    maxLength?: number;
    get(index: number): XtermBufferLine | undefined;
    set(index: number, line: XtermBufferLine | undefined): void;
    splice(start: number, deleteCount: number, ...items: XtermBufferLine[]): void;
    push(line: XtermBufferLine): void;
  };

  ybase: number;
  ydisp: number;
  y: number;
  x: number;
  scrollTop: number;
  scrollBottom: number;
  getNullCell(attr?: XtermAtrributeData): XtermCellData;
  getBlankLine(attr: XtermCellData, isWrapped?: boolean): XtermBufferLine;
  /**
   * xterm 6.x made `IBufferLine.isWrapped` read-only; wrapped state is set
   * through this row-level setter on the buffer (absolute row index in the
   * buffer's line list, as used by `lines.set`).
   */
  setWrapped(row: number, value: boolean): void;
}

export interface XtermBufferSet {
  active: XtermBuffer;
  normal: XtermBuffer;
  alt: XtermBuffer;
  activateNormalBuffer(): void;
  activateAltBuffer(fillAttr?: XtermAtrributeData): void;
}

export interface XtermCoreService {
  modes: { insertMode: boolean };
  decPrivateModes: {
    applicationCursorKeys: boolean;
    applicationKeypad: boolean;
    bracketdPasteMode: boolean;
    origin: boolean;
    reverseWraparound: boolean;
    sendFocus: boolean;
    wraparound: boolean;
  };
  isCursorHidden: boolean;
  isCursorInitialized: boolean;
}

export interface XtermCoreMouseService {
  activeProtocol: string;
  activeEncoding: string;
}

export interface XtermDirtyRowTracker {
  markRangeDirty(start: number, end: number): void;
  markAllDirty(): void;
  markDirty(row: number): void;
  clearRange(): void;
}

export interface XtermCore {
  _bufferService?: {
    buffer: XtermBuffer;
    buffers: XtermBufferSet;
    cols: number;
    rows: number;
    isUserScrolling: boolean;
  };
  // Note: xterm `CoreTerminal` exposes services without the leading
  // underscore, unlike `_bufferService` below. 6.x renamed the mouse one
  // from `coreMouseService` (5.x) to `mouseStateService`.
  coreService?: XtermCoreService;
  mouseStateService?: XtermCoreMouseService;
  _inputHandler?: {
    _dirtyRowTracker?: XtermDirtyRowTracker;
    getAttrData(): XtermAtrributeData;
  };
  // Note: on xterm 6.x the viewport moved behind a private underscore field
  // and `syncScrollArea()` was replaced by `queueSync()` (vs-base scrollable
  // rewrite). No public `scrollBarWidth` exists anymore either.
  _viewport?: { queueSync(ydisp?: number): void };
  _renderService?: { refreshRows(start: number, end: number): void };
}

export type InternalTerminal = Terminal & { _core?: XtermCore };
