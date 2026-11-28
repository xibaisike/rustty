// The file surface's data model (change add-file-git-surfaces, task 1.2).
// Kit-authored: the shape mirrors OpenChamber's `DirectoryNode`
// (packages/ui/src/components/views/files/fileTreeStatus.ts) and the workspace
// file API's entry shape, so a caller maps its own tree onto these fields
// without the kit knowing where the entries came from.
import type { ReactNode } from "react";

import type { IconName } from "../../icon/icons";

/** Working-tree status a row marks, as the ported status index derives it. */
export type FileStatusFlag = "git-added" | "git-deleted" | "git-modified";

/** Rollup of the changes below a directory, from the ported status index. */
export interface FolderStatusBadge {
  modified: number;
  added: number;
}

export interface FileNode {
  /** Workspace-relative path: the row's identity and the caller's load key. */
  path: string;
  name: string;
  /** `other` covers what a workspace lists but neither opens nor expands. */
  type: "file" | "directory" | "other";
  /**
   * Loaded children. A directory with `children === undefined` has not been
   * read yet: the row keeps an expand affordance and reports the request.
   */
  children?: readonly FileNode[];
  /** Cheap "has children" hint, so an unread directory still shows an expander. */
  hasChildren?: boolean;
  status?: FileStatusFlag | null;
  /** Row rollup badge from `buildFileTreeStatusIndex`. */
  badge?: FolderStatusBadge;
  extension?: string;
  /** A file's path relative to its workspace root, when the caller tracks one. */
  relativePath?: string;
  size?: number;
  modifiedAt?: string;
}

/** A surface-level tree state, rendered through `EmptyState`. */
export type FileViewState =
  | { status: "ready" }
  | { status: "loading" }
  | { status: "error"; message?: string };

/** One row's hover and context-menu actions, built by the caller. */
export interface FileTreeRowAction {
  id: string;
  /** Plain text: it names both the inline button and the menu entry. */
  label: string;
  onSelect: (node: FileNode) => void;
  /** Icon glyph for the menu entry; the label alone is enough. */
  icon?: IconName;
  disabled?: boolean;
  /** Danger styling for destructive entries (`delete`). */
  destructive?: boolean;
}

/** A row's actions, as the caller hands them to the surface. */
export type FileTreeRowActions = (node: FileNode) => FileTreeRowAction[] | undefined;

/**
 * The consumer's per-row kind glyph (change
 * add-file-explorer-folder-menu-and-icon-themes, design D3). Returning a node
 * replaces the kit's default folder/file icon for that row; returning
 * `undefined` keeps the default, so an absent or partial renderer renders
 * exactly what the kit always rendered. The expander chevron and the pending
 * loader stay kit-owned.
 */
export type FileTreeRowIconRenderer = (node: FileNode, expanded: boolean) => ReactNode | undefined;

/**
 * One inline editing session (change add-file-explorer-folder-menu-and-icon-
 * themes, design D2). Exactly one of `replacePath` (rename: the input replaces
 * that row) or `parentPath` (create: the input is inserted as the parent's
 * first child row at depth+1, after the parent row even when its children are
 * unloaded). The kit owns the input's presentation and Enter/Escape/blur
 * behavior; what a name means — and what a failed commit costs — stays with
 * the caller.
 */
export interface FileTreeEditing {
  /**
   * Rename mode: the path of the row the input replaces.
   *
   * Consumer hazard (found via real-browser e2e): when rename is launched from
   * a row's context menu, committing to `replacePath` swaps the menu's trigger
   * row for the edit row. A closing popup then runs focus-restore against a
   * trigger that is already gone and lands on a neighboring control, blurring
   * the freshly-autofocused input — and this row's blur-cancel closes it at
   * once. Two layers defend against this:
   *
   * 1. Kit-side (built-in, deterministic): `FileTreeEditRow` treats the first
   *    blur within a short mount grace (~150ms) as that focus-restore artifact
   *    and reclaims focus (a one-shot refocus) instead of cancelling, so the
   *    row opens reliably regardless of event timing. A genuine user blur
   *    after the grace still cancels normally.
   * 2. Caller-side (optional, complementary): callers that drive rename from a
   *    menu may also defer setting this state by one macrotask (e.g.
   *    `setTimeout(…, 0)`) so the popup restores focus to the still-mounted
   *    trigger before the edit row mounts. This is a harmless second layer —
   *    the kit's grace refocus already covers the race on its own.
   *
   * Create mode (`parentPath`) is unaffected: the trigger stays mounted.
   */
  replacePath?: string;
  /** Create mode: the path of the row the input is inserted under. */
  parentPath?: string;
  /** Text the input opens with, fully selected. */
  initialName: string;
  /** The caller's failure message, rendered on the editing row. */
  error?: string;
  /** Enter with a trimmed, non-empty name. */
  onSubmit(name: string): void;
  /** Escape or blur before a commit. */
  onCancel(): void;
}
