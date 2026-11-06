/**
 * Workspace file-tree seam (chat-cell `@` menu).
 *
 * The kit never talks to a filesystem directly: hosts inject a
 * `WorkspaceFilePort` (the app binds it to `/api/files/tree`, the dev harness
 * can bind it to nothing). Directories are listed lazily — the menu asks for
 * the workspace root on first open and for a folder's children only when the
 * user expands it — so a large workspace never pays for a full walk.
 *
 * Paths are PORT-RELATIVE in the same convention the host's listDirectory
 * expects (the app uses workspace-relative POSIX paths). The root is always
 * the empty string.
 */

export type WorkspaceEntryKind = "file" | "directory";

export interface WorkspaceEntry {
  /** Base name shown in the tree. */
  name: string;
  /** Port-relative path, stable across expansions (the root is ""). */
  path: string;
  kind: WorkspaceEntryKind;
}

export interface WorkspaceFilePort {
  /**
   * List ONE directory (the root when `path` is ""). Implementations should
   * resolve pagination internally and reject with a human-readable message
   * when the directory cannot be read. `cwd` is the effective workspace for
   * the requesting cell (its per-cell override or the notebook default), so a
   * shared port can still present the right root per cell.
   */
  listDirectory(
    path: string,
    options?: { cwd?: string },
  ): Promise<WorkspaceEntry[]>;
}

/** Deterministic ordering: directories first, then files, both by name. */
export function sortWorkspaceEntries(
  entries: readonly WorkspaceEntry[],
): WorkspaceEntry[] {
  return [...entries].sort((left, right) => {
    if (left.kind !== right.kind) return left.kind === "directory" ? -1 : 1;
    return left.name.localeCompare(right.name, undefined, {
      numeric: true,
      sensitivity: "base",
    });
  });
}

/** Case-insensitive substring test over a name OR its port-relative path. */
export function matchesWorkspacePath(
  entry: Pick<WorkspaceEntry, "name" | "path">,
  query: string,
): boolean {
  const needle = query.trim().toLowerCase();
  if (needle.length === 0) return true;
  return (
    entry.name.toLowerCase().includes(needle) ||
    entry.path.toLowerCase().includes(needle)
  );
}
