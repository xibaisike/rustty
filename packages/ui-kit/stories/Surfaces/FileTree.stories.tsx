import type { Meta, StoryObj } from "@storybook/react";

import {
  FileTree,
  type FileTreeProps,
} from "../../src/surfaces/file-view/file-tree";
import type { FileTreeRowAction } from "../../src/surfaces/file-view/types";
import { docs, source } from "../lib/story-docs";
import { fileTreeArgTypes, ROWS, rowActions } from "./FileTree/utils";

const meta = {
  title: "Surfaces/FileTree",
  component: FileTree,
  tags: ["autodocs"],
  parameters: docs(
    "A controlled workspace tree. It reads `nodes` and the expanded/selected/pending path sets, and reports intent through `onSelect`, `onActivate`, `onToggle` and `onRequestChildren`; it never fetches, expands on its own, or mutates a node. A directory whose children are in flight keeps its row and shows a pending expander. A node without `rowActions` gets no overflow affordance at all. Two consumer seams keep caller policy out of the kit: `renderRowIcon` paints each row's kind glyph (icon theming), and `editing` renders one inline input row for a create/rename the caller owns.",
    `import { FileTree } from "@ttyx/ui-kit";

<FileTree
  nodes={nodes}
  expandedPaths={expanded}
  selectedPath={selected}
  pendingPaths={pending}
  rowActions={(node) => [
    { id: "open", label: "Open", onSelect: () => open(node) },
    { id: "delete", label: "Delete", destructive: true, onSelect: () => remove(node) },
  ]}
  renderRowIcon={(node, expanded) => <ThemedGlyph node={node} expanded={expanded} />}
  editing={editing}
  onSelect={setSelected}
  onToggle={(node, open) => setExpanded(toggle(open, node.path))}
  onRequestChildren={(node) => load(node)}
/>;`,
  ),
  argTypes: fileTreeArgTypes,
  // Required-prop default for the render-only stories (`States`): every story
  // that paints a tree of its own supplies the real nodes.
  args: {
    nodes: ROWS,
    selectedPath: "src/app.ts",
    rowActions: (_node) =>
      [
        { id: "open", label: "Open", onSelect: () => {} },
        {
          id: "delete",
          label: "Delete",
          destructive: true,
          onSelect: () => {},
        },
      ] as FileTreeRowAction[],
  },
  decorators: [
    (Story) => (
      <div style={{ width: 450 }}>
        <Story />
      </div>
    ),
  ],
  excludeStories: ["DefaultStory"],
} satisfies Meta<typeof FileTree>;

export default meta;
type Story = StoryObj<typeof meta>;

/**
 * The meta's defaults, with no args and no source of its own: `nodes: []`
 * renders the empty state, and because this story declares no
 * `parameters.docs.source`, its "Show code" falls back to the canonical
 * snippet in `meta.parameters.docs.source.code`.
 */
export const DefaultStory: Story = {
  render(args: FileTreeProps) {
    return <FileTree {...args} />;
  },
};

export const Populated: Story = {
  args: {
    nodes: ROWS,
    expandedPaths: ["src"],
    selectedPath: "src/app.ts",
    pendingPaths: ["docs"],
    rowActions: (node) => rowActions(node),
  },
  ...source(`<FileTree
  nodes={nodes}
  expandedPaths={["src"]}
  selectedPath="src/app.ts"
  pendingPaths={["docs"]}
  rowActions={(node) => rowActions(node)}
  onSelect={setSelected}
  onToggle={(node, open) => setExpanded(toggle(open, node.path))}
  onRequestChildren={(node) => load(node)}
/>`),
};

/** Everything collapsed but the root, so the expander affordances show. */
export const Collapsed: Story = {
  args: { nodes: ROWS, expandedPaths: [] },
  ...source(`<FileTree nodes={nodes} expandedPaths={[]} />`),
};

/** Loading, error and empty are the same region at different moments. */
export const States: Story = {
  render: () => (
    <div className="flex gap-3">
      <div className="h-52 w-60 border">
        <FileTree nodes={[]} state={{ status: "loading" }} />
      </div>
      <div className="h-52 w-60 border">
        <FileTree
          nodes={[]}
          state={{ status: "error", message: "workspace offline" }}
          onRetry={() => {}}
        />
      </div>
      <div className="h-52 w-60 border">
        <FileTree nodes={[]} onRefresh={() => {}} />
      </div>
    </div>
  ),
  ...source(`<FileTree nodes={[]} state={{ status: "loading" }} />
<FileTree nodes={[]} state={{ status: "error", message: "workspace offline" }} onRetry={reload} />
<FileTree nodes={[]} onRefresh={reload} />`),
};
