// derived from: openchamber/packages/ui/src/components/views/git/changeStatus.ts @ 2b94db847
// Which change is a conflict, which letter a row marks, and what it means.
// Adapted to the kit's seams: `GitStatus['files'][number]` becomes `StatusFile`,
// and `I18nKey` labels become keys into the kit's `gitView.change` string group.
// The bodies are kept as upstream wrote them.
import type { ChangeDescriptor, GitChangeDescriptionKey } from "./types";

/** Porcelain columns for one path. Both are optional: a caller that only knows
 * which groups a path falls into leaves them out and renders no letter. */
export interface StatusFile {
  path: string;
  index?: string;
  working_dir?: string;
}

type Descriptor = { code: string; color: string; descriptionKey: GitChangeDescriptionKey };

const MODIFIED_DESCRIPTOR: Descriptor = {
  code: "M",
  color: "var(--status-warning)",
  descriptionKey: "modified",
};

const CONFLICT_DESCRIPTOR: Descriptor = {
  code: "!",
  color: "var(--status-error)",
  descriptionKey: "conflicted",
};

const CHANGE_DESCRIPTORS = new Map<string, Descriptor>([
  ['?', { code: '?', color: 'var(--status-info)', descriptionKey: 'untracked' }],
  ['A', { code: 'A', color: 'var(--status-success)', descriptionKey: 'new' }],
  ['D', { code: 'D', color: 'var(--status-error)', descriptionKey: 'deleted' }],
  ['R', { code: 'R', color: 'var(--status-info)', descriptionKey: 'renamed' }],
  ['C', { code: 'C', color: 'var(--status-info)', descriptionKey: 'copied' }],
  ['M', MODIFIED_DESCRIPTOR],
]);

/** Porcelain marks one-sided conflicts with U and both-sided ones as AA or DD. */
export const isConflictedStatusFile = (file: StatusFile): boolean => {
  const index = file.index?.trim() ?? '';
  const working = file.working_dir?.trim() ?? '';
  return index === 'U' || working === 'U' || (index === 'A' && working === 'A') || (index === 'D' && working === 'D');
};

const isUntrackedStatusFile = (file: StatusFile): boolean =>
  file.index?.trim() === '?' || file.working_dir?.trim() === '?';

/** `git pull --rebase` refuses to start over changes to tracked files only. */
export const hasUncommittedTrackedChanges = (files: StatusFile[] | undefined): boolean =>
  (files ?? []).some((file) => !isUntrackedStatusFile(file));

/** Whether the caller reported the columns a letter can be read off. */
export const hasStatusColumns = (file: StatusFile): boolean =>
  Boolean(file.index?.trim() || file.working_dir?.trim());

const getChangeSymbol = (file: StatusFile): string => {
  const indexCode = file.index?.trim();
  const workingCode = file.working_dir?.trim();

  if (indexCode && indexCode !== '?') return indexCode.charAt(0);
  if (workingCode) return workingCode.charAt(0);

  return indexCode?.charAt(0) || workingCode?.charAt(0) || 'M';
};

/** The letter, tone and description key for a change, or `null` when no column
 * was reported — every letter would then be a guess. */
export const describeChange = (file: StatusFile): ChangeDescriptor | null => {
  if (!hasStatusColumns(file)) return null;
  if (isConflictedStatusFile(file)) return CONFLICT_DESCRIPTOR;
  return CHANGE_DESCRIPTORS.get(getChangeSymbol(file)) ?? MODIFIED_DESCRIPTOR;
};
