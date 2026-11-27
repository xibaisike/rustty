// derived from: openchamber/packages/ui/src/components/views/files/FileTreeRowParts.tsx @ 2b94db847
// One row of the file tree: indent from the ported geometry, an expander, a
// kind icon, the name, its git status, and the actions that reach in on hover.
// Adapted to the kit's seams: the row wears `HoverActionRow`, so the mask-and-
// reveal grammar is inherited rather than re-drawn, and every interaction is a
// callback — a row changes nothing the caller does not already hold.
import * as React from "react";

import { Input } from "../../components/input";
import { useUiKitStrings } from "../../i18n";
import { Icon } from "../../icon/Icon";
import { cn } from "../../lib/utils";
import { HoverActionRow } from "../hover-action-row";
import { FileTreeOverflowMenu } from "./file-tree-menu";
import type { FileTreeGitStatus } from "./file-tree-row";
import {
  fileTreeRowPaddingLeft,
  fileTreeRowStateClassName,
} from "./file-tree-row";
import type { FileNode, FileTreeRowAction } from "./types";

/** Actions shown as buttons before the rest fold into the overflow menu. */
const MAX_INLINE_ACTIONS = 2;

const STATUS_LETTER: Record<FileTreeGitStatus, string> = {
  "git-added": "A",
  "git-deleted": "D",
  "git-modified": "M",
};

const STATUS_COLOR: Record<FileTreeGitStatus, string> = {
  "git-added": "var(--status-success)",
  "git-deleted": "var(--status-error)",
  "git-modified": "var(--status-warning)",
};

const STATUS_WORD: Record<FileTreeGitStatus, "added" | "deleted" | "modified"> =
  {
    "git-added": "added",
    "git-deleted": "deleted",
    "git-modified": "modified",
  };

export interface FileTreeRowProps
  extends Omit<
    React.ComponentProps<"div">,
    "onClick" | "onSelect" | "onToggle"
  > {
  node: FileNode;
  depth: number;
  /** Expansion of a directory row; ignored for files. */
  expanded?: boolean;
  selected?: boolean;
  /** The keyboard cursor: the one row in the tree's tab sequence. */
  active?: boolean;
  /** Children are in flight, so the expander reads as working. */
  pending?: boolean;
  /** Hover-revealed actions, in the caller's order. */
  actions?: readonly FileTreeRowAction[];
  /** Base padding, so a tree under a deeper header still lines up. */
  basePaddingPx?: number;
  /**
   * The consumer's kind glyph, in place of the default folder/file icon
   * (design D3). `undefined` keeps the kit's glyph, so a row without a
   * renderer is pixel-identical to one before the seam existed. The expander
   * chevron and the pending loader stay kit-owned either way.
   */
  icon?: React.ReactNode;
  onSelect?: (node: FileNode) => void;
  onActivate?: (node: FileNode) => void;
  onToggle?: (node: FileNode, expanded: boolean) => void;
}

function StatusMark({
  status,
  label,
}: {
  status: FileTreeGitStatus;
  label: string;
}) {
  return (
    <span
      data-slot="file-tree-row-status"
      role="img"
      aria-label={label}
      title={label}
      className="inline-flex size-4 shrink-0 items-center justify-center typography-meta font-medium"
      style={{ color: STATUS_COLOR[status] }}
    >
      {STATUS_LETTER[status]}
    </span>
  );
}

/**
 * A directory row toggles, a file row activates; both select. Expansion and
 * selection never change on their own — the caller sees the intent and re-renders.
 */
export function FileTreeRow({
  node,
  depth,
  expanded = false,
  selected = false,
  active = false,
  pending = false,
  actions,
  basePaddingPx,
  icon,
  className,
  style,
  onSelect,
  onActivate,
  onToggle,
  ...props
}: FileTreeRowProps) {
  const strings = useUiKitStrings().fileView;
  const isDirectory = node.type === "directory";
  const inline = actions?.slice(0, MAX_INLINE_ACTIONS) ?? [];
  const overflow = actions?.slice(MAX_INLINE_ACTIONS) ?? [];
  const badge = node.badge;

  const handleClick = (event: React.MouseEvent<HTMLDivElement>) => {
    // A click that lands on a button belongs to that control.
    if ((event.target as HTMLElement).closest("button")) return;
    onSelect?.(node);
    if (isDirectory) onToggle?.(node, !expanded);
    else onActivate?.(node);
  };

  return (
    <HoverActionRow
      data-file-tree-row=""
      role="treeitem"
      aria-level={depth + 1}
      aria-expanded={isDirectory ? expanded : undefined}
      aria-selected={selected}
      title={node.path}
      data-path={node.path}
      data-pending={pending || undefined}
      tabIndex={active ? 0 : -1}
      selected={selected}
      onClick={handleClick}
      className={cn(
        "cursor-default",
        active && !selected && fileTreeRowStateClassName(true),
        className,
      )}
      style={{
        paddingLeft: fileTreeRowPaddingLeft(depth, basePaddingPx),
        ...style,
      }}
      leading={
        <span
          data-slot="file-tree-row-leading"
          className="flex items-center gap-1"
        >
          {isDirectory ? (
            pending ? (
              <Icon
                name="loader"
                className="size-3.5 animate-spin motion-reduce:animate-none"
              />
            ) : (
              <Icon
                name="arrow-right-s"
                className={cn(
                  "size-3.5 text-muted-foreground transition-transform duration-150 ease-out motion-reduce:transition-none",
                  expanded && "rotate-90",
                )}
              />
            )
          ) : (
            <span className="inline-flex size-3.5" aria-hidden="true" />
          )}
          {icon ?? (
            <Icon
              name={
                isDirectory ? (expanded ? "folder-open" : "folder-2") : "file-2"
              }
              className={cn(
                "size-3.5",
                isDirectory ? "text-muted-foreground" : "text-foreground/70",
              )}
            />
          )}
        </span>
      }
      meta={
        node.status ? (
          <StatusMark
            status={node.status}
            label={strings.status[STATUS_WORD[node.status]]}
          />
        ) : badge && (badge.modified > 0 || badge.added > 0) ? (
          <span
            data-slot="file-tree-row-badge"
            className="inline-flex shrink-0 items-center gap-1 typography-meta"
            aria-label={`${badge.modified} ${strings.badge.modified}, ${badge.added} ${strings.badge.added}`}
          >
            {badge.modified > 0 ? (
              <span style={{ color: STATUS_COLOR["git-modified"] }}>
                {badge.modified}
              </span>
            ) : null}
            {badge.added > 0 ? (
              <span style={{ color: STATUS_COLOR["git-added"] }}>
                +{badge.added}
              </span>
            ) : null}
          </span>
        ) : undefined
      }
      actions={
        inline.length + overflow.length > 0 ? (
          <>
            {inline.map((action) => (
              <button
                key={action.id}
                type="button"
                aria-label={action.label}
                title={action.label}
                disabled={action.disabled}
                onClick={(event) => {
                  event.stopPropagation();
                  action.onSelect(node);
                }}
                className="inline-flex size-6 shrink-0 items-center justify-center rounded-sm text-muted-foreground outline-none hover:bg-interactive-hover hover:text-foreground focus-visible:ring-2 focus-visible:ring-[var(--interactive-focus-ring)] disabled:pointer-events-none disabled:opacity-50"
              >
                {action.icon ? <Icon name={action.icon} className="size-3.5" /> : action.label}
              </button>
            ))}
            <FileTreeOverflowMenu
              node={node}
              actions={overflow}
              label={strings.moreActions}
            />
          </>
        ) : undefined
      }
      {...props}
    >
      {node.name}
    </HoverActionRow>
  );
}

/**
 * How long after mount a blur is treated as the trigger menu's focus-restore
 * artifact rather than a genuine user blur, and so reclaims focus instead of
 * cancelling. base-ui restores focus once when a menu closes; when rename
 * swapped the trigger row for this edit row, that restore lands on a fallback
 * control ~1ms after this row autofocuses, blurring it. A short grace window
 * absorbs exactly that one-shot restore deterministically, across event
 * timings, without keeping a genuine later blur from cancelling.
 */
const EDIT_ROW_MOUNT_GRACE_MS = 150;

export interface FileTreeEditRowProps
  extends Omit<React.ComponentProps<"div">, "onSubmit" | "children"> {
  /** Indent depth of the row the input replaces or is inserted under. */
  depth: number;
  /** Text the input opens with, fully selected. */
  initialName: string;
  /** The caller's failure message, rendered on the row. */
  error?: string;
  /** Base padding, matching the tree's `rowBasePaddingPx`. */
  basePaddingPx?: number;
  /** Enter with a trimmed, non-empty name. */
  onSubmit(name: string): void;
  /** Escape or blur before a commit. */
  onCancel(): void;
}

/**
 * The inline editing row (design D2): the same row geometry and indent as a
 * tree row, a compact input opened focused with its text selected, and the
 * caller's error when a commit failed. It carries no `role="treeitem"` and no
 * `data-path`, so the tree's roving tab index, arrow navigation and
 * `rowUnderEvent` skip it by construction, and its keydowns stop before the
 * tree's handler. A committed-flag guard keeps the blur that trails an Enter
 * from also reporting a cancel; the flag resets when the caller re-opens the
 * row with a new error, so a retry can commit (or cancel) again. A separate
 * mount-grace one-shot refocus absorbs the trigger menu's focus-restore blur
 * (see `EDIT_ROW_MOUNT_GRACE_MS`) so a menu-launched rename opens reliably.
 */
export function FileTreeEditRow({
  depth,
  initialName,
  error,
  basePaddingPx,
  onSubmit,
  onCancel,
  className,
  style,
  ...props
}: FileTreeEditRowProps) {
  const strings = useUiKitStrings().fileView;
  const reactId = React.useId();
  const hintId = `${reactId}-hint`;
  const errorId = `${reactId}-error`;
  const inputRef = React.useRef<HTMLInputElement | null>(null);
  const committed = React.useRef(false);
  // Mount-grace one-shot refocus: when this row was mounted, and whether the
  // grace refocus has already been spent (base-ui's focus restore is one-shot,
  // so reclaiming focus once is enough to win the race for good).
  const mountedAt = React.useRef(0);
  const graceRefocusUsed = React.useRef(false);

  // A re-open with a fresh error starts a fresh attempt.
  React.useEffect(() => {
    committed.current = false;
  }, [error]);

  React.useEffect(() => {
    mountedAt.current = Date.now();
    const input = inputRef.current;
    if (!input) return;
    input.focus();
    input.select();
  }, []);

  const commit = () => {
    const name = (inputRef.current?.value ?? "").trim();
    if (name.length === 0) return;
    committed.current = true;
    onSubmit(name);
  };

  const cancel = () => {
    if (committed.current) return;
    committed.current = true;
    onCancel();
  };

  /**
   * Blur normally cancels. But a menu-close focus restore can land right after
   * this row mounts and autofocuses (the rename trigger row is already gone,
   * so the restore falls back to a neighboring control and blurs the input).
   * Within a short grace of mount, the first such blur reclaims focus instead
   * of cancelling — deterministically, whatever the event timing — and a
   * genuine user blur afterwards cancels as usual. The committed guard still
   * wins first, so the blur trailing an Enter or Escape is untouched.
   */
  const handleBlur = () => {
    if (committed.current) return;
    if (
      !graceRefocusUsed.current &&
      Date.now() - mountedAt.current <= EDIT_ROW_MOUNT_GRACE_MS
    ) {
      graceRefocusUsed.current = true;
      inputRef.current?.focus();
      return;
    }
    cancel();
  };

  return (
    <div
      data-slot="file-tree-edit-row"
      data-file-tree-edit-row=""
      className={cn(
        "flex w-full min-w-0 items-center gap-2 rounded-md px-2 py-1 typography-ui-label text-foreground",
        className,
      )}
      style={{
        paddingLeft: fileTreeRowPaddingLeft(depth, basePaddingPx),
        ...style,
      }}
      onKeyDown={(event) => event.stopPropagation()}
      {...props}
    >
      {/* The row's leading block (expander + kind icon), kept as space so the
          input starts where the row's label would. */}
      <span
        data-slot="file-tree-edit-row-leading"
        aria-hidden="true"
        className="flex shrink-0 items-center gap-1"
      >
        <span className="inline-flex size-3.5" />
        <span className="inline-flex size-3.5" />
      </span>
      <Input
        ref={inputRef}
        inputSize="compact"
        defaultValue={initialName}
        aria-label={strings.editRow.label}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${hintId} ${errorId}` : hintId}
        className="h-6 min-w-0 flex-1 px-1.5 py-0"
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            commit();
          } else if (event.key === "Escape") {
            event.preventDefault();
            cancel();
          }
        }}
        onBlur={handleBlur}
      />
      {error ? (
        <span
          id={errorId}
          data-slot="file-tree-edit-row-error"
          role="alert"
          className="typography-meta min-w-0 shrink truncate"
          style={{ color: "var(--status-error)" }}
        >
          {error}
        </span>
      ) : null}
      <span id={hintId} className="sr-only">
        {strings.editRow.hint}
      </span>
    </div>
  );
}
