// Explorer tree model (change adopt-ui-kit-in-app, design D6): maps the
// TreeStore snapshot onto the kit FileTree's controlled FileNode model, and
// expresses the affordances the kit surface does not model natively — per-
// directory cursor pagination ("load more") and per-node inline failure with
// retry — as sentinel `other`-typed rows the panel intercepts by path.
import type { FileNode } from "@ttyx/ui-kit";
import type { DirectoryState, TreeSnapshot } from "./TreeStore";

const LOAD_MORE_PREFIX = "!ttyx-load-more:";
const ERROR_PREFIX = "!ttyx-error:";

export function loadMorePath(directory: string): string {
  return `${LOAD_MORE_PREFIX}${directory}`;
}

export function errorPath(directory: string): string {
  return `${ERROR_PREFIX}${directory}`;
}

/** Parse a sentinel path back to its kind and owning directory. Returns
 * `null` for real filesystem paths — the panel routes those normally. */
export function sentinelTarget(
  path: string,
): { kind: "load-more" | "error"; directory: string } | null {
  if (path.startsWith(LOAD_MORE_PREFIX)) {
    return { kind: "load-more", directory: path.slice(LOAD_MORE_PREFIX.length) };
  }
  if (path.startsWith(ERROR_PREFIX)) {
    return { kind: "error", directory: path.slice(ERROR_PREFIX.length) };
  }
  return null;
}

const byDirectoryFirst = (a: { type: string; name: string }, b: { type: string; name: string }) =>
  (a.type === "directory" ? 0 : 1) - (b.type === "directory" ? 0 : 1) ||
  a.name.localeCompare(b.name);

function tailNodes(directory: string, state: DirectoryState): FileNode[] {
  const out: FileNode[] = [];
  if (state.error) {
    out.push({
      path: errorPath(directory),
      name: state.error.message || "Failed to load directory",
      type: "other",
    });
  }
  if (state.nextCursor) {
    out.push({ path: loadMorePath(directory), name: "Load more", type: "other" });
  }
  return out;
}

function buildNodes(
  directory: string,
  snapshot: TreeSnapshot,
  root: string,
): FileNode[] {
  const state = snapshot.directories.get(directory);
  if (!state) return [];
  const nodes: FileNode[] = state.entries.slice().sort(byDirectoryFirst).map((entry) => {
    if (entry.type === "directory") {
      return {
        path: entry.path,
        name: entry.name,
        type: "directory" as const,
        hasChildren: true,
        // Defined once the children are loaded; `undefined` keeps the row's
        // expander and makes the tree report the request.
        children: snapshot.directories.has(entry.path)
          ? buildNodes(entry.path, snapshot, root)
          : undefined,
      };
    }
    const kind: FileNode["type"] = entry.type === "file" ? "file" : "other";
    return {
      path: entry.path,
      name: entry.name,
      type: kind,
    };
  });
  // Sentinel rows trail every directory's children — including the root's,
  // which the tree renders as ordinary trailing `other` rows.
  return [...nodes, ...tailNodes(directory, state)];
}

/** The FileTree's `nodes` prop for a store snapshot rooted at `root`. */
export function buildTree(snapshot: TreeSnapshot, root: string): FileNode[] {
  const state = snapshot.directories.get(root);
  if (!state) return [];
  return buildNodes(root, snapshot, root);
}

/** Paths whose children request is in flight (`pendingPaths` seam). */
export function collectPending(snapshot: TreeSnapshot): string[] {
  const out: string[] = [];
  for (const [path, state] of snapshot.directories) {
    if (state.loading) out.push(path);
  }
  return out;
}
