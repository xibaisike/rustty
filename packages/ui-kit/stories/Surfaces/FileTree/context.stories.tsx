import type { Meta, StoryObj } from "@storybook/react";

import { Button } from "../../../src/components/button";
import { FileTreeRowMenu } from "../../../src/surfaces/file-view/file-tree-menu";
import type { FileTreeRowAction } from "../../../src/surfaces/file-view/types";
import { docs, source } from "../../lib/story-docs";
import { ROWS, rowActions } from "./utils";

const meta = {
  title: "Surfaces/FileTree/ContextMenu",
  component: FileTreeRowMenu,
  tags: ["autodocs"],
  parameters: docs(
    "The right-click affordance on its own. `FileTreeRowMenu` wraps one element and reads the same `FileTreeRowAction[]` the row's inline buttons and overflow menu read, so no affordance can drift from another; `additional` appends the caller's own entries after the row's. A row with no actions is returned untouched — no menu, no trigger, no handler — which is how a node without actions stays inert.",
    `import { FileTreeRowMenu } from "@ttyx/ui-kit";

<FileTreeRowMenu node={node} actions={rowActions(node)}>
  <span>{node.name}</span>
</FileTreeRowMenu>;`,
  ),
  argTypes: {
    node: {
      control: false,
      description:
        "The node the menu acts on; each entry receives it when chosen.",
    },
    actions: {
      control: false,
      description:
        "The row's own entries, in order. Omitted or empty leaves the child untouched.",
    },
    additional: {
      control: false,
      description:
        "Extra entries appended after the row's own (a caller's additions).",
    },
    children: {
      control: false,
      description:
        "The element the menu attaches to — the row, or any trigger a consumer composes.",
    },
  },
  args: {
    node: ROWS[0],
    children: <Button variant="outline">Right-click me</Button>,
  },
} satisfies Meta<typeof FileTreeRowMenu>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Right-click the box: the directory's four actions, including the destructive one. */
export const ContextMenu: Story = {
  render: () => (
    <FileTreeRowMenu node={ROWS[0]} actions={rowActions(ROWS[0])}>
      <Button variant="outline">Right-click me</Button>
    </FileTreeRowMenu>
  ),
  ...source(`<FileTreeRowMenu node={directory} actions={rowActions(directory)}>
  <Button variant="outline">Right-click me</Button>
</FileTreeRowMenu>`),
};

/**
 * A caller can append its own entries to a row's actions without owning the
 * row's list: `additional` lands after the kit-rendered entries.
 */
export const AdditionalEntries: Story = {
  render: () => {
    const node = ROWS[2];
    const reveal: FileTreeRowAction = {
      id: "reveal",
      label: "Reveal in file manager",
      onSelect: () => console.log("reveal", node.path),
    };
    return (
      <FileTreeRowMenu
        node={node}
        actions={rowActions(node)}
        additional={[reveal]}
      >
        <Button variant="outline">Right-click for five entries</Button>
      </FileTreeRowMenu>
    );
  },
  ...source(`<FileTreeRowMenu
  node={file}
  actions={rowActions(file)}
  additional={[{ id: "reveal", label: "Reveal in file manager", onSelect: reveal }]}
>
  <Button variant="outline">Right-click me</Button>
</FileTreeRowMenu>`),
};

/**
 * No actions, no menu: `FileTreeRowMenu` returns its child unchanged, so a
 * node the caller gives no actions has no affordance to discover — the box on
 * the left is inert while the one on the right is not.
 */
export const WithoutActions: Story = {
  render: () => (
    <div className="flex items-center gap-3">
      <FileTreeRowMenu node={ROWS[2]}>
        <Button variant="ghost">no actions</Button>
      </FileTreeRowMenu>
      <FileTreeRowMenu node={ROWS[2]} actions={rowActions(ROWS[2])}>
        <Button variant="outline">with actions</Button>
      </FileTreeRowMenu>
    </div>
  ),
  ...source(`<FileTreeRowMenu node={file}>
  <Button variant="ghost">no actions</Button>
</FileTreeRowMenu>`),
};
