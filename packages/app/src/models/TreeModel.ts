import { activeProjectId } from "../projects/projectsStore";
import {
  type FileTreeEntry,
  type FileTreePage,
  fetchFileTree,
  normalizeFileApiPath,
  type WatchEvent,
} from "../utils/fileApi";

export interface DirectoryState {
  entries: FileTreeEntry[];
  nextCursor?: string;
  error?: Error;
  stale: boolean;
  loading: boolean;
}

export interface TreeSnapshot {
  directories: ReadonlyMap<string, DirectoryState>;
  expanded: ReadonlySet<string>;
  selected: string | null;
}

export type TreeLoader = (
  path: string,
  opts?: { cursor?: string; signal?: AbortSignal },
) => Promise<FileTreePage>;

/**
 * The default loader: the workspace file API, addressed at the project the
 * user made active. The project is read per request, so a switch takes
 * effect on the next load without the model being rebuilt.
 */
const defaultLoader: TreeLoader = (path, opts) =>
  fetchFileTree(activeProjectId(), path, opts);

const rootState = (): DirectoryState => ({
  entries: [],
  stale: false,
  loading: false,
});

const parentDirectory = (path: string): string => {
  const normalized = normalizeFileApiPath(path);
  const slash = normalized.lastIndexOf("/");
  return slash < 0 ? "" : normalized.slice(0, slash);
};

/**
 * Model — owns the file-tree state, runs requests, merges results.
 * Imports nothing from React and hardcodes no URL (the loader is injected).
 */
export class TreeModel {
  private readonly listeners = new Set<() => void>();
  private readonly directories = new Map<string, DirectoryState>();
  private readonly expanded = new Set<string>();
  private selected: string | null = null;
  private snapshot: TreeSnapshot;

  constructor(private readonly loader: TreeLoader = defaultLoader) {
    this.snapshot = this.makeSnapshot();
  }

  // Arrow class properties: bound, and identical across renders.
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  // Returns the cached reference — same object until state actually changes.
  getSnapshot = (): TreeSnapshot => this.snapshot;

  getDirectory(path: string) {
    return this.directories.get(normalizeFileApiPath(path));
  }

  async load(
    path = "",
    options?: { force?: boolean; signal?: AbortSignal },
  ): Promise<void> {
    const normalized = normalizeFileApiPath(path);
    const current = this.directories.get(normalized);
    if (current?.loading || (current && !current.stale && !options?.force))
      return;
    this.setDirectory(normalized, {
      ...(current ?? rootState()),
      loading: true,
      error: undefined,
    });
    try {
      const page = await this.loader(normalized, { signal: options?.signal });
      this.setDirectory(normalized, {
        entries: page.entries,
        nextCursor: page.nextCursor,
        stale: false,
        loading: false,
      });
    } catch (error) {
      this.setDirectory(normalized, {
        ...(current ?? rootState()),
        loading: false,
        error:
          error instanceof Error
            ? error
            : new Error("Failed to load directory"),
      });
    }
  }

  loadDirectory(
    path = "",
    options?: { force?: boolean; signal?: AbortSignal },
  ): Promise<void> {
    return this.load(path, options);
  }

  async appendPage(
    path = "",
    options?: { signal?: AbortSignal },
  ): Promise<void> {
    const normalized = normalizeFileApiPath(path);
    const current = this.directories.get(normalized);
    if (!current?.nextCursor || current.loading) return;
    this.setDirectory(normalized, {
      ...current,
      loading: true,
      error: undefined,
    });
    try {
      const page = await this.loader(normalized, {
        cursor: current.nextCursor,
        signal: options?.signal,
      });
      this.setDirectory(normalized, {
        ...current,
        entries: [...current.entries, ...page.entries],
        nextCursor: page.nextCursor,
        stale: false,
        loading: false,
      });
    } catch (error) {
      this.setDirectory(normalized, {
        ...current,
        loading: false,
        error:
          error instanceof Error
            ? error
            : new Error("Failed to load directory"),
      });
    }
  }

  appendDirectoryPage(
    path = "",
    options?: { signal?: AbortSignal },
  ): Promise<void> {
    return this.appendPage(path, options);
  }

  toggleExpanded(path: string): void {
    const normalized = normalizeFileApiPath(path);
    if (this.expanded.has(normalized)) this.expanded.delete(normalized);
    else {
      this.expanded.add(normalized);
      void this.load(normalized);
    }
    this.publish();
  }

  setExpanded(path: string, expanded: boolean): void {
    const normalized = normalizeFileApiPath(path);
    if (expanded) {
      this.expanded.add(normalized);
      void this.load(normalized);
    } else this.expanded.delete(normalized);
    this.publish();
  }

  setSelected(path: string | null): void {
    this.selected = path === null ? null : normalizeFileApiPath(path);
    this.publish();
  }

  /**
   * Drop expansion state at or under `path` and clear a selection inside the
   * pruned subtree, publishing exactly once. The directories cache is left
   * intact — stale entries are harmless because the caller force-reloads the
   * affected parent after a rename or delete.
   */
  pruneUnder(path: string): void {
    const normalized = normalizeFileApiPath(path);
    const prefix = `${normalized}/`;
    for (const key of this.expanded) {
      if (key === normalized || key.startsWith(prefix))
        this.expanded.delete(key);
    }
    if (
      this.selected !== null &&
      (this.selected === normalized || this.selected.startsWith(prefix))
    ) {
      this.selected = null;
    }
    this.publish();
  }

  reset(): void {
    this.directories.clear();
    this.expanded.clear();
    this.selected = null;
    this.publish();
  }

  invalidateForEvent(event: WatchEvent): void {
    if (event.kind === "resync-required" || event.kind === "error") {
      for (const path of this.expanded)
        if (this.directories.has(path)) void this.load(path, { force: true });
      return;
    }
    const parents = new Set([parentDirectory(event.path)]);
    if (event.kind === "rename" && event.oldPath)
      parents.add(parentDirectory(event.oldPath));
    for (const path of parents) {
      const directory = this.directories.get(path);
      if (!directory) continue;
      if (this.expanded.has(path)) void this.load(path, { force: true });
      else this.setDirectory(path, { ...directory, stale: true });
    }
  }

  handleWatchEvent(event: WatchEvent): void {
    this.invalidateForEvent(event);
  }

  markStale(path: string): void {
    const normalized = normalizeFileApiPath(path);
    const current = this.directories.get(normalized);
    if (current) this.setDirectory(normalized, { ...current, stale: true });
  }

  private setDirectory(path: string, state: DirectoryState): void {
    this.directories.set(path, state);
    this.publish();
  }

  private makeSnapshot(): TreeSnapshot {
    return {
      directories: this.directories,
      expanded: this.expanded,
      selected: this.selected,
    };
  }

  private publish(): void {
    this.snapshot = this.makeSnapshot();
    for (const listener of this.listeners) listener();
  }
}
