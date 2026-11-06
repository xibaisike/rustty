// derived from: openchamber/packages/ui/src/components/views/git/ChangesPanel.tsx @ 2b94db847
// The changes list of the git surface: staged / unstaged / untracked groups,
// each a collapsible heading with its count, holding the tree the ported
// `changesTree` builds for that group. Adapted to the kit's seams: no
// virtualization, no revert-all affordance, no diff stats store — groups,
// directory expansion and the selected path all arrive as props and every
// mutation leaves as a callback.
import * as React from "react";

import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "../../components/collapsible";
import { type UiKitGitViewStrings, useUiKitStrings } from "../../i18n";
import { Icon } from "../../icon/Icon";
import { getDisambiguatingFolders } from "../../lib/path-utils";
import { cn } from "../../lib/utils";
import {
  buildChangesTree,
  flattenChangesTree,
  TREE_INDENT_PX,
} from "./changes-tree";
import { GitChangeRow } from "./git-change-row";
import type {
  GitChange,
  GitChangeAction,
  GitChangeState,
  GitChangesRowIconRenderer,
} from "./types";

const DEFAULT_GROUPS: readonly GitChangeState[] = [
  "staged",
  "unstaged",
  "untracked",
];

export interface GitChangesPanelProps
  extends Omit<React.ComponentProps<"div">, "onSelect"> {
  /** Every changed path; a path lands in each group its states name. */
  changes: readonly GitChange[];
  /** Groups to render, in order. Defaults to staged, unstaged, untracked. */
  groups?: readonly GitChangeState[];
  /** Which groups are open. Every group is open when it is left out. */
  openGroups?: readonly GitChangeState[];
  /** Directory paths open inside every group. */
  expandedDirectories?: readonly string[];
  selectedPath?: string | null;
  /** Paths whose mutation is in flight; their rows disable without hiding. */
  pendingPaths?: readonly string[];
  /** A host that can only read: rows render without their stage/unstage/discard
   * affordances. */
  readOnly?: boolean;
  /**
   * The consumer's per-row kind glyph (same seam as the file surface's
   * `renderRowIcon`): rendered in place of the default file/folder icon when
   * it returns a node; `undefined` keeps the kit's glyph. The expander
   * chevron stays kit-owned.
   */
  renderRowIcon?: GitChangesRowIconRenderer;
  onSelect?: (change: GitChange) => void;
  onToggleGroup?: (group: GitChangeState, open: boolean) => void;
  onToggleDirectory?: (path: string, expanded: boolean) => void;
  onAction?: (change: GitChange, action: GitChangeAction) => void;
}

/** Every directory path in a group's tree, for the default "all open". */
function collectDirectoryPaths<F extends { path: string }>(
  node: ReturnType<typeof buildChangesTree<F>>,
  out: string[] = [],
): string[] {
  for (const child of node.children.values()) {
    out.push(child.path);
    collectDirectoryPaths(child, out);
  }
  return out;
}

interface VisibleItem {
  key: string;
  kind: "directory" | "file";
  path: string;
  depth: number;
  expanded?: boolean;
}

function GroupHeading({
  group,
  count,
  open,
  strings,
  onToggle,
}: {
  group: GitChangeState;
  count: number;
  open: boolean;
  strings: UiKitGitViewStrings;
  onToggle: (open: boolean) => void;
}) {
  const label = strings[group];
  return (
    <CollapsibleTrigger
      size="xs"
      data-slot="git-changes-group-trigger"
      data-group={group}
      aria-expanded={open}
      onClick={(event) => {
        event.preventDefault();
        onToggle(!open);
      }}
      className="typography-ui-label text-muted-foreground hover:text-foreground"
    >
      <span className="flex min-w-0 items-center gap-1.5">
        <Icon
          name="arrow-right-s"
          className={cn(
            "size-3 shrink-0 transition-transform duration-150 ease-out motion-reduce:transition-none",
            open && "rotate-90",
          )}
        />
        <span className="truncate font-medium">{label}</span>
      </span>
      <span
        data-slot="git-changes-group-count"
        className="shrink-0 typography-meta"
      >
        {count}
      </span>
    </CollapsibleTrigger>
  );
}

/** A compacted directory chain inside a group. */
function DirectoryRow({
  path,
  label,
  depth,
  expanded,
  active,
  count,
  icon,
  onSelect,
}: {
  path: string;
  label: string;
  depth: number;
  expanded: boolean;
  active: boolean;
  count: number;
  icon?: React.ReactNode;
  onSelect: (expanded: boolean) => void;
}) {
  return (
    <div
      role="treeitem"
      aria-level={depth + 1}
      aria-expanded={expanded}
      data-directory-path={path}
      tabIndex={active ? 0 : -1}
      onClick={() => onSelect(!expanded)}
      className={cn(
        "flex w-full min-w-0 cursor-pointer items-center gap-1.5 rounded-md py-1 pe-2 typography-ui-label text-start text-muted-foreground outline-none",
        "hover:bg-interactive-hover hover:text-foreground focus-visible:ring-2 focus-visible:ring-[var(--interactive-focus-ring)]",
      )}
      style={{ paddingInlineStart: `${8 + depth * TREE_INDENT_PX}px` }}
    >
      <Icon
        name="arrow-right-s"
        className={cn(
          "size-3 shrink-0 transition-transform duration-150 ease-out motion-reduce:transition-none",
          expanded && "rotate-90",
        )}
      />
      {icon ?? (
        <Icon
          name={expanded ? "folder-open" : "folder-2"}
          className="size-3.5 shrink-0"
        />
      )}
      <span className="min-w-0 flex-1 truncate">{label}</span>
      <span className="shrink-0 typography-meta">{count}</span>
    </div>
  );
}

/**
 * The changed paths, grouped by state and tree-shaped inside each group.
 * Nothing here reorders or rewrites `changes`: a path shows up once per group
 * its own states place it in, and the caller decides what a mutation did.
 */
export function GitChangesPanel({
  changes,
  groups = DEFAULT_GROUPS,
  openGroups,
  expandedDirectories,
  selectedPath,
  pendingPaths,
  readOnly = false,
  renderRowIcon,
  onSelect,
  onToggleGroup,
  onToggleDirectory,
  onAction,
  className,
  ...props
}: GitChangesPanelProps) {
  const strings = useUiKitStrings().gitView;
  const containerRef = React.useRef<HTMLDivElement | null>(null);
  const [activePath, setActivePath] = React.useState<string | null>(null);

  const open = new Set(openGroups ?? DEFAULT_GROUPS);
  const pending = React.useMemo(
    () => new Set(pendingPaths ?? []),
    [pendingPaths],
  );

  // Group, then flatten each group's tree so a shared chain reads as one row.
  // Omitting `expandedDirectories` opens every chain — a changes list is read
  // by path, not drilled into; an empty array collapses them all.
  const rendered = React.useMemo(() => {
    const items: VisibleItem[] = [];
    const wanted = expandedDirectories ? new Set(expandedDirectories) : null;
    const entries = groups
      .map((group) => {
        const inGroup = changes.filter((change) =>
          change.states.includes(group),
        );
        if (inGroup.length === 0) return null;
        const tree = buildChangesTree(inGroup);
        const expanded = wanted ?? new Set(collectDirectoryPaths(tree));
        const rows = flattenChangesTree(tree, expanded);
        for (const row of rows) {
          if (row.kind === "directory") {
            items.push({
              key: `${group}:${row.key}`,
              kind: "directory",
              path: row.directory.path,
              depth: row.depth,
              expanded: expanded.has(row.directory.path),
            });
          } else {
            items.push({
              key: `${group}:${row.key}`,
              kind: "file",
              path: row.file.path,
              depth: row.depth,
            });
          }
        }
        return { group, changes: inGroup, rows, expanded };
      })
      .filter((entry): entry is NonNullable<typeof entry> => entry !== null);

    // Same-named paths inside a group read with the folders that separate them.
    const disambiguation = new Map<string, Map<string, string>>();
    for (const entry of entries) {
      disambiguation.set(
        entry.group,
        getDisambiguatingFolders(
          entry.rows
            .filter((row) => row.kind === "file")
            .map((row) => row.file.path),
        ),
      );
    }
    return { groups: entries, items, disambiguation };
  }, [changes, groups, expandedDirectories]);

  const cursor = activePath ?? selectedPath ?? rendered.items[0]?.path ?? null;

  const focusItem = (index: number) => {
    const item = rendered.items[index];
    if (!item) return;
    const selector =
      item.kind === "directory"
        ? `[data-directory-path="${item.path}"]`
        : `[data-change-path="${item.path}"]`;
    containerRef.current?.querySelector<HTMLElement>(selector)?.focus();
    setActivePath(item.path);
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const target = (event.target as HTMLElement).closest<HTMLElement>(
      "[role='treeitem']",
    );
    const path = target?.dataset.changePath ?? target?.dataset.directoryPath;
    if (!path) return;
    const index = rendered.items.findIndex((item) => item.path === path);
    if (index < 0) return;
    const item = rendered.items[index];

    switch (event.key) {
      case "ArrowDown":
        event.preventDefault();
        focusItem(index + 1);
        break;
      case "ArrowUp":
        event.preventDefault();
        focusItem(index - 1);
        break;
      case "ArrowRight":
        event.preventDefault();
        if (item.kind === "directory" && !item.expanded)
          onToggleDirectory?.(item.path, true);
        else focusItem(index + 1);
        break;
      case "ArrowLeft":
        event.preventDefault();
        if (item.kind === "directory" && item.expanded)
          onToggleDirectory?.(item.path, false);
        else focusItem(Math.max(index - 1, 0));
        break;
      case "Home":
        event.preventDefault();
        focusItem(0);
        break;
      case "End":
        event.preventDefault();
        focusItem(rendered.items.length - 1);
        break;
      case "Enter":
      case " ":
        event.preventDefault();
        if (item.kind === "directory")
          onToggleDirectory?.(item.path, !item.expanded);
        else {
          const change = changes.find(
            (candidate) => candidate.path === item.path,
          );
          if (change) onSelect?.(change);
        }
        break;
      default:
    }
  };

  if (rendered.groups.length === 0) {
    return (
      <div
        ref={containerRef}
        data-slot="git-changes-panel"
        aria-label={strings.changesLabel}
        className={cn("flex min-h-0 flex-1 flex-col", className)}
        {...props}
      >
        <p
          data-slot="git-changes-clean"
          className="px-3 py-4 typography-meta text-muted-foreground"
        >
          {strings.noChangesDescription}
        </p>
      </div>
    );
  }

  return (
    <div
      ref={containerRef}
      data-slot="git-changes-panel"
      role="tree"
      aria-label={strings.changesLabel}
      onKeyDown={handleKeyDown}
      onFocusCapture={(event) => {
        const target = (event.target as HTMLElement).closest<HTMLElement>(
          "[role='treeitem']",
        );
        const path =
          target?.dataset.changePath ?? target?.dataset.directoryPath;
        if (path) setActivePath(path);
      }}
      className={cn("flex min-h-0 flex-1 flex-col overflow-y-auto", className)}
      {...props}
    >
      {rendered.groups.map(
        ({ group, changes: groupChanges, rows, expanded: openDirectories }) => {
          const isOpen = open.has(group);
          const folders = rendered.disambiguation.get(group)!;
          return (
            <Collapsible
              key={group}
              data-slot="git-changes-group"
              data-group={group}
              open={isOpen}
              className="shrink-0"
            >
              <GroupHeading
                group={group}
                count={groupChanges.length}
                open={isOpen}
                strings={strings}
                onToggle={(next) => onToggleGroup?.(group, next)}
              />
              {isOpen ? (
                <CollapsibleContent
                  role="group"
                  aria-label={strings[group]}
                  className="min-w-0 pb-1"
                >
                  {rows.map((row) =>
                    row.kind === "directory" ? (
                      <DirectoryRow
                        key={row.key}
                        path={row.directory.path}
                        label={row.label}
                        depth={row.depth}
                        count={row.directory.files.length}
                        expanded={openDirectories.has(row.directory.path)}
                        active={cursor === row.label}
                        icon={renderRowIcon?.(
                          {
                            kind: "directory",
                            path: row.directory.path,
                            name: row.directory.name,
                          },
                          openDirectories.has(row.directory.path),
                        )}
                        onSelect={(next) =>
                          onToggleDirectory?.(row.directory.path, next)
                        }
                      />
                    ) : (
                      <div key={row.key} className="contents">
                        <GitChangeRow
                          change={row.file}
                          depth={row.depth}
                          indentPx={8 + row.depth * TREE_INDENT_PX}
                          icon={renderRowIcon?.(
                            { kind: "file", change: row.file },
                            true,
                          )}
                          directory={folders.get(row.file.path)}
                          selected={selectedPath === row.file.path}
                          active={cursor === row.file.path}
                          busy={pending.has(row.file.path)}
                          actions={readOnly ? [] : undefined}
                          onSelect={onSelect}
                          onAction={onAction}
                        />
                      </div>
                    ),
                  )}
                </CollapsibleContent>
              ) : null}
            </Collapsible>
          );
        },
      )}
    </div>
  );
}
