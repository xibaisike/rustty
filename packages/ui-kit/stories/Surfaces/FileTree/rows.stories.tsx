import type { Meta, StoryObj } from "@storybook/react";

import {
  FileTreeOverflowMenu,
  FileTreeRowMenu,
} from "../../../src/surfaces/file-view/file-tree-menu";
import {
  FileTreeEditRow,
  FileTreeRow,
} from "../../../src/surfaces/file-view/file-tree-row-parts";
import { FilePathHeader } from "../../../src/surfaces/file-view/path-header";
import { docs, source } from "../../lib/story-docs";
import { ROWS, rowActions } from "./utils";

const meta = {
  title: "Surfaces/FileTree/Rows",
  component: FileTreeRow,
  tags: ["autodocs"],
  parameters: docs(
    "The parts a row is made of, composed by hand: `FilePathHeader` locates the file above the list, `FileTreeRow` paints one node (expander, kind glyph, name, status letter or rollup badge, hover actions), `FileTreeRowMenu` gives a row its right-click menu, `FileTreeEditRow` is the inline input, and `FileTreeOverflowMenu` is the folded remainder on its own. These are what a consumer composes when the kit's row list is not the shape it needs; `FileTree` paints this same anatomy row by row. Hover a row to see the actions reach in over the meta and mask the label's tail without moving anything.",
    `import { FilePathHeader, FileTreeRow, FileTreeRowMenu } from "@ttyx/ui-kit";

<FilePathHeader path="src/app.ts" candidates={["packages/ui/src/app.ts"]} />

<FileTreeRowMenu node={node} actions={rowActions(node)}>
  <FileTreeRow node={node} depth={1} selected actions={rowActions(node)} />
</FileTreeRowMenu>;`,
  ),
  argTypes: {
    node: {
      control: false,
      description:
        "The node to paint: name, kind, git status and rollup badge all come from it.",
    },
    depth: {
      control: "number",
      description:
        "Indent depth; the row's padding is derived from it and `basePaddingPx`.",
    },
    expanded: {
      control: "boolean",
      description:
        "A directory's expansion: the chevron rotates. A row never renders children.",
    },
    selected: {
      control: "boolean",
      description: "The selected face, independent of the keyboard cursor.",
    },
    active: {
      control: "boolean",
      description:
        "The keyboard cursor: the one row in the tree's tab sequence.",
    },
    pending: {
      control: "boolean",
      description:
        "A directory's children are in flight, so the expander is a loader.",
    },
    actions: {
      control: false,
      description:
        "Hover actions: the first two render inline, the rest fold into the overflow menu.",
    },
    icon: {
      control: false,
      description:
        "The caller's kind glyph, in place of the kit's folder/file icon.",
    },
    basePaddingPx: {
      control: "number",
      description: "Base indent for depth 0, in pixels.",
    },
    onSelect: { action: "selected", description: "A row was clicked." },
    onActivate: {
      action: "activated",
      description: "A file row was activated.",
    },
    onToggle: {
      action: "toggled",
      description: "A directory row asked to expand or collapse.",
    },
  },
  args: { node: ROWS[0], depth: 0 },
} satisfies Meta<typeof FileTreeRow>;

export default meta;
type Story = StoryObj<typeof meta>;

const files = ROWS[0].children ?? [];

function RowAnatomy() {
  return (
    <div className="flex w-80 flex-col gap-4">
      <FilePathHeader
        path="src/app.ts"
        candidates={["packages/ui/src/app.ts"]}
      />

      <div className="flex flex-col gap-0.5">
        <FileTreeRow node={ROWS[0]} depth={0} expanded />
        {files.map((node, index) => (
          <FileTreeRowMenu
            key={node.path}
            node={node}
            actions={rowActions(node)}
          >
            <FileTreeRow
              node={node}
              depth={1}
              selected={index === 0}
              active={index === 1}
              actions={rowActions(node)}
            />
          </FileTreeRowMenu>
        ))}
        <FileTreeRow node={{ ...ROWS[1], children: [] }} depth={0} pending />
        <FileTreeEditRow
          depth={1}
          initialName="untitled.txt"
          onSubmit={(name) => console.log("submit", name)}
          onCancel={() => console.log("cancel")}
        />
        <FileTreeEditRow
          depth={0}
          initialName="app.ts"
          error="A file with that name already exists"
          onSubmit={(name) => console.log("submit", name)}
          onCancel={() => console.log("cancel")}
        />
      </div>

      <div className="flex items-center gap-2">
        <span className="typography-meta text-muted-foreground">
          overflow alone:
        </span>
        <FileTreeOverflowMenu
          node={ROWS[2]}
          actions={rowActions(ROWS[2])}
          label="More actions"
        />
      </div>
    </div>
  );
}

export const Anatomy: Story = {
  render: () => <RowAnatomy />,
  ...source(`<FilePathHeader path="src/app.ts" candidates={["packages/ui/src/app.ts"]} />

<FileTreeRowMenu node={node} actions={rowActions(node)}>
  <FileTreeRow node={node} depth={1} selected actions={rowActions(node)} />
</FileTreeRowMenu>

<FileTreeRow node={directory} depth={0} pending />
<FileTreeEditRow depth={1} initialName="untitled.txt" onSubmit={commit} onCancel={cancel} />
<FileTreeEditRow depth={0} initialName="app.ts" error="A file with that name already exists" onSubmit={commit} onCancel={cancel} />
<FileTreeOverflowMenu node={file} actions={rowActions(file)} label="More actions" />`),
};
