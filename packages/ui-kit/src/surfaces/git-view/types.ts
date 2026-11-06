// The git surface's data model (change add-file-git-surfaces, task 1.2).
// Kit-authored. `GitChange` keeps upstream's porcelain column names on the two
// fields the ported status logic reads (openchamber GitStatusFile @ 2b94db847)
// so those bodies stay byte-stable on re-sync; everything else is kit vocabulary.
import type { ReactNode } from "react";

import type { UiKitGitViewStrings } from "../../i18n";

export type GitChangeState = "staged" | "unstaged" | "untracked";

export interface GitChange {
  /** Repository-relative path: the row's identity and the diff key. */
  path: string;
  /**
   * Groups the change belongs to. A file staged and then edited again carries
   * both, and renders once per group it is asked for.
   */
  states: readonly GitChangeState[];
  oldPath?: string | null;
  /** Porcelain index column (HEAD → index), when the caller has one. */
  index?: string;
  /** Porcelain working-tree column (index → working tree), when the caller has one. */
  working_dir?: string;
  additions?: number;
  deletions?: number;
}

/** The three mutations the git surface offers on a change row. */
export type GitChangeAction = "stage" | "unstage" | "discard";

export interface GitChangeIntent {
  change: GitChange;
  action: GitChangeAction;
}

/** Sentence keys behind the status letters, as the string group defines them. */
export type GitChangeDescriptionKey = keyof UiKitGitViewStrings["change"];

/** How the surface renders one change's status: a letter, a tone, a sentence key. */
export interface ChangeDescriptor {
  code: string;
  /** A token reference, never a literal colour. */
  color: string;
  /** Key into the `gitView.change` string group. */
  descriptionKey: GitChangeDescriptionKey;
}

/** Commit readiness, reported by the caller; the surface never infers it. */
export type CommitState =
  | { status: "ready" }
  | { status: "busy"; reason?: string }
  | { status: "blocked"; reason: string };

/** Repository discovery, reported by the caller. */
export type RepositoryState =
  | { state: "ready"; repository?: string; branch?: string | null; ahead?: number; behind?: number }
  | { state: "noRepository" }
  | { state: "error"; message?: string };

/** Which row the caller's glyph renderer is painting. Directories carry the
 * deepest segment's name (compacted chains still resolve by the real folder),
 * files the whole change so the renderer keys off the path. */
export type GitChangesRowIconTarget =
  | { kind: "file"; change: GitChange }
  | { kind: "directory"; path: string; name: string };

/** The consumer's per-row kind glyph: rendered in place of the default
 * file/folder icon when it returns a node; `undefined` keeps the kit's
 * glyph. The expander chevron stays kit-owned. */
export type GitChangesRowIconRenderer = (
  target: GitChangesRowIconTarget,
  expanded: boolean,
) => ReactNode | undefined;

/** A row action entry the caller supplies beyond the kit's three. */
export interface GitChangeRowAction {
  id: string;
  label: ReactNode;
  onSelect: (change: GitChange) => void;
  disabled?: boolean;
}
