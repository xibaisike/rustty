// derived from: openchamber/packages/ui/src/components/views/files/fileTreeStatus.ts @ 2b94db847
// Directory-listing equality and the git-status index a file tree paints with.
// Adapted to the kit's seams: `GitStatus['files']` becomes `StatusFile` (the
// porcelain columns of `GitChange`), and `DirectoryNode` becomes the kit's
// `FileNode`. The bodies are kept as upstream wrote them.
import type { FileNode, FolderStatusBadge } from "./types";

/** The porcelain columns the status scan reads; `GitChange` satisfies it. */
export interface StatusFile {
  path: string;
  index?: string;
  working_dir?: string;
}

export const areDirectoryNodesEqual = (left: readonly FileNode[], right: readonly FileNode[]): boolean => (
  left === right || (left.length === right.length && left.every((node, index) => {
    const other = right[index];
    return node.name === other.name && node.path === other.path && node.type === other.type
      && node.extension === other.extension && node.relativePath === other.relativePath;
  }))
);

type FileStatus = "git-added" | "git-deleted" | "git-modified";

/**
 * Status per changed path, plus the modified/added rollup for every ancestor
 * directory. Only the fields above decide equality: a listing's status and
 * badge arrive through this index, so they are results, not inputs.
 */
export const buildFileTreeStatusIndex = (files: readonly StatusFile[]) => {
  const statusByPath = new Map<string, FileStatus | null>();
  const badgeByDir = new Map<string, FolderStatusBadge>();
  for (const file of files) {
    if (!statusByPath.has(file.path)) {
      statusByPath.set(file.path, file.index === 'A' || file.working_dir === '?' ? 'git-added'
        : file.index === 'D' ? 'git-deleted'
        : file.index === 'M' || file.working_dir === 'M' ? 'git-modified' : null);
    }
    const modified = Number(file.index === 'M' || file.working_dir === 'M');
    const added = Number(file.index === 'A' || file.working_dir === '?');
    if (!modified && !added) continue;
    const ancestors = [''];
    for (let index = file.path.indexOf('/'); index !== -1; index = file.path.indexOf('/', index + 1)) {
      ancestors.push(file.path.slice(0, index));
    }
    for (const ancestor of ancestors) {
      const badge = badgeByDir.get(ancestor) ?? { modified: 0, added: 0 };
      badge.modified += modified;
      badge.added += added;
      badgeByDir.set(ancestor, badge);
    }
  }
  return { statusByPath, badgeByDir };
};
