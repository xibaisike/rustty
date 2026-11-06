import type { Meta } from "@storybook/react";

import type { FileView } from "../../../src/surfaces/file-view/file-view";
import type {
  FileNode,
  FileTreeRowAction,
} from "../../../src/surfaces/file-view/types";

/**
 * A workspace shaped like ttyx's own: a `src` tree with a couple of changed
 * files, an unread `docs` directory, and a nested crate. Fixtures are local —
 * a story never reaches the network.
 */
export const SEED: readonly FileNode[] = [
  {
    path: "src",
    name: "src",
    type: "directory",
    badge: { modified: 2, added: 1 },
    children: [
      {
        path: "src/api.rs",
        name: "api.rs",
        type: "file",
        status: "git-modified",
        extension: "rs",
      },
      {
        path: "src/git_service.rs",
        name: "git_service.rs",
        type: "file",
        status: "git-modified",
        extension: "rs",
      },
      { path: "src/ws.rs", name: "ws.rs", type: "file", extension: "rs" },
      {
        path: "src/snapshot.rs",
        name: "snapshot.rs",
        type: "file",
        status: "git-added",
        extension: "rs",
      },
    ],
  },
  { path: "docs", name: "docs", type: "directory", hasChildren: true },
  {
    path: "packages",
    name: "packages",
    type: "directory",
    children: [
      {
        path: "packages/app",
        name: "app",
        type: "directory",
        children: [
          {
            path: "packages/app/package.json",
            name: "package.json",
            type: "file",
          },
          {
            path: "packages/app/vite.config.ts",
            name: "vite.config.ts",
            type: "file",
            status: "git-deleted",
          },
        ],
      },
      {
        path: "packages/ui-kit",
        name: "ui-kit",
        type: "directory",
        children: [
          {
            path: "packages/ui-kit/package.json",
            name: "package.json",
            type: "file",
          },
        ],
      },
    ],
  },
  { path: "Cargo.toml", name: "Cargo.toml", type: "file" },
  { path: "README.md", name: "README.md", type: "file" },
];

/** What a caller's fetch resolves for the unread directory in `SEED`. */
export const LAZY_CHILDREN: Record<string, readonly FileNode[]> = {
  docs: [
    { path: "docs/architecture.md", name: "architecture.md", type: "file" },
    { path: "docs/dock.md", name: "dock.md", type: "file" },
  ],
};

/**
 * The actions a caller gives every row: directories can create and delete,
 * files can copy, reveal, rename and delete. A real caller decides these — the
 * kit only renders them.
 */
export function actionsFor(
  node: FileNode,
  mutate: (message: string) => void,
): FileTreeRowAction[] {
  const reveal = {
    id: "reveal",
    label: "Reveal in finder",
    icon: "arrow-right-s" as const,
    onSelect: () => mutate(`reveal ${node.path}`),
  };
  if (node.type === "directory") {
    return [
      {
        id: "new-file",
        label: "New file",
        icon: "add" as const,
        onSelect: () => mutate(`new file in ${node.path}`),
      },
      reveal,
      {
        id: "delete",
        label: "Delete",
        icon: "close" as const,
        destructive: true,
        onSelect: () => mutate(`delete ${node.path}`),
      },
    ];
  }
  return [
    {
      id: "copy-path",
      label: "Copy path",
      icon: "check" as const,
      onSelect: () => mutate(`copied ${node.path}`),
    },
    reveal,
    {
      id: "rename",
      label: "Rename",
      onSelect: () => mutate(`rename ${node.path}`),
    },
    {
      id: "delete",
      label: "Delete",
      icon: "close" as const,
      destructive: true,
      onSelect: () => mutate(`delete ${node.path}`),
    },
  ];
}

/**
 * The whole file surface's own props, documented once and shared by every
 * FileView page.
 */
export const fileViewArgTypes = {
  nodes: { control: false, description: "Top-level workspace nodes." },
  expandedPaths: { control: false, description: "Expanded directory paths." },
  selectedPath: {
    control: "text",
    description: "The selected file, mirrored by the path header.",
  },
  pendingPaths: {
    control: false,
    description: "Directories whose children are in flight.",
  },
  state: {
    control: false,
    description: "Tree state: ready, loading, error or empty.",
  },
  path: {
    control: "text",
    description:
      "Located path shown in the header. Defaults to the selected node.",
  },
  candidates: {
    control: false,
    description: "Locations the header tells the shown path apart from.",
  },
  showTree: {
    control: "boolean",
    description: "Hide the tree to give the pane the whole surface.",
    table: { defaultValue: { summary: "true" } },
  },
  treeWidth: {
    control: "text",
    description: "Width of the tree region; the content takes the rest.",
  },
  headerActions: {
    control: false,
    description: "Actions in the header, beside the path.",
  },
  toolbar: {
    control: false,
    description: "The caller's controls in the strip under the header.",
  },
  toolbarLabel: {
    control: "text",
    description: "Accessible label for the toolbar strip.",
  },
  rowActions: { control: false, description: "Per-node row actions." },
  treeClassName: {
    control: false,
    description: "Extra classes on the tree region.",
  },
  contentClassName: {
    control: false,
    description: "Extra classes on the content region.",
  },
  onNavigate: {
    action: "navigated",
    description:
      "A path crumb was activated; empty string means workspace root.",
  },
  onSelect: { action: "selected", description: "A row was selected." },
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
    description: "A directory opened for the first time.",
  },
  onRetry: {
    action: "retry",
    description: "Retry for the tree's error state.",
  },
  onRefresh: {
    action: "refresh",
    description: "Refresh for the tree's empty state.",
  },
  children: {
    control: false,
    description: "The pane the consumer owns: an editor, a preview, anything.",
  },
} satisfies Meta<typeof FileView>["argTypes"];
