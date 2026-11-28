import type { IMarker, Terminal } from "@xterm/xterm";
import type {
  HistoryMetadata,
  SearchError,
  SearchMatch,
  SearchRequest,
  SearchResults,
} from "./protocol/types";
import type { LazyScrollbackAddon } from "./addons/lazyScrollback";

export interface FindOptions {
  caseSensitive: boolean;
  wholeWord: boolean;
  regex: boolean;
}

export interface FindBarState {
  open: boolean;
  /** Bumps on every open() so the input can ask for focus again. */
  focusRequest: number;
  searching: boolean;
  /** Index into matches, -1 when there is no active match. */
  activeIndex: number;
  /** Uncapped total from the backend; truncated means results stopped early. */
  total: number;
  truncated: boolean;
  error?: "invalid-regex" | "unavailable";
}

const DEFAULT_OPTIONS: FindOptions = {
  caseSensitive: false,
  wholeWord: false,
  regex: false,
};

/** Typing pauses shorter than this coalesce into one backend search. */
export const SEARCH_DEBOUNCE_MS = 650;

const WORD_CHAR = /[\p{L}\p{N}_]/u;

type DecorationRecord = {
  index: number;
  marker: IMarker;
  decoration: { dispose(): void };
};

/**
 * Owns find-in-history state for one terminal surface: query/options,
 * generation-tagged results, decorations of loaded matches, and
 * next/previous jumps (paging unloaded rows in via the lazy-history chain).
 * The controller never talks to React directly; it emits `FindBarState`
 * snapshots and the surface renders them.
 */
export class SearchController {
  private terminal?: Terminal;
  private scrollback?: LazyScrollbackAddon;
  private metadata?: HistoryMetadata;
  private results?: SearchResults;
  private activeIndex = -1;
  private query = "";
  private options: FindOptions = { ...DEFAULT_OPTIONS };
  private nextId = 1;
  private pendingId?: number;
  private searching = false;
  private open_ = false;
  private focusRequest = 0;
  private error?: FindBarState["error"];
  private searchTimer?: ReturnType<typeof setTimeout>;
  private decorations: DecorationRecord[] = [];
  private decorationsRefreshTimer?: ReturnType<typeof setTimeout>;
  /** Monotonic token that cancels in-flight async jumps on any state shift. */
  private jumpSerial = 0;
  /** The sampled warning token, cached against the background it was read
   * under; a theme switch changes that background and re-arms the sample. */
  private warningColor?: { background: string; warning: string };
  private listener?: (state: FindBarState) => void;

  constructor(
    private readonly send: (request: SearchRequest) => void,
    private readonly debounceMs = SEARCH_DEBOUNCE_MS,
  ) {}

  attach(terminal: Terminal, scrollback: LazyScrollbackAddon): void {
    this.terminal = terminal;
    this.scrollback = scrollback;
    scrollback.onPageApplied = () => this.scheduleDecorationRefresh();
    terminal.buffer.onBufferChange(() => this.scheduleDecorationRefresh());
  }

  dispose(): void {
    this.cancelSearchTimer();
    if (this.decorationsRefreshTimer !== undefined) {
      clearTimeout(this.decorationsRefreshTimer);
      this.decorationsRefreshTimer = undefined;
    }
    this.clearDecorations();
    this.results = undefined;
    this.pendingId = undefined;
    this.listener = undefined;
  }

  setListener(listener: (state: FindBarState) => void): void {
    this.listener = listener;
    this.emit();
  }

  get isOpen(): boolean {
    return this.open_;
  }

  open(): void {
    if (this.open_) {
      // Re-opening focuses the input again (Ctrl+F while visible).
      this.focusRequest++;
      this.emit();
      return;
    }
    this.open_ = true;
    this.focusRequest++;
    this.error = undefined;
    this.emit();
  }

  /** Escape path: tear everything down and hand focus back to xterm. */
  close(): void {
    if (!this.open_) return;
    this.open_ = false;
    this.jumpSerial++;
    this.cancelSearchTimer();
    this.clearResults({ clearQuery: false });
    this.emit();
    this.terminal?.focus();
  }

  setQuery(query: string, options: FindOptions): void {
    this.query = query;
    this.options = options;
    if (!this.open_) return;
    this.scheduleSearch();
  }

  setMetadata(metadata: HistoryMetadata): void {
    const generationChanged =
      this.metadata !== undefined &&
      this.metadata.generation !== metadata.generation;
    this.metadata = metadata;
    if (!generationChanged) return;
    // Resize/reset invalidated the rows: stale results die here, and an open
    // find bar re-runs the query against the fresh generation (spec).
    this.jumpSerial++;
    this.clearResults({ clearQuery: false });
    this.emit();
    if (this.open_ && this.query) this.scheduleSearch();
  }

  onHistoryReset(): void {
    // The next HISTORY_META frame arrives right behind this reset with the
    // new layout; clear stale matches/counts immediately.
    this.metadata = undefined;
    this.jumpSerial++;
    this.clearResults({ clearQuery: false });
    this.emit();
  }

  handleResults(results: SearchResults): void {
    const metadata = this.metadata;
    if (
      results.id !== this.pendingId ||
      !metadata ||
      results.generation !== metadata.generation ||
      !this.open_
    ) {
      return; // stale request, stale generation, or bar closed meanwhile
    }
    this.pendingId = undefined;
    this.searching = false;
    this.error = undefined;
    this.results = results;
    this.activeIndex = results.matches.length > 0 ? 0 : -1;
    this.rebuildDecorations();
    this.jumpToActive();
    this.emit();
  }

  handleError(error: SearchError): void {
    if (error.id !== this.pendingId) return;
    this.pendingId = undefined;
    this.searching = false;
    if (error.kind === "invalid-regex") {
      this.results = undefined;
      this.activeIndex = -1;
      this.clearDecorations();
      this.error = "invalid-regex";
    }
    // stale-generation is quiet: the history metadata behind this reply
    // retriggers the query via setMetadata.
    this.emit();
  }

  next(): void {
    this.cycle(1);
  }

  prev(): void {
    this.cycle(-1);
  }

  private cycle(direction: 1 | -1): void {
    const matches = this.results?.matches;
    if (!matches || matches.length === 0) return;
    const len = matches.length;
    this.activeIndex = (this.activeIndex + direction + len) % len;
    this.jumpSerial++;
    this.repaintActive();
    this.jumpToActive();
    this.emit();
  }

  get state(): FindBarState {
    return {
      open: this.open_,
      focusRequest: this.focusRequest,
      searching: this.searching,
      activeIndex: this.activeIndex,
      total: this.results?.total ?? 0,
      truncated: this.results?.truncated ?? false,
      error: this.error,
    };
  }

  private emit(): void {
    this.listener?.(this.state);
  }

  private cancelSearchTimer(): void {
    if (this.searchTimer !== undefined) {
      clearTimeout(this.searchTimer);
      this.searchTimer = undefined;
    }
  }

  private scheduleSearch(): void {
    this.cancelSearchTimer();
    this.searchTimer = setTimeout(() => {
      this.searchTimer = undefined;
      this.runSearch();
    }, this.debounceMs);
  }

  private clearResults(opts: { clearQuery: boolean }): void {
    this.results = undefined;
    this.activeIndex = -1;
    this.searching = false;
    this.pendingId = undefined;
    this.error = undefined;
    if (opts.clearQuery) this.query = "";
    this.jumpSerial++;
    this.clearDecorations();
  }

  private runSearch(): void {
    const metadata = this.metadata;
    this.results = undefined;
    this.activeIndex = -1;
    this.error = undefined;
    this.clearDecorations();
    if (!this.open_ || !this.query) {
      this.searching = false;
      this.emit();
      return;
    }
    if (!metadata) {
      this.searching = false;
      this.error = "unavailable";
      this.emit();
      return;
    }
    this.searching = true;
    const id = this.nextId++;
    this.pendingId = id;
    this.send({
      id,
      generation: metadata.generation,
      query: this.query,
      case_sensitive: this.options.caseSensitive,
      whole_word: this.options.wholeWord,
      regex: this.options.regex,
    });
    this.emit();
  }

  // ---- jumps --------------------------------------------------------------

  private jumpToActive(): void {
    const results = this.results;
    const metadata = this.metadata;
    const index = this.activeIndex;
    if (!results || !metadata || index < 0 || !this.open_) return;
    const match = results.matches[index];
    if (!match) return;
    const [row] = match;

    // Row slid out of the retained range since the search ran (eviction):
    // drop it from the list instead of scrolling somewhere wrong (4.3).
    if (row < metadata.oldest_row || row >= metadata.end_row) {
      this.dropMatch(index);
      return;
    }

    const serial = ++this.jumpSerial;
    const jump = async (): Promise<void> => {
      const wasUnloaded = !this.scrollback?.isRowLoaded(row);
      if (wasUnloaded) {
        const loaded = await this.scrollback?.ensureRow(row);
        if (serial !== this.jumpSerial || !this.stillCurrent(results, index))
          return;
        if (!loaded) {
          this.dropMatch(index);
          return;
        }
      }
      if (!this.options.regex && !this.verifyLoadedMatch(match)) {
        // Eviction renumbered rows inside the retained window: the text at
        // the match coordinate no longer matches the query (literal mode
        // only; regex re-verification would duplicate the engine).
        if (!this.stillCurrent(results, index)) return;
        this.dropMatch(index);
        return;
      }
      if (!this.stillCurrent(results, index)) return;
      // Only rebuild when pages were just inserted — otherwise the results
      // handler's rebuild already painted everything that is loaded.
      if (wasUnloaded) this.rebuildDecorations();
      if (this.metadata) {
        this.terminal?.scrollToLine(row - this.metadata.oldest_row);
      }
    };
    void jump();
  }

  /** Guard for async jumps: same result set, same active index, same generation. */
  private stillCurrent(results: SearchResults, index: number): boolean {
    return this.results === results && this.activeIndex === index;
  }

  /**
   * Literal searches re-verify the match text once the row is loaded, so a
   * coordinate that now holds different content is dropped rather than
   * highlighted over the wrong text. Skipped for regex (client does not
   * replicate the engine).
   */
  private verifyLoadedMatch(match: SearchMatch): boolean {
    const metadata = this.metadata;
    const terminal = this.terminal;
    if (!metadata || !terminal) return false;
    const [row, col, len] = match;
    const line = terminal.buffer.active.getLine(row - metadata.oldest_row);
    if (!line || !this.scrollback?.isRowLoaded(row)) return false;
    const text = line.translateToString(false);
    const segment = text.slice(col, col + len);
    const expected = this.options.caseSensitive
      ? this.query
      : this.query.toLowerCase();
    const actual = this.options.caseSensitive
      ? segment
      : segment.toLowerCase();
    if (actual !== expected) return false;
    if (this.options.wholeWord) {
      const before = text[col - 1];
      const after = text[col + len];
      if ((before && WORD_CHAR.test(before)) || (after && WORD_CHAR.test(after)))
        return false;
    }
    return true;
  }

  private dropMatch(index: number): void {
    const results = this.results;
    if (!results || index < 0 || index >= results.matches.length) return;
    results.matches.splice(index, 1);
    results.total = Math.max(0, Math.min(results.total, results.matches.length));
    this.activeIndex =
      results.matches.length === 0
        ? -1
        : Math.min(index, results.matches.length - 1);
    this.rebuildDecorations();
    this.emit();
  }

  // ---- decorations --------------------------------------------------------

  private scheduleDecorationRefresh(): void {
    if (!this.results) return;
    if (this.decorationsRefreshTimer !== undefined) return;
    this.decorationsRefreshTimer = setTimeout(() => {
      this.decorationsRefreshTimer = undefined;
      this.rebuildDecorations();
    }, 0);
  }

  /** Full rebuild: decorate every match in the loaded buffer region. */
  private rebuildDecorations(): void {
    this.clearDecorations();
    const results = this.results;
    const terminal = this.terminal;
    const metadata = this.metadata;
    const scrollback = this.scrollback;
    if (!results || !terminal || !metadata || !this.open_) return;
    if (scrollback?.isAltScreenActive()) return;
    const buffer = terminal.buffer.active;
    const cursorAbsolute = buffer.baseY + buffer.cursorY;
    for (let index = 0; index < results.matches.length; index++) {
      const match = results.matches[index];
      if (!scrollback?.isRowLoaded(match[0])) continue;
      this.addDecoration(index, match, cursorAbsolute);
    }
  }

  private addDecoration(
    index: number,
    match: SearchMatch,
    cursorAbsolute: number,
  ): void {
    const terminal = this.terminal;
    if (!terminal) return;
    const metadata = this.metadata;
    if (!metadata) return;
    const [row, col, len] = match;
    const line = row - metadata.oldest_row;
    // Markers register relative to the cursor; they track the buffer line
    // through later splices/scrolling, so decorations ride along.
    const marker = terminal.registerMarker(line - cursorAbsolute);
    if (!marker) return;
    const decoration = terminal.registerDecoration({
      marker,
      x: col,
      width: Math.max(1, len),
      layer: "bottom",
      backgroundColor: this.matchColor(index === this.activeIndex),
    });
    if (!decoration) {
      marker.dispose();
      return;
    }
    this.decorations.push({ index, marker, decoration });
    // Disposed markers (line dropped from the buffer) leave danglers behind.
    marker.onDispose(() => {
      this.decorations = this.decorations.filter((d) => d.marker !== marker);
    });
  }

  /**
   * Repaint decoration styling after the active index moved. Active state is
   * only a color toggle and decoration sets stay small, so a full rebuild is
   * the simplest correct repaint (spec: active match visually distinct).
   */
  private repaintActive(): void {
    this.rebuildDecorations();
  }

  private clearDecorations(): void {
    for (const record of this.decorations) {
      record.decoration.dispose();
      if (!record.marker.isDisposed) record.marker.dispose();
    }
    this.decorations = [];
  }

  /**
   * Resolved once from ui-kit status-warning over the terminal background:
   * muted for every match, emphasized for the active one. Decorations need
   * #RRGGBB, so the theme token is sampled through a probe element and
   * blended with the terminal's own background color.
   *
   * The sample is a DOM probe plus a computed-style read — far too costly
   * to repeat for every decoration on every repaint, and navigation
   * rebuilds the whole set on each step. It is cached against the
   * terminal background, which a theme switch moves.
   */
  private matchColor(active: boolean): string {
    const background = this.terminal?.options?.theme?.background ?? "#000000";
    const cached = this.warningColor;
    const warning =
      cached !== undefined && cached.background === background
        ? cached.warning
        : (sampleCssColor("--status-warning") ?? "#c67f13");
    if (cached === undefined || cached.background !== background) {
      this.warningColor = { background, warning };
    }
    return blendHex(background, warning, active ? 0.85 : 0.35);
  }
}

/** Sample a CSS custom property as a resolved "#rrggbb" string, or null. */
function sampleCssColor(name: string): string | null {
  if (typeof document === "undefined" || !document.body) return null;
  const probe = document.createElement("div");
  probe.style.color = `var(${name})`;
  probe.style.display = "none";
  document.body.appendChild(probe);
  const rgb = getComputedStyle(probe).color;
  probe.remove();
  const match = rgb.match(/^rgba?\((\d+),\s*(\d+),\s*(\d+)/);
  if (!match) return null;
  const channels = match.slice(1, 4).map(Number);
  return toHex(channels[0], channels[1], channels[2]);
}

function toHex(r: number, g: number, b: number): string {
  const channel = (value: number) =>
    Math.min(255, Math.max(0, Math.round(value)))
      .toString(16)
      .padStart(2, "0");
  return `#${channel(r)}${channel(g)}${channel(b)}`;
}

function parseHex(color: string): [number, number, number] | null {
  const match = color.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
  if (!match) return null;
  let hex = match[1];
  if (hex.length === 3) {
    hex = hex
      .split("")
      .map((c) => c + c)
      .join("");
  }
  return [
    parseInt(hex.slice(0, 2), 16),
    parseInt(hex.slice(2, 4), 16),
    parseInt(hex.slice(4, 6), 16),
  ];
}

/** fg over bg at the given alpha, as "#rrggbb". */
function blendHex(background: string, foreground: string, alpha: number): string {
  const bg = parseHex(background);
  const fg = parseHex(foreground);
  if (!bg || !fg) return foreground;
  const mix = (bgc: number, fgc: number) => bgc * (1 - alpha) + fgc * alpha;
  return toHex(mix(bg[0], fg[0]), mix(bg[1], fg[1]), mix(bg[2], fg[2]));
}
