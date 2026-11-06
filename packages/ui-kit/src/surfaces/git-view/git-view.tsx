// derived from: openchamber/packages/ui/src/components/views/GitView.tsx @ 2b94db847
// The repository surface: a header naming what Git reported, a changes column
// (groups, then the commit box), and a diff region that renders whatever the
// caller injects. Upstream's branch switcher, history, stash, publish and
// conflict flows stay with the app that owns them; this is the anatomy, built
// from the kit's own primitives, and it reaches for nothing.
import * as React from "react";

import { useUiKitStrings } from "../../i18n";
import { Icon } from "../../icon/Icon";
import { cn } from "../../lib/utils";
import { Toolbar } from "../panel-chrome";
import { GitChangesPanel } from "./git-changes-panel";
import { GitCommitBox } from "./git-commit-box";
import { GitCleanState, GitDiscoveryErrorState, GitNoRepositoryState } from "./git-states";
import type {
  CommitState,
  GitChange,
  GitChangeAction,
  GitChangeState,
  GitChangesRowIconRenderer,
  RepositoryState,
} from "./types";

export interface GitViewProps extends Omit<
  React.ComponentProps<"section">,
  "onSelect" | "title" | "children"
> {
  /** What discovery reported. Defaults to a ready repository with no branch. */
  repository?: RepositoryState;
  changes?: readonly GitChange[];
  groups?: readonly GitChangeState[];
  openGroups?: readonly GitChangeState[];
  expandedDirectories?: readonly string[];
  selectedPath?: string | null;
  pendingPaths?: readonly string[];
  /** A repository host that can only read: the changes column carries no
   * per-change mutations and the commit box stays out. */
  readOnly?: boolean;
  /** The consumer's per-row kind glyph for the changes tree; `undefined` from
   * the renderer keeps the kit's glyph. */
  renderRowIcon?: GitChangesRowIconRenderer;
  /** The commit box: message plus the caller's readiness. Omitted means "ready
   * when there are changes to commit, blocked with the no-changes reason when
   * there are none" — the surface never invents a reason of its own. */
  message?: string;
  commit?: CommitState;
  /** The changes column rides beside the diff unless the caller hides it. */
  showChanges?: boolean;
  changesWidth?: number | string;
  /** The caller's strip at the top of the changes column (bulk actions,
   * overflow menus): rendered only while a ready repository has changes.
   */
  changesHeader?: React.ReactNode;
  headerActions?: React.ReactNode;
  /** The caller's controls, in the strip under the header. */
  toolbar?: React.ReactNode;
  toolbarLabel?: string;
  /** Hidden when the caller has no place to show a diff. */
  diffLabel?: string;
  onSelect?: (change: GitChange) => void;
  onAction?: (change: GitChange, action: GitChangeAction) => void;
  onToggleGroup?: (group: GitChangeState, open: boolean) => void;
  onToggleDirectory?: (path: string, expanded: boolean) => void;
  onMessageChange?: (message: string) => void;
  onCommit?: (message: string) => void;
  onInitialize?: () => void;
  onRetry?: () => void;
  /** The pane the consumer owns: a diff, a history, anything. */
  children?: React.ReactNode;
}

const asCssWidth = (width: number | string) => (typeof width === "number" ? `${width}px` : width);

function RepositoryName({ repository }: { repository: RepositoryState }) {
  const strings = useUiKitStrings().gitView;
  if (repository.state !== "ready") return null;

  return (
    <span data-slot="git-view-repository" className="flex min-w-0 items-center gap-2 typography-ui-label">
      <span className="min-w-0 truncate font-medium text-foreground" title={repository.repository}>
        {repository.repository ?? strings.repositoryLabel}
      </span>
      {repository.branch ? (
        <span
          data-slot="git-view-branch"
          className="inline-flex min-w-0 items-center gap-1 typography-meta text-muted-foreground"
          aria-label={`${strings.branchLabel}: ${repository.branch}`}
        >
          <Icon name="git-branch" className="size-3.5 shrink-0" />
          <span className="min-w-0 truncate">{repository.branch}</span>
        </span>
      ) : null}
      {repository.ahead || repository.behind ? (
        <span data-slot="git-view-comparison" className="inline-flex shrink-0 items-center gap-1 typography-meta">
          {repository.ahead ? (
            <span style={{ color: "var(--status-success)" }}>
              ↑{repository.ahead} {strings.ahead}
            </span>
          ) : null}
          {repository.behind ? (
            <span style={{ color: "var(--status-warning)" }}>
              ↓{repository.behind} {strings.behind}
            </span>
          ) : null}
        </span>
      ) : null}
    </span>
  );
}

/**
 * Changes on one side, the caller's diff on the other. The surface reports
 * every intent and rewrites nothing: which groups are open, which path is
 * selected, and what a stage or a discard did all belong to the caller.
 */
export function GitView({
  repository = { state: "ready" },
  changes = [],
  groups,
  openGroups,
  expandedDirectories,
  selectedPath,
  pendingPaths,
  readOnly = false,
  renderRowIcon,
  message = "",
  commit,
  showChanges = true,
  changesWidth = 320,
  changesHeader,
  headerActions,
  toolbar,
  toolbarLabel,
  diffLabel,
  onSelect,
  onAction,
  onToggleGroup,
  onToggleDirectory,
  onMessageChange,
  onCommit,
  onInitialize,
  onRetry,
  className,
  style,
  children,
  ...props
}: GitViewProps) {
  const strings = useUiKitStrings().gitView;
  const hasChanges = changes.length > 0;
  // A caller that says nothing about readiness gets the honest default: a
  // commit is blocked while there is nothing to commit, and explains itself.
  const resolvedCommit: CommitState =
    commit ?? (hasChanges ? { status: "ready" } : { status: "blocked", reason: strings.noChangesCommitReason });

  const column = (
    <>
      {repository.state === "noRepository" ? <GitNoRepositoryState onInitialize={onInitialize} /> : null}
      {repository.state === "error" ? (
        <GitDiscoveryErrorState onRetry={onRetry} message={repository.message} />
      ) : null}
      {repository.state === "ready" && !hasChanges ? <GitCleanState /> : null}
      {repository.state === "ready" && hasChanges && changesHeader ? (
        <div
          data-slot="git-view-changes-header"
          className="flex h-8 shrink-0 items-center gap-1 border-b px-2"
        >
          {changesHeader}
        </div>
      ) : null}
      {repository.state === "ready" && hasChanges ? (
        <GitChangesPanel
          changes={changes}
          groups={groups}
          openGroups={openGroups}
          expandedDirectories={expandedDirectories}
          selectedPath={selectedPath}
          pendingPaths={pendingPaths}
          readOnly={readOnly}
          renderRowIcon={renderRowIcon}
          onSelect={onSelect}
          onAction={onAction}
          onToggleGroup={onToggleGroup}
          onToggleDirectory={onToggleDirectory}
        />
      ) : null}
      {repository.state === "ready" && !readOnly ? (
        <GitCommitBox message={message} commit={resolvedCommit} onMessageChange={onMessageChange} onCommit={onCommit} />
      ) : null}
    </>
  );

  return (
    <section
      data-slot="git-view"
      aria-label={strings.changesLabel}
      className={cn(
        "oc-surface-elevated relative flex h-full min-h-0 w-full flex-col overflow-hidden",
        className,
      )}
      style={{ ["--git-view-changes-width" as string]: asCssWidth(changesWidth), ...style }}
      {...props}
    >
      <header
        data-slot="git-view-header"
        className="flex h-9 shrink-0 items-center gap-2 border-b px-3"
      >
        <div className="min-w-0 flex-1">
          <RepositoryName repository={repository} />
        </div>
        {headerActions ? (
          <div data-slot="git-view-header-actions" className="flex shrink-0 items-center gap-1">
            {headerActions}
          </div>
        ) : null}
      </header>

      {toolbar ? <Toolbar aria-label={toolbarLabel ?? strings.changesLabel}>{toolbar}</Toolbar> : null}

      <div data-slot="git-view-body" className="flex min-h-0 flex-1 flex-row">
        {showChanges ? (
          <div
            data-slot="git-view-changes"
            className="flex min-h-0 w-(--git-view-changes-width) shrink-0 flex-col border-e"
          >
            {column}
          </div>
        ) : null}

        <div
          data-slot="git-view-diff"
          aria-label={diffLabel ?? strings.diffLabel}
          className="min-h-0 min-w-0 flex-1 overflow-hidden"
        >
          {children}
        </div>
      </div>
    </section>
  );
}
