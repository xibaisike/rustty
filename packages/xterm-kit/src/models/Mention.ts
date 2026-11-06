/**
 * MentionModel — prompt `@` token helpers and per-editor query state.
 *
 * Prompt text remains the source of truth for tokens; cell refs carry identity.
 * The model owns query, dismissal, and menu-highlight transitions, plus the
 * pure helpers shared by the prompt editor and its reference chips.
 */
import {
  matchesWorkspacePath,
  sortWorkspaceEntries,
  type WorkspaceEntry,
  type WorkspaceFilePort,
} from "../workspace/fileTree";
import type { CellKind, NotebookSnapshot } from "./NotebookModel";

/** A live `@` query in the prompt: the `@` index, the caret, and typed text. */
export interface MentionQuery {
  start: number;
  end: number;
  query: string;
}

/** Result of accepting a mention: the new text and the caret to restore. */
export interface MentionInsertion {
  text: string;
  caret: number;
  token: string;
}

/** A cell offered by the menu (label is the display label, id is the identity). */
export interface MentionCandidate {
  id: string;
  label: string;
}

/** The snapshot slice the views read (already spread by useNotebook()). */
export type SnapshotFields = Pick<
  NotebookSnapshot,
  | "version"
  | "config"
  | "engines"
  | "cellIds"
  | "cells"
  | "runs"
  | "latestRunByCell"
  | "runHistoryVersion"
  | "unavailableRuns"
>;

export interface MentionSnapshot {
  query: MentionQuery | null;
  activeIndex: number;
  fileRows: MentionFileRow[];
  workspaceError?: string;
}

export interface MentionFileRow {
  type: "file";
  entry: WorkspaceEntry;
  depth: number;
  expanded: boolean;
  loading: boolean;
}

interface DirectoryState {
  status: "loading" | "ready" | "error";
  entries: WorkspaceEntry[];
  error?: string;
}

const EMPTY: MentionSnapshot = {
  query: null,
  activeIndex: 0,
  fileRows: [],
};

/** Per-editor query and menu state. */
export class MentionModel {
  #snapshot = EMPTY;
  #listeners = new Set<() => void>();
  #dismissedStart: number | null = null;
  #directories: Record<string, DirectoryState> = {};
  #expanded: ReadonlySet<string> = new Set();
  #workspace: WorkspaceFilePort | undefined;
  #cwd = "";
  #generation = 0;
  #inFlight = new Set<string>();

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  };

  getSnapshot = (): MentionSnapshot => this.#snapshot;

  #publish(
    query: MentionQuery | null,
    activeIndex: number,
    directories = this.#directories,
    expanded = this.#expanded,
  ): void {
    this.#directories = directories;
    this.#expanded = expanded;
    this.#snapshot = {
      query,
      activeIndex,
      fileRows: this.#buildFileRows(query),
      workspaceError: directories[""]?.error,
    };
    for (const listener of [...this.#listeners]) listener();
  }

  #buildFileRows(query: MentionQuery | null): MentionFileRow[] {
    if (query === null || this.#workspace === undefined) return [];
    const searching = query.query.trim().length > 0;
    const walk = (path: string, depth: number): MentionFileRow[] => {
      const directory = this.#directories[path];
      if (directory === undefined) return [];
      const rows: MentionFileRow[] = [];
      for (const entry of directory.entries) {
        if (entry.kind === "directory") {
          const isExpanded =
            this.#directories[entry.path] !== undefined &&
            (searching || this.#expanded.has(entry.path));
          const selfMatches = matchesWorkspacePath(entry, query.query);
          const children = isExpanded ? walk(entry.path, depth + 1) : [];
          if (!searching || selfMatches || children.length > 0) {
            rows.push({
              type: "file",
              entry,
              depth,
              expanded: isExpanded,
              loading: this.#directories[entry.path]?.status === "loading",
            });
            rows.push(...children);
          }
        } else if (!searching || matchesWorkspacePath(entry, query.query)) {
          rows.push({
            type: "file",
            entry,
            depth,
            expanded: false,
            loading: false,
          });
        }
      }
      return rows;
    };
    return walk("", 0);
  }

  /** Swap the host port or effective workspace and discard stale tree data. */
  configureWorkspace(port: WorkspaceFilePort | undefined, cwd: string): void {
    if (this.#workspace === port && this.#cwd === cwd) return;
    this.#workspace = port;
    this.#cwd = cwd;
    this.#generation += 1;
    this.#inFlight = new Set();
    this.#publish(
      this.#snapshot.query,
      this.#snapshot.activeIndex,
      {},
      new Set(),
    );
  }

  /** Load one directory once; stale responses cannot repopulate another cwd. */
  loadDirectory(path: string): void {
    const port = this.#workspace;
    if (
      port === undefined ||
      this.#inFlight.has(path) ||
      this.#directories[path] !== undefined
    ) {
      return;
    }
    const generation = this.#generation;
    const inFlight = this.#inFlight;
    inFlight.add(path);
    this.#publish(this.#snapshot.query, this.#snapshot.activeIndex, {
      ...this.#directories,
      [path]: { status: "loading", entries: [] },
    });
    void port
      .listDirectory(path, { cwd: this.#cwd })
      .then((entries) => {
        if (generation !== this.#generation) return;
        this.#publish(this.#snapshot.query, this.#snapshot.activeIndex, {
          ...this.#directories,
          [path]: { status: "ready", entries: sortWorkspaceEntries(entries) },
        });
      })
      .catch((error: unknown) => {
        if (generation !== this.#generation) return;
        this.#publish(this.#snapshot.query, this.#snapshot.activeIndex, {
          ...this.#directories,
          [path]: {
            status: "error",
            entries: this.#directories[path]?.entries ?? [],
            error: error instanceof Error ? error.message : String(error),
          },
        });
      })
      .finally(() => {
        inFlight.delete(path);
      });
  }

  toggleDirectory(entry: WorkspaceEntry): void {
    const expanded = new Set(this.#expanded);
    if (expanded.has(entry.path)) {
      expanded.delete(entry.path);
      this.#publish(
        this.#snapshot.query,
        this.#snapshot.activeIndex,
        this.#directories,
        expanded,
      );
      return;
    }
    this.loadDirectory(entry.path);
    expanded.add(entry.path);
    this.#publish(
      this.#snapshot.query,
      this.#snapshot.activeIndex,
      this.#directories,
      expanded,
    );
  }

  #setQuery(query: MentionQuery | null): void {
    const previous = this.#snapshot.query;
    if (
      (previous === null && query === null) ||
      (previous !== null &&
        query !== null &&
        previous.start === query.start &&
        previous.end === query.end &&
        previous.query === query.query)
    ) {
      return;
    }
    const resetHighlight =
      previous === null ||
      query === null ||
      previous.start !== query.start ||
      previous.query !== query.query;
    this.#publish(query, resetHighlight ? 0 : this.#snapshot.activeIndex);
  }

  /** Re-derive the live query after a content or caret change. */
  sync(text: string, caret: number): void {
    const next = findMentionQuery(text, caret);
    if (next === null) {
      this.#dismissedStart = null;
      this.#setQuery(null);
      return;
    }
    if (this.#dismissedStart === next.start) {
      this.#setQuery(null);
      return;
    }
    this.#dismissedStart = null;
    this.#setQuery(next);
  }

  /** Update the live query when the menu search field edits prompt text. */
  setQuery(query: MentionQuery | null): void {
    this.#setQuery(query);
  }

  close(): void {
    this.#dismissedStart = null;
    this.#setQuery(null);
  }

  dismiss(): void {
    this.#dismissedStart = this.#snapshot.query?.start ?? null;
    this.#setQuery(null);
  }

  setActiveIndex(index: number): void {
    const activeIndex = Math.max(0, Math.trunc(index));
    if (activeIndex === this.#snapshot.activeIndex) return;
    this.#snapshot = {
      ...this.#snapshot,
      activeIndex,
    };
    for (const listener of [...this.#listeners]) listener();
  }

  moveActiveIndex(delta: number, rowCount: number): void {
    if (rowCount <= 0) return;
    const base = Math.min(
      Math.max(this.#snapshot.activeIndex, 0),
      rowCount - 1,
    );
    this.setActiveIndex((base + delta + rowCount) % rowCount);
  }
}

/** Rebuild the plain NotebookSnapshot from the hook's spread shape. */
export function snapshotOf(fields: SnapshotFields): NotebookSnapshot {
  return {
    version: fields.version,
    config: fields.config,
    engines: fields.engines,
    cellIds: fields.cellIds,
    cells: fields.cells,
    runs: fields.runs,
    latestRunByCell: fields.latestRunByCell,
    runHistoryVersion: fields.runHistoryVersion,
    unavailableRuns: fields.unavailableRuns,
  };
}

/** Human word for an `@` row's cell kind. */
export function cellKindLabel(kind: CellKind): string {
  switch (kind) {
    case "agent":
      return "chat";
    case "markdown":
      return "text";
    case "xterm":
      return "terminal";
  }
}

const WHITESPACE = /\s/;

function isSpace(char: string | undefined): boolean {
  return char !== undefined && WHITESPACE.test(char);
}

function clampCaret(text: string, caret: number): number {
  if (!Number.isFinite(caret)) return text.length;
  return Math.max(0, Math.min(Math.trunc(caret), text.length));
}

/** The active `@` query at a caret, or null when the menu must stay closed. */
export function findMentionQuery(
  text: string,
  caret: number,
): MentionQuery | null {
  const pos = clampCaret(text, caret);
  if (pos === 0 || text.length === 0) return null;
  const at = text.lastIndexOf("@", pos - 1);
  if (at < 0 || (at > 0 && !isSpace(text[at - 1]))) return null;
  const query = text.slice(at + 1, pos);
  if (WHITESPACE.test(query)) return null;
  return { start: at, end: pos, query };
}

/** Accept a mention by replacing the query span with `@<label> `. */
export function insertMentionToken(
  text: string,
  caret: number,
  label: string,
): MentionInsertion {
  const pos = clampCaret(text, caret);
  const mention = findMentionQuery(text, pos);
  const start = mention === null ? pos : mention.start;
  const token = `@${label}`;
  const trailing = pos < text.length && isSpace(text[pos]) ? "" : " ";
  const next = `${text.slice(0, start)}${token}${trailing}${text.slice(pos)}`;
  return { text: next, caret: start + token.length + trailing.length, token };
}

/** Index of the first whole `@<label>` token in the text, or -1. */
export function findMentionToken(text: string, label: string): number {
  const token = `@${label}`;
  if (token.length === 0) return -1;
  let from = 0;
  while (from <= text.length - token.length) {
    const at = text.indexOf(token, from);
    if (at < 0) return -1;
    const after = at + token.length;
    const atBoundary = at === 0 || isSpace(text[at - 1]);
    const endsToken = after === text.length || isSpace(text[after]);
    if (atBoundary && endsToken) return at;
    from = at + 1;
  }
  return -1;
}

/** Remove the first whole `@<label>` token and fold an adjacent space. */
export function removeToken(text: string, label: string): string {
  const at = findMentionToken(text, label);
  if (at < 0) return text;
  const end = at + label.length + 1;
  const before = text.slice(0, at);
  const after = text.slice(end);
  if (after.startsWith(" ")) {
    const rest = after.slice(1);
    return rest.length === 0 && before.endsWith(" ")
      ? before.slice(0, -1)
      : before + rest;
  }
  if (after.length === 0 && before.endsWith(" ")) return before.slice(0, -1);
  return before + after;
}

/** Keep refs whose current whole-token label still exists in the prompt. */
export function pruneRefs(
  promptText: string,
  refs: readonly string[],
  labelOf: (refId: string) => string | undefined,
): string[] {
  return refs.filter((refId) => {
    const label = labelOf(refId);
    return label === undefined || findMentionToken(promptText, label) >= 0;
  });
}

/** Filter candidates by label or id, case-insensitively, preserving order. */
export function filterMentionCandidates<T extends MentionCandidate>(
  query: string,
  candidates: readonly T[],
): T[] {
  const needle = query.trim().toLowerCase();
  if (needle.length === 0) return [...candidates];
  return candidates.filter(
    (candidate) =>
      candidate.label.toLowerCase().includes(needle) ||
      candidate.id.toLowerCase().includes(needle),
  );
}
