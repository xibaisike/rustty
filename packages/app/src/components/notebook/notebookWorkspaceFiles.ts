/**
 * Workspace listing port for the notebook chat cell's `@` menu.
 *
 * The xterm-kit is host-agnostic; the app binds its file API to the kit's
 * `WorkspaceFilePort` seam here. Paths stay in the files API's
 * workspace-relative convention, so the menu's entry paths are exactly the
 * paths `/api/files/tree` accepts when a folder expands. The notebook cwd is
 * resolved to a workspace-relative navigation root on first use (and cached
 * per cwd) so a cell configured with a cwd inside the workspace opens that
 * directory as its tree root; a cwd outside the workspace falls back to the
 * workspace root.
 */
import type { WorkspaceEntry, WorkspaceFilePort } from "@ttyx/xterm-kit";

import { activeProjectId } from "../../projects/projectsStore";
import { fetchFileTree, resolveFileNavigation } from "../../utils/fileApi";

const PAGE_LIMIT = 500;
/** Hard stop for a pathological directory; the menu is a picker, not a walk. */
const MAX_ENTRIES_PER_DIRECTORY = 5_000;

export function createNotebookWorkspaceFilePort(
  getCwd: () => string,
): WorkspaceFilePort {
  const roots = new Map<string, Promise<string>>();

  const rootFor = (cwd: string): Promise<string> => {
    const cached = roots.get(cwd);
    if (cached !== undefined) return cached;
    const pending = resolveFileNavigation(activeProjectId(), cwd).then(
      (result) => (result.state === "outsideWorkspace" ? "" : result.path),
      // A missing cwd should not kill the menu: list the workspace root.
      () => "",
    );
    roots.set(cwd, pending);
    return pending;
  };

  return {
    async listDirectory(path, options): Promise<WorkspaceEntry[]> {
      const root = path === "" ? await rootFor(options?.cwd ?? getCwd()) : "";
      const target = path === "" ? root : path;
      const entries: WorkspaceEntry[] = [];
      let cursor: string | undefined;
      do {
        const page = await fetchFileTree(activeProjectId(), target, {
          limit: PAGE_LIMIT,
          cursor,
        });
        for (const entry of page.entries) {
          if (entry.type === "other") continue;
          entries.push({
            name: entry.name,
            path: entry.path,
            kind: entry.type === "directory" ? "directory" : "file",
          });
          if (entries.length >= MAX_ENTRIES_PER_DIRECTORY) {
            return entries;
          }
        }
        cursor = page.nextCursor;
      } while (cursor !== undefined && cursor !== "");
      return entries;
    },
  };
}
