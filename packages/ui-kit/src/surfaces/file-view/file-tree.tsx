// derived from: openchamber/packages/ui/src/components/views/FilesView.tsx @ 2b94db847
// The tree region of the file surface: it flattens the caller's nodes by
// expansion, paints one `FileTreeRow` per visible node, and carries the ARIA
// tree semantics with a roving tab index. Adapted to the kit's seams: no
// virtualizer, no store, no lazy-load policy — expansion, selection and which
// directories are in flight all arrive as props and leave as callbacks.
import * as React from "react";

import { Button } from "../../components/button";
import { useUiKitStrings } from "../../i18n";
import { cn } from "../../lib/utils";
import { ScrollableOverlay } from "../../components/ScrollableOverlay";
import { EmptyState } from "../empty-state";
import { FileTreeEditRow, FileTreeRow } from "./file-tree-row-parts";
import { FileTreeRowMenu } from "./file-tree-menu";
import type {
  FileNode,
  FileTreeEditing,
  FileTreeRowActions,
  FileTreeRowIconRenderer,
  FileViewState,
} from "./types";

export interface FileTreeProps extends Omit<React.ComponentProps<"div">, "onSelect" | "onToggle" | "children"> {
  /** Top-level nodes. A directory's children arrive through `children`. */
  nodes: readonly FileNode[];
  /** Expanded directory paths. A collapsed directory renders no children. */
  expandedPaths?: readonly string[];
  selectedPath?: string | null;
  /** Paths whose children are in flight; their rows show a pending expander. */
  pendingPaths?: readonly string[];
  /** Row actions, per node. A node without actions gets no affordance at all. */
  rowActions?: FileTreeRowActions;
  /**
   * The consumer's per-row kind glyph (design D3): rendered in place of the
   * default folder/file icon when it returns a node; `undefined` keeps the
   * kit's glyph. The expander chevron and pending loader stay kit-owned.
   */
  renderRowIcon?: FileTreeRowIconRenderer;
  /**
   * One inline editing session (design D2): the tree renders a single input
   * row — replacing the `replacePath` row, or inserted as the `parentPath`'s
   * first child row — and reports commit/cancel through its callbacks.
   */
  editing?: FileTreeEditing;
  /** The tree's own state, rendered as an empty, loading, or error region. */
  state?: FileViewState;
  /** Retry for the error state; without it the state shows no action. */
  onRetry?: () => void;
  /** Refresh for the empty state's nudge. */
  onRefresh?: () => void;
  onSelect?: (node: FileNode) => void;
  onActivate?: (node: FileNode) => void;
  onToggle?: (node: FileNode, expanded: boolean) => void;
  /** A directory opened for the first time; the caller loads and re-renders. */
  onRequestChildren?: (node: FileNode) => void;
  rowBasePaddingPx?: number;
}

interface VisibleRow {
  node: FileNode;
  depth: number;
  expanded: boolean;
  pending: boolean;
}

function collectVisibleRows(
  nodes: readonly FileNode[],
  expanded: ReadonlySet<string>,
  pending: ReadonlySet<string>,
  depth = 0,
  out: VisibleRow[] = [],
): VisibleRow[] {
  for (const node of nodes) {
    const isDirectory = node.type === "directory";
    const isExpanded = isDirectory && expanded.has(node.path);
    out.push({ node, depth, expanded: isExpanded, pending: pending.has(node.path) });
    if (isExpanded && node.children) {
      collectVisibleRows(node.children, expanded, pending, depth + 1, out);
    }
  }
  return out;
}

/**
 * One row list, one scroller, one tab stop. `role="tree"` with `treeitem` rows
 * at `aria-level`, arrow keys moving the cursor, Right and Left expanding and
 * collapsing directories, Enter activating the row under the cursor.
 */
export function FileTree({
  nodes,
  expandedPaths,
  selectedPath,
  pendingPaths,
  rowActions,
  renderRowIcon,
  editing,
  state = { status: "ready" },
  onRetry,
  onRefresh,
  onSelect,
  onActivate,
  onToggle,
  onRequestChildren,
  rowBasePaddingPx,
  className,
  ...props
}: FileTreeProps) {
  const strings = useUiKitStrings().fileView;
  const containerRef = React.useRef<HTMLDivElement | null>(null);
  const [activePath, setActivePath] = React.useState<string | null>(selectedPath ?? nodes[0]?.path ?? null);

  const rows = React.useMemo(
    () => collectVisibleRows(nodes, new Set(expandedPaths ?? []), new Set(pendingPaths ?? [])),
    [nodes, expandedPaths, pendingPaths],
  );

  const cursor = activePath ?? selectedPath ?? rows[0]?.node.path ?? null;

  // Rows render in `rows` order, so the DOM order is the row order.
  const rowElements = () =>
    Array.from(containerRef.current?.querySelectorAll<HTMLElement>('[role="treeitem"]') ?? []);

  const moveTo = (index: number) => {
    const row = rows[index];
    if (!row) return;
    rowElements()[index]?.focus();
    setActivePath(row.node.path);
  };

  const indexOf = (row: VisibleRow) => rows.findIndex((candidate) => candidate.node.path === row.node.path);

  const rowUnderEvent = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const path = (event.target as HTMLElement).closest<HTMLElement>("[data-path]")?.dataset.path;
    if (!path) return undefined;
    return rows.find((row) => row.node.path === path);
  };

  /** Expand a collapsed directory, or move to its first child when already open. */
  const openOrAdvance = (row: VisibleRow, index: number) => {
    if (row.node.type === "directory" && !row.expanded) {
      setActivePath(row.node.path);
      onToggle?.(row.node, true);
      if (row.node.children === undefined) onRequestChildren?.(row.node);
      return;
    }
    moveTo(index + 1);
  };

  /** Collapse an open directory, or move the cursor up to its parent. */
  const collapseOrRetreat = (row: VisibleRow, index: number) => {
    if (row.node.type === "directory" && row.expanded) {
      setActivePath(row.node.path);
      onToggle?.(row.node, false);
      return;
    }
    for (let cursorIndex = index - 1; cursorIndex >= 0; cursorIndex -= 1) {
      if (rows[cursorIndex].depth < row.depth) {
        moveTo(cursorIndex);
        return;
      }
    }
  };

  const activateRow = (row: VisibleRow) => {
    onSelect?.(row.node);
    if (row.node.type === "directory") {
      onToggle?.(row.node, !row.expanded);
      if (row.node.children === undefined && !row.expanded) onRequestChildren?.(row.node);
    } else {
      onActivate?.(row.node);
    }
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const row = rowUnderEvent(event);
    if (!row) return;
    const index = indexOf(row);

    switch (event.key) {
      case "ArrowDown":
        event.preventDefault();
        moveTo(index + 1);
        break;
      case "ArrowUp":
        event.preventDefault();
        moveTo(index - 1);
        break;
      case "ArrowRight":
        event.preventDefault();
        openOrAdvance(row, index);
        break;
      case "ArrowLeft":
        event.preventDefault();
        collapseOrRetreat(row, index);
        break;
      case "Home":
        event.preventDefault();
        moveTo(0);
        break;
      case "End":
        event.preventDefault();
        moveTo(rows.length - 1);
        break;
      case "Enter":
      case " ":
        event.preventDefault();
        activateRow(row);
        break;
      default:
    }
  };

  const shell = (children: React.ReactNode) => (
    <div
      ref={containerRef}
      data-slot="file-tree"
      role="tree"
      aria-label={strings.treeLabel}
      onKeyDown={handleKeyDown}
      onFocusCapture={(event) => {
        const path = (event.target as HTMLElement).closest<HTMLElement>("[data-path]")?.dataset.path;
        if (path) setActivePath(path);
      }}
      className={cn("flex min-h-0 flex-1 flex-col", className)}
      {...props}
    >
      {children}
    </div>
  );

  const treeRow = (row: VisibleRow) => (
    <FileTreeRowMenu key={row.node.path} node={row.node} actions={rowActions?.(row.node)}>
      <FileTreeRow
        node={row.node}
        depth={row.depth}
        expanded={row.expanded}
        pending={row.pending}
        selected={selectedPath === row.node.path}
        active={cursor === row.node.path}
        actions={rowActions?.(row.node)}
        basePaddingPx={rowBasePaddingPx}
        icon={renderRowIcon?.(row.node, row.expanded)}
        onSelect={onSelect}
        onActivate={onActivate}
        onToggle={onToggle}
      />
    </FileTreeRowMenu>
  );

  // One editing session at a time; the key follows the session's mode and
  // target so switching sessions remounts the input while a re-open of the
  // same target (a failed commit's error) keeps the row alive.
  const editRow = (session: FileTreeEditing, depth: number) => (
    <FileTreeEditRow
      key={
        session.replacePath !== undefined
          ? `file-tree-edit:rename:${session.replacePath}`
          : `file-tree-edit:create:${session.parentPath ?? ""}`
      }
      depth={depth}
      initialName={session.initialName}
      error={session.error}
      basePaddingPx={rowBasePaddingPx}
      onSubmit={session.onSubmit}
      onCancel={session.onCancel}
    />
  );

  if (state.status === "loading" && rows.length === 0) {
    return shell(<EmptyState icon="loader" title={strings.loadingTitle} />);
  }

  if (state.status === "error") {
    return shell(
      <EmptyState
        icon="error-warning"
        title={strings.errorTitle}
        description={state.message ?? strings.errorDescription}
        action={
          onRetry ? (
            <Button size="xs" variant="outline" onClick={onRetry}>
              {strings.retry}
            </Button>
          ) : undefined
        }
      />,
    );
  }

  if (rows.length === 0) {
    return shell(
      <EmptyState
        icon="folder-2"
        title={strings.emptyTitle}
        description={strings.emptyDescription}
        action={
          onRefresh ? (
            <Button size="xs" variant="outline" onClick={onRefresh}>
              {strings.refresh}
            </Button>
          ) : undefined
        }
      />,
    );
  }

  return shell(
    <ScrollableOverlay
      data-slot="file-tree-scroll"
      className="min-h-0 flex-1 px-1 py-1"
      disableHorizontal
      preventOverscroll
    >
      {rows.flatMap((row) => {
        // Rename: the input replaces the row outright — no menu, no treeitem.
        if (editing && editing.replacePath !== undefined) {
          if (editing.replacePath === row.node.path) return [editRow(editing, row.depth)];
          return [treeRow(row)];
        }
        const rendered = treeRow(row);
        // Create: the input goes in as the parent's first child row, even
        // when the parent's children are collapsed or unloaded.
        if (editing && editing.parentPath === row.node.path) {
          return [rendered, editRow(editing, row.depth + 1)];
        }
        return [rendered];
      })}
    </ScrollableOverlay>,
  );
}
