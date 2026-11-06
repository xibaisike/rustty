import type { Meta, StoryObj } from "@storybook/react";

import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "../../src/components/context-menu";
import { docs, source } from "../lib/story-docs";

const meta = {
  title: "Primitives/ContextMenu",
  component: ContextMenu,
  tags: ["autodocs"],
  parameters: docs(
    "A menu opened by right-click or Shift+F10. It shares the dropdown's item grammar and styling, so the same anchors, focus handling and destructive intent apply. Use it for actions on a row that already exists; use `DropdownMenu` when there is a visible trigger button.",
    `import {
  ContextMenu, ContextMenuContent, ContextMenuItem,
  ContextMenuSeparator, ContextMenuTrigger,
} from "@ttyx/ui-kit";

<ContextMenu>
  <ContextMenuTrigger>
    <div className="rounded-xl border p-8">Right-click here</div>
  </ContextMenuTrigger>
  <ContextMenuContent className="w-48">
    <ContextMenuItem>Copy path</ContextMenuItem>
    <ContextMenuSeparator />
    <ContextMenuItem>Delete</ContextMenuItem>
  </ContextMenuContent>
</ContextMenu>;`,
    {
      subcomponents: {
        ContextMenuTrigger,
        ContextMenuContent,
        ContextMenuItem,
        ContextMenuSeparator,
      },
    },
  ),
  argTypes: {
    children: {
      control: false,
      description: "A `ContextMenuTrigger` and the `ContextMenuContent`.",
    },
  },
} satisfies Meta<typeof ContextMenu>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Right-click (or Shift+F10) opens it; the item grammar is the dropdown's. */
export const Default: Story = {
  render: () => (
    <ContextMenu>
      <ContextMenuTrigger>
        <div className="oc-surface-elevated flex h-28 w-72 items-center justify-center rounded-xl border typography-meta text-muted-foreground">
          Right-click here
        </div>
      </ContextMenuTrigger>
      <ContextMenuContent className="w-48">
        <ContextMenuItem>Copy path</ContextMenuItem>
        <ContextMenuItem>Reveal in file manager</ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem>Open in new tab</ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  ),
  ...source(`<ContextMenu>
  <ContextMenuTrigger>
    <div className="rounded-xl border p-8">Right-click here</div>
  </ContextMenuTrigger>
  <ContextMenuContent className="w-48">
    <ContextMenuItem>Copy path</ContextMenuItem>
    <ContextMenuItem>Reveal in file manager</ContextMenuItem>
    <ContextMenuSeparator />
    <ContextMenuItem>Open in new tab</ContextMenuItem>
  </ContextMenuContent>
</ContextMenu>`),
};

/** On a file row: the trigger is the row itself, and the destructive item is
 *  visually separated from the reversible actions. */
export const OnAFileRow: Story = {
  render: () => (
    <ContextMenu>
      <ContextMenuTrigger>
        <div className="oc-raised flex w-72 items-center gap-2 rounded-md border px-2 py-1 typography-ui-label">
          <span className="text-muted-foreground">M</span>
          <span className="flex-1 truncate">src/main.rs</span>
          <span className="typography-micro text-muted-foreground">M</span>
        </div>
      </ContextMenuTrigger>
      <ContextMenuContent className="w-48">
        <ContextMenuItem>Open</ContextMenuItem>
        <ContextMenuItem>Copy relative path</ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem>Delete file</ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  ),
  ...source(`<ContextMenu>
  <ContextMenuTrigger>
    <FileTreeRow node={node} />
  </ContextMenuTrigger>
  <ContextMenuContent>
    <ContextMenuItem onSelect={open}>Open</ContextMenuItem>
    <ContextMenuItem onSelect={copyPath}>Copy relative path</ContextMenuItem>
    <ContextMenuSeparator />
    <ContextMenuItem onSelect={remove}>Delete file</ContextMenuItem>
  </ContextMenuContent>
</ContextMenu>`),
};
