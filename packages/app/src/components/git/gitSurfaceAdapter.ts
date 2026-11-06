// Store→surface adapter (change adopt-ui-kit-in-app, design D7): pure mapping
// from ttyd's git API shapes to the kit git surface's controlled props. No
// store surgery — the query store keeps owning fetching, caching, and
// invalidation; this module just re-expresses its data in kit vocabulary.
import type { CommitState, GitChange, RepositoryState } from "@ttyx/ui-kit";
import type {
  ChangeEntry,
  CommitFileEntry,
  FileDiff,
  RepositoryContext,
} from "../../utils/gitApi";

/**
 * `ChangeEntry` already matches the kit's `GitChange`: states use the kit's
 * vocabulary, and the service reports the porcelain columns
 * (`index` / `working_dir`) the kit's status letters read, so an entry
 * passes through whole. A conflicted file (which the API does not label
 * separately — see the git service's three-state model) arrives as
 * `["staged", "unstaged"]`, matching the kit's both-groups rule: it renders
 * once per group and carries no row mutations beyond what the caller offers.
 */
export function toGitChanges(entries: readonly ChangeEntry[]): GitChange[] {
  return entries.map((entry) => ({ ...entry }));
}

/**
 * A stash's files are commit contents: relative to the stash's base every path
 * is a finished change, so it reads as staged, and its letter goes on the
 * index column the kit's status logic paints (`A` added, `D` deleted, `R`
 * renamed, `M` otherwise). Selection still maps back to the `FileDiff` for the
 * diff target — this only re-expresses the file in row vocabulary.
 */
export function stashFileToGitChange(file: FileDiff): GitChange {
  const path = file.newPath ?? file.oldPath ?? "";
  const renamed =
    file.oldPath !== null &&
    file.newPath !== null &&
    file.oldPath !== file.newPath;
  return {
    path,
    oldPath: renamed ? file.oldPath : null,
    states: ["staged"],
    index:
      file.newPath === null
        ? "D"
        : file.oldPath === null
          ? "A"
          : renamed
            ? "R"
            : "M",
  };
}

/**
 * A commit's changed files are finished changes just like a stash's: they
 * read as staged, and the porcelain letter the service reports (`A`, `M`,
 * `D`, `R`) goes straight onto the index column the kit paints. Selection
 * maps back to the `CommitFileEntry` for the diff target — this only
 * re-expresses the file in row vocabulary.
 */
export function commitFileToGitChange(entry: CommitFileEntry): GitChange {
  return {
    path: entry.path,
    oldPath: entry.status === "R" ? entry.oldPath : null,
    states: ["staged"],
    index: entry.status,
  };
}

/**
 * Map a resolved repository context to the surface's repository state.
 * `null` context (still loading, or the workspace has no session) returns
 * `null` — those frames belong to the panel, not to the surface.
 */
export function toRepositoryState(
  context: RepositoryContext | null,
): RepositoryState | null {
  if (context === null) return null;
  switch (context.state) {
    case "ready":
      return {
        state: "ready",
        repository: context.repository,
        branch: context.head,
      };
    case "notARepository":
      return { state: "noRepository" };
  }
}

/** The ttyd git service is deliberately read-only for history: commits are
 * unsupported (packages/app README — "Git visual manager"). The commit box
 * therefore always reports the same blocked reason. */
export const COMMIT_UNSUPPORTED_REASON =
  "Committing is not supported by the ttyd git service.";

export function toCommitState(): CommitState {
  return { status: "blocked", reason: COMMIT_UNSUPPORTED_REASON };
}
