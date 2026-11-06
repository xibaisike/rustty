import type { Meta, StoryObj } from "@storybook/react";
import { type KeyboardEvent, useState } from "react";

import { Button } from "../../../src/components/button";
import { FileTree } from "../../../src/surfaces/file-view/file-tree";
import type {
  FileNode,
  FileTreeEditing,
} from "../../../src/surfaces/file-view/types";
import { docs, source } from "../../lib/story-docs";
import { fileTreeArgTypes, ROWS } from "./utils";

const meta = {
  title: "Surfaces/FileTree/Editing",
  component: FileTree,
  tags: ["autodocs"],
  parameters: docs(
    "The inline-editing seam, owned by the consumer. One session at a time: `parentPath` inserts the input as the parent's first child row (create), `replacePath` replaces a row (rename). Enter commits the trimmed name, Escape and blur cancel, and a consumer error renders on the row. The input row is no `treeitem`: arrow navigation and the roving tab index skip it, and a menu-launched rename survives the closing popup's focus restore.",
    `const [editing, setEditing] = useState<FileTreeEditing | undefined>({
  parentPath: "src",          // or: replacePath: "src/app.ts"
  initialName: "untitled.txt",
  error: failedCommit?.message,
  onSubmit: (name) => commit(name),
  onCancel: () => setEditing(undefined),
});

<FileTree nodes={nodes} expandedPaths={["src"]} editing={editing} />;`,
  ),
  argTypes: fileTreeArgTypes,
  args: { nodes: [] },
} satisfies Meta<typeof FileTree>;

export default meta;
type Story = StoryObj<typeof meta>;

/** The row under the cursor renames as its own node, not a fixed one. */
function findFileNode(
  nodes: readonly FileNode[],
  path: string,
): FileNode | undefined {
  for (const node of nodes) {
    if (node.path === path) return node;
    const found = node.children ? findFileNode(node.children, path) : undefined;
    if (found) return found;
  }
  return undefined;
}

function EditingDemo() {
  const [editing, setEditing] = useState<FileTreeEditing | undefined>({
    parentPath: "src",
    initialName: "untitled.txt",
    onSubmit: (name) => {
      console.log("submit", name);
      setEditing(undefined);
    },
    onCancel: () => setEditing(undefined),
  });

  const startCreate = () =>
    setEditing({
      parentPath: "src",
      initialName: "untitled.txt",
      onSubmit: (name) => {
        console.log("submit", name);
        setEditing(undefined);
      },
      onCancel: () => setEditing(undefined),
    });
  const startRename = (path: string, error?: string) => {
    const node = findFileNode(ROWS, path);
    if (!node) return;
    setEditing({
      replacePath: node.path,
      initialName: node.name,
      error,
      onSubmit: (name) => {
        console.log("rename", node.path, "→", name);
        setEditing(undefined);
      },
      onCancel: () => setEditing(undefined),
    });
  };

  /**
   * Enter asks for a rename of the row under the cursor: the capture phase
   * sees the key before the tree's own Enter-activation, so the two never
   * race. Only a focused `treeitem` counts — Enter on an action button or in
   * the editing input still belongs to that control.
   */
  const renameOnEnter = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "Enter" || editing) return;
    const row = event.target as HTMLElement;
    if (!row.matches('[role="treeitem"]')) return;
    const path = row.dataset.path;
    if (!path) return;
    event.preventDefault();
    event.stopPropagation();
    startRename(path);
  };

  return (
    <div className="flex w-80 flex-col gap-2" onKeyDownCapture={renameOnEnter}>
      <div className="flex gap-2">
        <Button size="xs" variant="outline" onClick={startCreate}>
          Create in src
        </Button>
        <Button
          size="xs"
          variant="outline"
          onClick={() =>
            startRename("src/app.ts", "A file with that name already exists")
          }
        >
          Rename src/app.ts (with error)
        </Button>
      </div>
      <p className="typography-meta text-muted-foreground">
        Focus a row and press Enter to rename it.
      </p>
      <FileTree nodes={ROWS} expandedPaths={["src"]} editing={editing} />
    </div>
  );
}

/**
 * One session at a time: the input replaces the renamed row or opens under
 * the parent. Enter on a focused row asks for its rename — the demo reads the
 * key in the capture phase, ahead of the tree's own Enter-activation.
 */
export const Editing: Story = {
  render: () => <EditingDemo />,
  ...source(`const [editing, setEditing] = useState<FileTreeEditing | undefined>({
  parentPath: "src",          // or: replacePath: "src/app.ts"
  initialName: "untitled.txt",
  error: failedCommit?.message,
  onSubmit: (name) => commit(name),
  onCancel: () => setEditing(undefined),
});

// Enter on a focused row opens its rename session: capture phase, ahead of
// the tree's own Enter-activation, so the two never race.
<div
  onKeyDownCapture={(event) => {
    const row = event.target as HTMLElement;
    if (event.key !== "Enter" || !row.matches('[role="treeitem"]')) return;
    event.preventDefault();
    event.stopPropagation();
    startRename(row.dataset.path); // setEditing({ replacePath, ... })
  }}
>
  <FileTree nodes={nodes} expandedPaths={["src"]} editing={editing} />
</div>`),
};
