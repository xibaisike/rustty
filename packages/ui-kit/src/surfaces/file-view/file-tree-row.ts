// derived from: openchamber/packages/ui/src/components/views/files/fileTreeRow.ts @ 2b94db847
// Geometry and row states shared by every file tree; the drawn parts live in
// file-tree-row.tsx.
import type { FileStatusFlag } from "./types";

export const FILE_TREE_INDENT_PX = 12;
export const FILE_TREE_BASE_PADDING_PX = 8;

/** The status a file row marks, named as upstream names it for re-sync. */
export type FileTreeGitStatus = FileStatusFlag;

/** `basePaddingPx` lets a tree sitting under a differently inset header line up with it. */
export const fileTreeRowPaddingLeft = (depth: number, basePaddingPx = FILE_TREE_BASE_PADDING_PX): string =>
  `${basePaddingPx + depth * FILE_TREE_INDENT_PX}px`;

export const fileTreeRowStateClassName = (isActive: boolean): string => (
  isActive
    ? 'bg-interactive-selection text-interactive-selection-foreground'
    : 'text-foreground/90 hover:bg-interactive-hover hover:text-foreground'
);
