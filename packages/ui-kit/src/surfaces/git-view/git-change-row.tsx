// derived from: openchamber/packages/ui/src/components/views/git/ChangeRow.tsx @ 2b94db847
// One changed path in the git surface: its status letter, its name, the
// directory that tells it apart, its line stats, and the stage / unstage /
// discard affordances that reach in on hover. Adapted to the kit's seams: the
// row is a `HoverActionRow`, the labels come from the `gitView` string group,
// and a mutation in flight disables the controls instead of removing them.
import * as React from "react";

import { Button } from "../../components/button";
import { useUiKitStrings, type UiKitGitViewStrings } from "../../i18n";
import { Icon } from "../../icon/Icon";
import { cn } from "../../lib/utils";
import { HoverActionRow } from "../hover-action-row";
import { describeChange } from "./change-status";
import type { ChangeDescriptor, GitChange, GitChangeAction, GitChangeState } from "./types";

/** Which mutations a change in these groups accepts. */
export function actionsForChangeStates(states: readonly GitChangeState[]): readonly GitChangeAction[] {
  const actions: GitChangeAction[] = states.includes("staged") ? ["unstage"] : ["stage"];
  actions.push("discard");
  return actions;
}

/** The three action labels live at the top level of the `gitView` group. */
type GitActionLabelKey = Extract<keyof UiKitGitViewStrings, GitChangeAction>;

const ACTION_LABEL: Record<GitChangeAction, GitActionLabelKey> = {
  stage: "stage",
  unstage: "unstage",
  discard: "discard",
};

const ACTION_ICON: Record<GitChangeAction, "add" | "subtract" | "close"> = {
  stage: "add",
  unstage: "subtract",
  discard: "close",
};

export interface GitChangeRowProps extends Omit<
  React.ComponentProps<"div">,
  "onClick" | "onSelect"
> {
  change: GitChange;
  /** Directory label for this row's tree position. */
  depth?: number;
  /** Indentation for the row's tree position, in px; replaces the row's base
   * start padding. */
  indentPx?: number;
  /** The consumer's kind glyph; replaces the kit's generic file glyph. */
  icon?: React.ReactNode;
  /** Shown when the row sits in a tree: the chain its group collapsed to. */
  directory?: string;
  selected?: boolean;
  active?: boolean;
  /** A stage/unstage/discard on this path is in flight. */
  busy?: boolean;
  /** Which of the row's actions is the one in flight; it spins while busy. */
  pendingAction?: GitChangeAction;
  /** Defaults to the set its states accept. */
  actions?: readonly GitChangeAction[];
  onSelect?: (change: GitChange) => void;
  onAction?: (change: GitChange, action: GitChangeAction) => void;
}

function StatusLetter({ descriptor, strings }: { descriptor: ChangeDescriptor; strings: UiKitGitViewStrings }) {
  return (
    <span
      data-slot="git-change-row-status"
      role="img"
      aria-label={strings.change[descriptor.descriptionKey]}
      title={strings.change[descriptor.descriptionKey]}
      className="inline-flex size-4 shrink-0 items-center justify-center typography-meta font-medium"
      style={{ color: descriptor.color }}
    >
      {descriptor.code}
    </span>
  );
}

/**
 * A changed path. Selecting it reports the change; the actions report the
 * mutation. The list itself is never rewritten here — the caller re-renders
 * with the changes Git actually has.
 */
export function GitChangeRow({
  change,
  depth = 0,
  indentPx = 0,
  icon,
  directory,
  selected = false,
  active = false,
  busy = false,
  pendingAction,
  actions,
  className,
  style,
  onSelect,
  onAction,
  ...props
}: GitChangeRowProps) {
  const strings = useUiKitStrings().gitView;
  const descriptor = React.useMemo(() => describeChange(change), [change]);
  const rowActions = actions ?? actionsForChangeStates(change.states);

  return (
    <HoverActionRow
      role="treeitem"
      aria-level={depth + 1}
      aria-selected={selected}
      data-git-change-row=""
      data-change-path={change.path}
      data-busy={busy || undefined}
      aria-busy={busy || undefined}
      tabIndex={active ? 0 : -1}
      selected={selected}
      style={{ paddingInlineStart: indentPx > 0 ? `${indentPx}px` : undefined, ...style }}
      title={change.path}
      onClick={(event) => {
        if ((event.target as HTMLElement).closest("button")) return;
        onSelect?.(change);
      }}
      className={cn("cursor-pointer", className)}
      leading={
        <span className="flex items-center gap-1.5">
          {descriptor ? <StatusLetter descriptor={descriptor} strings={strings} /> : null}
          {icon ?? (
            <Icon
              name="file-2"
              className={cn("size-3.5", descriptor ? "text-foreground/70" : "text-muted-foreground")}
            />
          )}
        </span>
      }
      meta={
        change.additions !== undefined || change.deletions !== undefined || directory ? (
          <span data-slot="git-change-row-meta" className="inline-flex shrink-0 items-center gap-1.5 typography-meta">
            {directory ? <span className="max-w-32 truncate text-muted-foreground">{directory}</span> : null}
            {change.additions !== undefined || change.deletions !== undefined ? (
              <span data-slot="git-change-row-stats">
                <span style={{ color: "var(--status-success)" }}>+{change.additions ?? 0}</span>
                <span className="mx-0.5 text-muted-foreground">/</span>
                <span style={{ color: "var(--status-error)" }}>-{change.deletions ?? 0}</span>
              </span>
            ) : null}
          </span>
        ) : undefined
      }
      actions={
        rowActions.length > 0 ? (
          <>
            {rowActions.map((action) => (
              <Button
                key={action}
                size="xs"
                variant="ghost"
                aria-label={strings[ACTION_LABEL[action]]}
                // A busy row keeps its actions and refuses them.
                disabled={busy}
                onClick={(event) => {
                  event.stopPropagation();
                  onAction?.(change, action);
                }}
              >
                <Icon name={pendingAction === action ? "loader" : ACTION_ICON[action]} className={cn("size-3.5", pendingAction === action && "animate-spin motion-reduce:animate-none")} />
              </Button>
            ))}
          </>
        ) : undefined
      }
      {...props}
    >
      {change.path.split("/").pop()}
    </HoverActionRow>
  );
}
