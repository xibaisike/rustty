/**
 * CommandPaletteModel (add-workspace-content-search, design D7 + spec
 * sections 5.2–5.4) — owns the palette's open state, query, result list,
 * highlight, and the filename-fallback search lifecycle. Imports nothing
 * from React and hardcodes no behavior caller code must vary: the search
 * client, the file opener, and the recents reader are injected at the
 * composition root (CommandPaletteController), keeping the model unit-testable
 * with stubs like TreeModel's injected loader.
 *
 * Focus policy (spec: "Palette entry and dismissal"): dismissed without an
 * action (Escape or outside pointer) restores focus to the element captured
 * at open; activating an entry does NOT restore — the command itself moved
 * focus (a panel, the editor, the dialog). The model holds the restore
 * target; the actual `.focus()` happens here at dismiss time, guarded by
 * connectedness so an element removed since open is skipped silently.
 */

import { matchCommands } from "../commands/registry";
import { FileApiError, type FileSearchResult } from "../utils/fileApi";

export const PALETTE_HINT_MESSAGE =
  "Type > to run a command. Type a name to find files.";

/** How long typed input settles before the filename endpoint is queried. */
export const PALETTE_QUERY_DEBOUNCE_MS = 300;

export type PaletteEntryKind = "command" | "file" | "recent";

export interface PaletteEntry {
  /** Stable identity within the current result list. */
  id: string;
  kind: PaletteEntryKind;
  /** Display text: command title or workspace-relative file path. */
  label: string;
  /** Activation behavior (run the command / open the file). */
  run: () => void;
}

export interface CommandPaletteSnapshot {
  isOpen: boolean;
  query: string;
  entries: readonly PaletteEntry[];
  /**
   * Index of the highlighted entry, or -1 when there is none. Navigation
   * clamps at the ends; the highlight resets to 0 on every result change.
   */
  highlight: number;
  /**
   * Feedback line for the results area: usage hints, an empty-state, or an
   * error/unavailable notice. `null` while results speak for themselves.
   */
  message: string | null;
  /** A filename search is pending (debouncing or in flight). */
  searching: boolean;
}

type SearchFiles = (
  name: string,
  path: string,
  opts: { limit: number; signal: AbortSignal },
) => Promise<FileSearchResult>;

export interface CommandPaletteDeps {
  searchFiles: SearchFiles;
  openFile: (path: string) => void;
  /** Recently opened workspace paths from existing state (editor tabs). */
  listRecents: () => string[];
}

export class CommandPaletteModel {
  private readonly listeners = new Set<() => void>();
  private snapshot: CommandPaletteSnapshot;
  private isOpen = false;
  private query = "";
  private entries: readonly PaletteEntry[] = [];
  private highlight = -1;
  private message: string | null = null;
  private searching = false;
  private restoreFocus: Element | null = null;

  private debounceTimer: ReturnType<typeof setTimeout> | null = null;
  private searchController: AbortController | null = null;
  /**
   * Monotonic token: a resolution whose token is not current is stale
   * (superseded by a newer query or by close) and is dropped. Covers stubs
   * that ignore the abort signal.
   */
  private requestToken = 0;

  constructor(private readonly deps: CommandPaletteDeps) {
    this.snapshot = this.makeSnapshot();
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  // Returns the cached reference — same object until state actually changes.
  getSnapshot = (): CommandPaletteSnapshot => this.snapshot;

  /** Element focus returns to on a no-action dismissal. */
  getRestoreTarget(): Element | null {
    return this.restoreFocus;
  }

  /**
   * Open stateless: every opening resets the query and results and shows
   * the hints plus whatever recents existing state offers.
   */
  open(restoreFocus: Element | null = null): void {
    this.cancelSearch();
    this.isOpen = true;
    this.restoreFocus = restoreFocus;
    this.query = "";
    this.showRecentFiles();
  }

  /**
   * Dismissal without action (Escape, outside pointer): close and restore
   * the previously focused element. Closing an already-closed palette is a
   * no-op so stray Escapes never steal or shuffle focus.
   */
  dismiss(): void {
    if (!this.isOpen) return;
    this.close();
    const target = this.restoreFocus;
    this.restoreFocus = null;
    if (
      target instanceof HTMLElement &&
      target.isConnected &&
      this.isActiveElementInside(target) === false
    ) {
      target.focus();
    }
  }

  /**
   * Close without a focus decision — for activated entries, whose command
   * or file moved focus itself. The restore target is dropped.
   */
  close(): void {
    if (!this.isOpen) return;
    this.cancelSearch();
    this.isOpen = false;
    this.publish();
  }

  /** Run `entry` and close. Never restores focus (see the file header). */
  activate(entry: PaletteEntry): void {
    this.close();
    this.restoreFocus = null;
    entry.run();
  }

  /** Enter: activate the highlighted entry, exactly like a pointer click. */
  activateHighlighted(): void {
    const entry = this.entries[this.highlight];
    if (!entry) return;
    this.activate(entry);
  }

  /** Move the highlight by `delta`, clamped at the ends. */
  moveHighlight(delta: number): void {
    if (this.entries.length === 0) return;
    const next = this.highlight + delta;
    const clamped = Math.max(0, Math.min(this.entries.length - 1, next));
    if (clamped === this.highlight) return;
    this.highlight = clamped;
    this.publish();
  }

  /** Highlight a specific row (pointer hover reporting). */
  setHighlight(index: number): void {
    if (index < 0 || index >= this.entries.length) return;
    if (index === this.highlight) return;
    this.highlight = index;
    this.publish();
  }

  setQuery(query: string): void {
    if (!this.isOpen || query === this.query) return;
    this.cancelSearch();
    this.query = query;
    if (query.startsWith(">")) {
      this.showCommandMatches(query.slice(1));
    } else if (query.length === 0) {
      this.showRecentFiles();
    } else {
      this.scheduleFileSearch(query);
    }
  }

  /** Cancel timers and an in-flight search (test seams drop the model). */
  dispose(): void {
    this.cancelSearch();
    this.listeners.clear();
  }

  // ─── Modes ─────────────────────────────────────────────────────────────────

  private showRecentFiles(): void {
    const opener = this.deps.openFile;
    this.entries = this.deps.listRecents().map((path) => ({
      id: `recent:${path}`,
      kind: "recent" as const,
      label: path,
      run: () => opener(path),
    }));
    this.message = PALETTE_HINT_MESSAGE;
    this.searching = false;
    this.highlight = this.entries.length > 0 ? 0 : -1;
    this.publish();
  }

  private showCommandMatches(needle: string): void {
    this.entries = matchCommands(needle).map((command) => ({
      id: `command:${command.id}`,
      kind: "command" as const,
      label: command.title,
      run: () => command.run(),
    }));
    // Explicit empty state — never leave stale results under a dead query.
    this.message =
      this.entries.length === 0
        ? `No commands match "${needle.trim()}".`
        : null;
    this.searching = false;
    this.highlight = this.entries.length > 0 ? 0 : -1;
    this.publish();
  }

  private scheduleFileSearch(query: string): void {
    // Never show stale results under a query that has no answer yet.
    this.entries = [];
    this.highlight = -1;
    this.message = null;
    this.searching = true;
    this.publish();
    const token = ++this.requestToken;
    this.debounceTimer = setTimeout(() => {
      this.debounceTimer = null;
      void this.runFileSearch(query, token);
    }, PALETTE_QUERY_DEBOUNCE_MS);
  }

  private async runFileSearch(query: string, token: number): Promise<void> {
    const controller = new AbortController();
    this.searchController = controller;
    try {
      const result = await this.deps.searchFiles(query, "", {
        limit: 50,
        signal: controller.signal,
      });
      if (this.requestToken !== token) return; // superseded while in flight
      const opener = this.deps.openFile;
      this.entries = result.files.map((file) => ({
        id: `file:${file.path}`,
        kind: "file" as const,
        label: file.path,
        run: () => opener(file.path),
      }));
      this.message =
        this.entries.length === 0 ? `No files match "${query}".` : null;
      this.searching = false;
      this.highlight = this.entries.length > 0 ? 0 : -1;
      this.publish();
    } catch (error) {
      if (this.requestToken !== token) return;
      if (controller.signal.aborted) return;
      this.entries = [];
      this.highlight = -1;
      // A 404 means the filename endpoint is not served by this server:
      // say so inline and keep the palette open for a different query.
      this.message =
        error instanceof FileApiError && error.status === 404
          ? "File search is unavailable in this workspace."
          : `Search failed. ${error instanceof Error ? error.message : ""}`;
      this.searching = false;
      this.publish();
    } finally {
      if (this.searchController === controller) this.searchController = null;
    }
  }

  private cancelSearch(): void {
    this.requestToken += 1;
    if (this.debounceTimer !== null) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
    this.searchController?.abort();
    this.searchController = null;
    this.searching = false;
  }

  private isActiveElementInside(target: Element): boolean {
    return (
      typeof document !== "undefined" && target.contains(document.activeElement)
    );
  }

  private makeSnapshot(): CommandPaletteSnapshot {
    return {
      isOpen: this.isOpen,
      query: this.query,
      entries: this.entries,
      highlight: this.highlight,
      message: this.message,
      searching: this.searching,
    };
  }

  private publish(): void {
    this.snapshot = this.makeSnapshot();
    for (const listener of this.listeners) listener();
  }
}
