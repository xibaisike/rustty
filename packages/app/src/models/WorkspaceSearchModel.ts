/**
 * Workspace search model (add-workspace-content-search, task 3.2 / design D5).
 *
 * Plain class, no React import. Owns every piece of state the search panel
 * needs so the result list survives editor navigation and panel remounts:
 *
 * - mode ("content" default | "filename") plus the intent seams — the
 *   searchIntents pending mode and the searchScope folder intent are consumed
 *   here on construction (panel mount) and on every later notification; a
 *   folder intent always switches into filename mode with the scope prefilled
 *   (the retained "Find in Folder..." behavior);
 * - content mode: query, match-case/whole-word/regex toggles, include/exclude
 *   patterns, a 300 ms debounce, abort-on-requery, cursor pagination that
 *   appends groups, per-file group expansion, and feedback status (idle /
 *   running / ready / error / unavailable);
 * - replace review: the collapsed replace field, per-match and per-file
 *   selection (new results default to all-selected), and per-file outcomes
 *   (replaced with count / conflict with a refresh affordance / error with
 *   message) — outcomes never drop the result list;
 * - filename mode: the carried-over name/scope/include/exclude fields,
 *   filename results with cursor pagination and the partial/error feedback
 *   of the old filename-only panel;
 * - the search.focus focus-request flag: the controller sets it from the
 *   global chord; the mounted panel observes it, focuses its query field,
 *   and clears it.
 *
 * Requests are bounded to one 50-file page per round-trip and every request
 * sequence is token-guarded, so a superseded (or aborted) response can never
 * overwrite a newer page. The endpoint lives in utils/fileApi; the fetchers
 * are injectable so the model stays unit-testable with stubs.
 */
import {
  consumePendingSearchMode,
  type SearchPanelMode,
  subscribeSearchMode,
} from "../files/searchIntents";
import {
  consumePendingSearchScope,
  subscribeSearchScope,
} from "../files/searchScope";
import { activeProjectId } from "../projects/projectsStore";
import {
  type ContentSearchFile,
  type ContentSearchMatch,
  type ContentSearchOptions,
  type ContentSearchPage,
  type FileSearchResult,
  type FileTreeEntry,
  normalizeFileApiPath,
  type ReplaceFileRequest,
  type ReplaceOptions,
  type ReplaceResult,
  replaceWorkspaceContent,
  searchWorkspaceContent,
  searchWorkspaceFiles,
} from "../utils/fileApi";

const SEARCH_PAGE_LIMIT = 50;
const SEARCH_DEBOUNCE_MS = 300;

export type ContentSearchStatus =
  | "idle"
  | "running"
  | "ready"
  | "error"
  | "unavailable";

export type ContentGroupOutcome =
  | { status: "replaced"; count: number }
  | { status: "conflict" }
  | { status: "error"; message: string };

/** One file group of content results. `selected` holds the indices into
 * `matches` the user has kept for replacement (all matches by default). */
export interface ContentGroupState {
  path: string;
  etag: string;
  totalMatches: number;
  truncated: boolean;
  matches: ContentSearchMatch[];
  expanded: boolean;
  selected: readonly number[];
  outcome?: ContentGroupOutcome;
}

/** Filename mode, carried over from the filename-only panel: the request
 * fields plus the response page, cursor, partial flag, and error text. */
export interface FilenameSearchState {
  name: string;
  scope: string;
  include: string;
  exclude: string;
  results: FileTreeEntry[];
  nextCursor?: string;
  partial: boolean;
  error: string;
  running: boolean;
}

export interface WorkspaceSearchSnapshot {
  mode: SearchPanelMode;
  /** Set by the search.focus chord (or a folder-scope intent); the mounted
   * view focuses its query field and clears this. */
  focusRequested: boolean;

  // Content mode.
  contentQuery: string;
  matchCase: boolean;
  wholeWord: boolean;
  regex: boolean;
  contentInclude: string;
  contentExclude: string;
  contentStatus: ContentSearchStatus;
  /** Inline error text (e.g. an invalid regular expression); results stay. */
  contentError: string;
  contentGroups: ContentGroupState[];
  contentComplete: boolean;
  contentNextCursor?: string;
  skippedBinary: number;
  skippedLarge: number;
  contentLoadingMore: boolean;

  // Reviewed replace.
  replaceExpanded: boolean;
  replaceText: string;
  replaceRunning: boolean;

  // Filename mode.
  filename: FilenameSearchState;
}

export type ContentSearcher = (
  query: string,
  opts?: ContentSearchOptions,
) => Promise<ContentSearchPage>;

export type ContentReplacer = (
  files: ReplaceFileRequest[],
  opts?: ReplaceOptions,
) => Promise<ReplaceResult>;

export type FilenameSearcher = (
  name: string,
  path?: string,
  opts?: { limit?: number; cursor?: string; signal?: AbortSignal },
) => Promise<FileSearchResult>;

export interface WorkspaceSearchDeps {
  contentSearcher: ContentSearcher;
  replacer: ContentReplacer;
  filenameSearcher: FilenameSearcher;
}

const isAbortError = (error: unknown): boolean =>
  (error as { name?: string } | null)?.name === "AbortError";

const errorMessage = (error: unknown, fallback: string): string =>
  error instanceof Error ? error.message : fallback;

const errorStatus = (error: unknown): number | undefined =>
  (error as { status?: number } | null)?.status;

/** A fresh group from a server page: expanded, every match selected. */
const newGroup = (file: ContentSearchFile): ContentGroupState => ({
  path: file.path,
  etag: file.etag,
  totalMatches: file.totalMatches,
  truncated: file.truncated,
  matches: file.matches,
  expanded: true,
  selected: file.matches.map((_, index) => index),
});

const initialFilenameState = (): FilenameSearchState => ({
  name: "",
  scope: "",
  include: "",
  exclude: "",
  results: [],
  partial: false,
  error: "",
  running: false,
});

export class WorkspaceSearchModel {
  private readonly listeners = new Set<() => void>();
  private disposers: (() => void)[] = [];
  private snapshot: WorkspaceSearchSnapshot;

  private mode: SearchPanelMode = "content";
  private focusRequested = false;

  private contentQuery = "";
  private matchCase = false;
  private wholeWord = false;
  private regex = false;
  private contentInclude = "";
  private contentExclude = "";
  private contentStatus: ContentSearchStatus = "idle";
  private contentError = "";
  private contentGroups: ContentGroupState[] = [];
  private contentComplete = true;
  private contentNextCursor: string | undefined;
  private skippedBinary = 0;
  private skippedLarge = 0;
  private contentLoadingMore = false;
  private contentDebounce: number | undefined;
  private contentAbort: AbortController | null = null;
  private contentSeq = 0;

  private replaceExpanded = false;
  private replaceText = "";
  private replaceRunning = false;

  private filename: FilenameSearchState = initialFilenameState();
  private filenameDebounce: number | undefined;
  private filenameAbort: AbortController | null = null;
  private filenameSeq = 0;

  constructor(private readonly deps: WorkspaceSearchDeps = defaultDeps()) {
    this.snapshot = this.makeSnapshot();
    // Intent seams (design D5 / D7): consume anything stored while the panel
    // was unmounted, then stay subscribed so a later request switches mode
    // live. Both seams are one-shot — the requester stores a pending value
    // and notifies; the consumer takes and clears it.
    this.applyPendingSearchMode();
    this.applyPendingFolderScope();
    this.disposers = [
      subscribeSearchMode(() => this.applyPendingSearchMode()),
      subscribeSearchScope(() => this.applyPendingFolderScope()),
    ];
  }

  // Arrow class properties: bound, and identical across renders.
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  // Returns the cached reference — same object until state actually changes.
  getSnapshot = (): WorkspaceSearchSnapshot => this.snapshot;

  // ── Mode and focus ────────────────────────────────────────────────────────

  setMode(mode: SearchPanelMode): void {
    if (this.mode === mode) return;
    // Spec: switching modes preserves the query where practical. A non-blank
    // query carries into the incoming mode and re-runs there, so the visible
    // text survives while the clearly-labeled mode makes plain that the
    // results now mean something different; a blank query leaves the
    // incoming mode's own query untouched. A carry that changes nothing
    // re-issues no request.
    const outgoing =
      this.mode === "content" ? this.contentQuery : this.filename.name;
    this.mode = mode;
    if (outgoing.trim()) {
      if (mode === "content" && this.contentQuery !== outgoing) {
        this.contentQuery = outgoing;
        this.scheduleContentSearch();
        return;
      }
      if (mode === "filename" && this.filename.name !== outgoing) {
        this.filename = { ...this.filename, name: outgoing };
        this.scheduleFilenameSearch();
        return;
      }
    }
    this.publish();
  }

  /** Flag the mounted view to focus its query field (search.focus chord). */
  requestQueryFocus(): void {
    if (this.focusRequested) return;
    this.focusRequested = true;
    this.publish();
  }

  clearFocusRequest(): void {
    if (!this.focusRequested) return;
    this.focusRequested = false;
    this.publish();
  }

  // ── Content mode inputs ───────────────────────────────────────────────────

  setContentQuery(query: string): void {
    if (this.contentQuery === query) return;
    this.contentQuery = query;
    this.scheduleContentSearch();
  }

  toggleMatchCase(): void {
    this.matchCase = !this.matchCase;
    this.scheduleContentSearch();
  }

  toggleWholeWord(): void {
    this.wholeWord = !this.wholeWord;
    this.scheduleContentSearch();
  }

  toggleRegex(): void {
    this.regex = !this.regex;
    this.scheduleContentSearch();
  }

  setContentInclude(include: string): void {
    if (this.contentInclude === include) return;
    this.contentInclude = include;
    this.scheduleContentSearch();
  }

  setContentExclude(exclude: string): void {
    if (this.contentExclude === exclude) return;
    this.contentExclude = exclude;
    this.scheduleContentSearch();
  }

  // ── Content mode requests ─────────────────────────────────────────────────

  /**
   * Debounced entry point for every content-mode input change. An empty
   * query issues no request, clears results, and returns to idle; a
   * non-empty query fires after 300 ms.
   */
  private scheduleContentSearch(): void {
    if (this.contentDebounce !== undefined) {
      window.clearTimeout(this.contentDebounce);
      this.contentDebounce = undefined;
    }
    if (!this.contentQuery.trim()) {
      this.contentSeq++;
      this.contentAbort?.abort();
      this.contentAbort = null;
      this.contentStatus = "idle";
      this.contentError = "";
      this.contentGroups = [];
      this.contentComplete = true;
      this.contentNextCursor = undefined;
      this.skippedBinary = 0;
      this.skippedLarge = 0;
      this.contentLoadingMore = false;
      this.replaceExpanded = false;
      this.publish();
      return;
    }
    this.contentDebounce = window.setTimeout(() => {
      this.contentDebounce = undefined;
      this.executeContentSearch();
    }, SEARCH_DEBOUNCE_MS);
    this.publish();
  }

  /** Fire the current filename query immediately (the error retry
   * affordance); a no-op without a name. */
  refreshFilenameSearch(): void {
    if (this.filenameDebounce !== undefined) {
      window.clearTimeout(this.filenameDebounce);
      this.filenameDebounce = undefined;
    }
    if (!this.filename.name.trim()) return;
    this.executeFilenameSearch();
  }

  /** Fire the current query immediately (the conflict refresh affordance). */
  refreshContentSearch(): void {
    if (this.contentDebounce !== undefined) {
      window.clearTimeout(this.contentDebounce);
      this.contentDebounce = undefined;
    }
    if (!this.contentQuery.trim()) return;
    this.executeContentSearch();
  }

  /** A fresh search aborts the previous request, keeps the old groups on
   * screen while running, and collapses the replace review (spec: the field
   * collapses on a new search; new results arrive fully selected). */
  private executeContentSearch(): void {
    const query = this.contentQuery.trim();
    if (!query) return;
    const seq = ++this.contentSeq;
    this.contentAbort?.abort();
    const controller = new AbortController();
    this.contentAbort = controller;
    this.contentStatus = "running";
    this.contentError = "";
    this.contentLoadingMore = false;
    this.replaceExpanded = false;
    this.publish();
    void this.deps
      .contentSearcher(query, this.contentSearchOptions(controller))
      .then((page) => {
        if (seq !== this.contentSeq) return;
        this.contentGroups = page.files.map(newGroup);
        this.contentComplete = page.complete;
        this.contentNextCursor = page.nextCursor;
        this.skippedBinary = page.skippedBinary;
        this.skippedLarge = page.skippedLarge;
        this.contentStatus = "ready";
        this.publish();
      })
      .catch((error) => {
        if (seq !== this.contentSeq || isAbortError(error)) return;
        // Invalid regex and friends: the message renders inline beside the
        // query field and the previous groups stay visible. A 404 means the
        // content endpoint is unavailable and gets its own inline notice.
        if (errorStatus(error) === 404) {
          this.contentStatus = "unavailable";
          this.contentError = "";
        } else {
          this.contentStatus = "error";
          this.contentError = errorMessage(error, "Search failed");
        }
        this.publish();
      });
  }

  /** Append the next page to the current groups; dropped if a fresh search
   * has superseded it in the meantime. */
  loadMoreContent(): void {
    const cursor = this.contentNextCursor;
    const query = this.contentQuery.trim();
    if (
      !cursor ||
      !query ||
      this.contentLoadingMore ||
      this.contentStatus === "running"
    ) {
      return;
    }
    const seq = this.contentSeq;
    const controller = new AbortController();
    this.contentLoadingMore = true;
    this.publish();
    void this.deps
      .contentSearcher(query, {
        ...this.contentSearchOptions(controller),
        cursor,
      })
      .then((page) => {
        if (seq !== this.contentSeq) return;
        this.contentGroups = [
          ...this.contentGroups,
          ...page.files.map(newGroup),
        ];
        this.contentComplete = page.complete;
        this.contentNextCursor = page.nextCursor;
        this.skippedBinary += page.skippedBinary;
        this.skippedLarge += page.skippedLarge;
        this.contentLoadingMore = false;
        this.publish();
      })
      .catch((error) => {
        if (seq !== this.contentSeq || isAbortError(error)) return;
        this.contentLoadingMore = false;
        if (errorStatus(error) === 404) {
          this.contentStatus = "unavailable";
          this.contentError = "";
        } else {
          this.contentStatus = "error";
          this.contentError = errorMessage(error, "Search failed");
        }
        this.publish();
      });
  }

  private contentSearchOptions(
    controller: AbortController,
  ): ContentSearchOptions {
    return {
      matchCase: this.matchCase,
      wholeWord: this.wholeWord,
      regex: this.regex,
      include: this.contentInclude.trim() || undefined,
      exclude: this.contentExclude.trim() || undefined,
      limit: SEARCH_PAGE_LIMIT,
      signal: controller.signal,
    };
  }

  // ── Groups and replace review ─────────────────────────────────────────────

  toggleGroup(path: string): void {
    this.updateGroup(path, (group) => ({
      ...group,
      expanded: !group.expanded,
    }));
  }

  setReplaceExpanded(expanded: boolean): void {
    if (this.replaceExpanded === expanded) return;
    this.replaceExpanded = expanded;
    this.publish();
  }

  setReplaceText(text: string): void {
    if (this.replaceText === text) return;
    this.replaceText = text;
    this.publish();
  }

  toggleMatchSelected(path: string, index: number): void {
    this.updateGroup(path, (group) => ({
      ...group,
      selected: group.selected.includes(index)
        ? group.selected.filter((current) => current !== index)
        : [...group.selected, index],
    }));
  }

  /** The per-file checkbox: every match selected clears the file, anything
   * short of that selects every match in the file. */
  toggleGroupSelected(path: string): void {
    this.updateGroup(path, (group) => ({
      ...group,
      selected:
        group.selected.length === group.matches.length
          ? []
          : group.matches.map((_, index) => index),
    }));
  }

  /** Replace the selected matches of one file group, with its etag. */
  replaceInFile(path: string): void {
    void this.performReplace(path);
  }

  /** One batch across every file that still has a selected match. */
  replaceAll(): void {
    void this.performReplace();
  }

  private collectReplaceTargets(
    onlyPath?: string,
  ): { file: ReplaceFileRequest; edits: number }[] {
    const targets: { file: ReplaceFileRequest; edits: number }[] = [];
    for (const group of this.contentGroups) {
      if (group.outcome) continue;
      if (onlyPath !== undefined && group.path !== onlyPath) continue;
      const edits = group.selected
        .map((index) => group.matches[index])
        .filter((match): match is ContentSearchMatch => match !== undefined)
        .sort((a, b) => b.start - a.start)
        .map((match) => ({
          start: match.start,
          end: match.end,
          replacement: this.replaceText,
        }));
      if (edits.length === 0) continue;
      targets.push({
        file: { path: group.path, etag: group.etag, edits },
        edits: edits.length,
      });
    }
    return targets;
  }

  /** Verified replace (design D4): the query context rides along so the
   * server can expand `$1`/`${name}` for regex searches. The result list is
   * never lost — outcomes land on their groups in place. */
  private async performReplace(onlyPath?: string): Promise<void> {
    if (this.replaceRunning) return;
    const targets = this.collectReplaceTargets(onlyPath);
    if (targets.length === 0) return;
    this.replaceRunning = true;
    this.publish();
    const editsByPath = new Map(
      targets.map((target) => [target.file.path, target.edits]),
    );
    try {
      const { results } = await this.deps.replacer(
        targets.map((target) => target.file),
        {
          query: this.contentQuery.trim(),
          matchCase: this.matchCase,
          wholeWord: this.wholeWord,
          regex: this.regex,
        },
      );
      this.contentGroups = this.contentGroups.map((group) => {
        const result = results.find((entry) => entry.path === group.path);
        if (!result) return group;
        if (result.status === "replaced") {
          return {
            ...group,
            selected: [],
            outcome: {
              status: "replaced",
              count: editsByPath.get(group.path) ?? 0,
            },
          };
        }
        if (result.status === "conflict") {
          return { ...group, outcome: { status: "conflict" } };
        }
        return {
          ...group,
          outcome: { status: "error", message: result.message },
        };
      });
    } catch (error) {
      const message = errorMessage(error, "Replace failed");
      this.contentGroups = this.contentGroups.map((group) =>
        targets.some((target) => target.file.path === group.path)
          ? { ...group, outcome: { status: "error", message } }
          : group,
      );
    }
    this.replaceRunning = false;
    this.publish();
  }

  // ── Filename mode ─────────────────────────────────────────────────────────

  setFilenameName(name: string): void {
    if (this.filename.name === name) return;
    this.filename = { ...this.filename, name };
    this.scheduleFilenameSearch();
  }

  setFilenameScope(scope: string): void {
    if (this.filename.scope === scope) return;
    this.filename = { ...this.filename, scope };
    this.scheduleFilenameSearch();
  }

  // Include/exclude stay client-side filters in filename mode, exactly like
  // the old panel — no re-query.
  setFilenameInclude(include: string): void {
    if (this.filename.include === include) return;
    this.filename = { ...this.filename, include };
    this.publish();
  }

  setFilenameExclude(exclude: string): void {
    if (this.filename.exclude === exclude) return;
    this.filename = { ...this.filename, exclude };
    this.publish();
  }

  /**
   * The old panel's search effect, moved into the model: empty names clear
   * without a request, invalid scopes are rejected with a visible message,
   * anything else debounces 300 ms into a root-scoped or folder-scoped
   * filename search.
   */
  private scheduleFilenameSearch(): void {
    if (this.filenameDebounce !== undefined) {
      window.clearTimeout(this.filenameDebounce);
      this.filenameDebounce = undefined;
    }
    const name = this.filename.name.trim();
    if (!name) {
      this.filenameSeq++;
      this.filenameAbort?.abort();
      this.filenameAbort = null;
      this.filename = {
        ...this.filename,
        results: [],
        nextCursor: undefined,
        partial: false,
        error: "",
        running: false,
      };
      this.publish();
      return;
    }
    try {
      normalizeFileApiPath(this.filename.scope);
    } catch {
      this.filenameSeq++;
      this.filenameAbort?.abort();
      this.filenameAbort = null;
      this.filename = { ...this.filename, error: "Invalid folder scope" };
      this.publish();
      return;
    }
    this.filenameDebounce = window.setTimeout(() => {
      this.filenameDebounce = undefined;
      this.executeFilenameSearch();
    }, SEARCH_DEBOUNCE_MS);
    this.publish();
  }

  private executeFilenameSearch(): void {
    const name = this.filename.name.trim();
    if (!name) return;
    let normalized: string;
    try {
      normalized = normalizeFileApiPath(this.filename.scope);
    } catch {
      return; // the scheduler already published the invalid-scope message
    }
    const seq = ++this.filenameSeq;
    this.filenameAbort?.abort();
    const controller = new AbortController();
    this.filenameAbort = controller;
    this.filename = { ...this.filename, running: true, error: "" };
    this.publish();
    void this.deps
      .filenameSearcher(name, normalized, {
        limit: SEARCH_PAGE_LIMIT,
        signal: controller.signal,
      })
      .then((page) => {
        if (seq !== this.filenameSeq) return;
        this.filename = {
          ...this.filename,
          results: page.files,
          nextCursor: page.nextCursor,
          partial: !page.complete,
          error: "",
          running: false,
        };
        this.publish();
      })
      .catch((error) => {
        if (seq !== this.filenameSeq || isAbortError(error)) return;
        this.filename = {
          ...this.filename,
          running: false,
          error:
            errorStatus(error) === 404
              ? "Search unavailable"
              : errorMessage(error, "Search failed"),
        };
        this.publish();
      });
  }

  loadMoreFilename(): void {
    const cursor = this.filename.nextCursor;
    const name = this.filename.name.trim();
    if (!cursor || !name || this.filename.running) return;
    let normalized: string;
    try {
      normalized = normalizeFileApiPath(this.filename.scope);
    } catch {
      return;
    }
    void this.deps
      .filenameSearcher(name, normalized, {
        cursor,
        limit: SEARCH_PAGE_LIMIT,
      })
      .then((page) => {
        this.filename = {
          ...this.filename,
          results: [...this.filename.results, ...page.files],
          nextCursor: page.nextCursor,
          partial: !page.complete,
        };
        this.publish();
      })
      // Pagination errors keep the loaded page and its message state.
      .catch(() => {});
  }

  // ── Intent seams ──────────────────────────────────────────────────────────

  private applyPendingSearchMode(): void {
    const mode = consumePendingSearchMode();
    if (mode !== null) this.setMode(mode);
  }

  private applyPendingFolderScope(): void {
    const scope = consumePendingSearchScope();
    if (scope === null) return;
    this.mode = "filename";
    this.filename = { ...this.filename, scope };
    // The intent is a handoff to a (re)opened panel: focus the name field
    // through the same deferred focus the chord uses.
    this.focusRequested = true;
    this.scheduleFilenameSearch();
  }

  // ── Lifecycle ─────────────────────────────────────────────────────────────

  /** Unsubscribe the seams, cancel debounces, and abort in-flight requests. */
  dispose(): void {
    for (const disposer of this.disposers) disposer();
    this.disposers = [];
    if (this.contentDebounce !== undefined) {
      window.clearTimeout(this.contentDebounce);
      this.contentDebounce = undefined;
    }
    if (this.filenameDebounce !== undefined) {
      window.clearTimeout(this.filenameDebounce);
      this.filenameDebounce = undefined;
    }
    this.contentSeq++;
    this.filenameSeq++;
    this.contentAbort?.abort();
    this.filenameAbort?.abort();
    this.contentAbort = null;
    this.filenameAbort = null;
  }

  private updateGroup(
    path: string,
    updater: (group: ContentGroupState) => ContentGroupState,
  ): void {
    this.contentGroups = this.contentGroups.map((group) =>
      group.path === path ? updater(group) : group,
    );
    this.publish();
  }

  private makeSnapshot(): WorkspaceSearchSnapshot {
    return {
      mode: this.mode,
      focusRequested: this.focusRequested,
      contentQuery: this.contentQuery,
      matchCase: this.matchCase,
      wholeWord: this.wholeWord,
      regex: this.regex,
      contentInclude: this.contentInclude,
      contentExclude: this.contentExclude,
      contentStatus: this.contentStatus,
      contentError: this.contentError,
      contentGroups: this.contentGroups,
      contentComplete: this.contentComplete,
      contentNextCursor: this.contentNextCursor,
      skippedBinary: this.skippedBinary,
      skippedLarge: this.skippedLarge,
      contentLoadingMore: this.contentLoadingMore,
      replaceExpanded: this.replaceExpanded,
      replaceText: this.replaceText,
      replaceRunning: this.replaceRunning,
      filename: this.filename,
    };
  }

  private publish(): void {
    this.snapshot = this.makeSnapshot();
    for (const listener of this.listeners) listener();
  }
}

/**
 * The default fetchers: the workspace file API, addressed at the project the
 * user made active. The project is read per request, so a switch takes
 * effect on the next search without the model being rebuilt.
 */
const defaultDeps = (): WorkspaceSearchDeps => ({
  contentSearcher: (query, opts) =>
    searchWorkspaceContent(activeProjectId(), query, opts),
  replacer: (files, opts) =>
    replaceWorkspaceContent(activeProjectId(), files, opts),
  filenameSearcher: (name, path, opts) =>
    searchWorkspaceFiles(activeProjectId(), name, path, opts),
});
