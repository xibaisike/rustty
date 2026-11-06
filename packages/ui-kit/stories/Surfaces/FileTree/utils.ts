import type { Meta } from "@storybook/react";

import type { FileTree } from "../../../src/surfaces/file-view/file-tree";
import type {
  FileNode,
  FileTreeRowAction,
} from "../../../src/surfaces/file-view/types";

/**
 * The workspace every FileTree page reads: one directory with a status rollup,
 * files carrying each git status, and an unread directory that keeps its
 * expander without any children.
 */
export const ROWS: readonly FileNode[] = [
  {
    path: "src",
    name: "src",
    type: "directory",
    badge: { modified: 1, added: 2 },
    children: [
      {
        path: "src/app.ts",
        name: "app.ts",
        type: "file",
        status: "git-modified",
      },
      {
        path: "src/panel.ts",
        name: "panel.ts",
        type: "file",
        status: "git-added",
      },
      {
        path: "src/removed.ts",
        name: "removed.ts",
        type: "file",
        status: "git-deleted",
      },
      { path: "src/ws.ts", name: "ws.ts", type: "file" },
    ],
  },
  { path: "docs", name: "docs", type: "directory", hasChildren: true },
  { path: "Cargo.toml", name: "Cargo.toml", type: "file" },
];

/**
 * Four actions, so a row shows two inline and folds the rest into the
 * overflow; the last one is destructive, so the menus carry both variants.
 * A real caller decides these — the kit only renders them.
 */
export const rowActions = (node: FileNode): FileTreeRowAction[] => [
  { id: "open", label: "Open", onSelect: () => console.log("open", node.path) },
  {
    id: "copy",
    label: "Copy path",
    onSelect: () => console.log("copy", node.path),
  },
  {
    id: "rename",
    label: "Rename",
    onSelect: () => console.log("rename", node.path),
  },
  {
    id: "delete",
    label: "Delete",
    destructive: true,
    onSelect: () => console.log("delete", node.path),
  },
];

/**
 * The tree surface's own props, documented once and shared by every FileTree
 * page: the overview, the row icons and the inline editing pages are all the
 * same component, so their tables should not drift apart.
 */
export const fileTreeArgTypes = {
  nodes: {
    control: false,
    description:
      "Top-level nodes. A directory's children arrive through `children`.",
  },
  expandedPaths: {
    control: false,
    description:
      "Expanded directory paths. A collapsed directory renders no children.",
  },
  selectedPath: {
    control: "text",
    description: "The selected row; selection is a face, not focus.",
  },
  pendingPaths: {
    control: false,
    description:
      "Paths whose children are in flight; their rows show a pending expander.",
  },
  rowActions: {
    control: false,
    description:
      "Per-node actions. A node without actions gets no overflow affordance.",
  },
  renderRowIcon: {
    control: false,
    description:
      "The consumer's per-row kind glyph, rendered in place of the default folder/file icon; `undefined` keeps the kit's glyph. The expander chevron and pending loader stay kit-owned.",
  },
  editing: {
    control: false,
    description:
      "One inline editing session: an input row replacing the `replacePath` row, or inserted as the `parentPath`'s first child row. Enter commits the trimmed name, Escape and blur cancel.",
  },
  state: {
    control: false,
    description: "The tree's own state: ready, loading, error or empty.",
  },
  onRetry: {
    action: "retry",
    description:
      "Retry for the error state; without it the state shows no action.",
  },
  onRefresh: {
    action: "refresh",
    description: "Refresh for the empty state's nudge.",
  },
  onSelect: {
    action: "selected",
    description: "A row was clicked (single click).",
  },
  onActivate: {
    action: "activated",
    description: "A row was activated (double click or Enter).",
  },
  onToggle: {
    action: "toggled",
    description: "A directory asked to expand or collapse.",
  },
  onRequestChildren: {
    action: "childrenRequested",
    description:
      "A directory opened for the first time; the caller loads and re-renders.",
  },
  rowBasePaddingPx: {
    control: "number",
    description: "Base indent for depth 0, in pixels.",
  },
} satisfies Meta<typeof FileTree>["argTypes"];
