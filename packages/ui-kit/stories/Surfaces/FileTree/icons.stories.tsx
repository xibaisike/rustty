import type { Meta, StoryObj } from "@storybook/react";

import { Icon } from "../../../src/icon/Icon";
import { FileTree } from "../../../src/surfaces/file-view/file-tree";
import { docs, source } from "../../lib/story-docs";
import { fileTreeArgTypes, ROWS } from "./utils";

const meta = {
  title: "Surfaces/FileTree/RowIcons",
  component: FileTree,
  tags: ["autodocs"],
  parameters: docs(
    "The icon-theming seam. The consumer paints row icons: `renderRowIcon` returns the kind glyph for each row (with its expansion flag) and the kit renders it in place of its default folder/file icon. Returning `undefined` — here for directories — keeps the kit's glyph, so a partial theme is fine. The expander chevron and the pending loader always stay kit-owned.",
    `import { FileTree, Icon } from "@ttyx/ui-kit";

<FileTree
  nodes={nodes}
  expandedPaths={["src"]}
  renderRowIcon={(node, expanded) =>
    node.type === "directory"
      ? undefined // keep the kit's folder glyphs
      : <Icon name={glyphFor(node.name)} className="size-3.5" style={{ color: colorFor(node.name) }} />
  }
/>;`,
  ),
  argTypes: fileTreeArgTypes,
  args: { nodes: [] },
} satisfies Meta<typeof FileTree>;

export default meta;
type Story = StoryObj<typeof meta>;

/**
 * Files take a language-colored glyph while directories stay kit-drawn, which
 * is the point of the seam: a consumer themes what it knows and inherits the
 * rest.
 */
export const ThemedRowIcons: Story = {
  args: {
    nodes: ROWS,
    expandedPaths: ["src"],
    renderRowIcon: (node) => {
      if (node.type === "directory") return undefined;
      const extension = node.name.split(".").pop();
      if (extension === "ts") {
        return (
          <Icon
            name="file-code"
            className="size-3.5"
            style={{ color: "#3b82f6" }}
          />
        );
      }
      if (extension === "toml") {
        return (
          <Icon
            name="braces"
            className="size-3.5"
            style={{ color: "#9c6ade" }}
          />
        );
      }
      return (
        <Icon
          name="file-text"
          className="size-3.5"
          style={{ color: "#8a8f98" }}
        />
      );
    },
  },
  ...source(`<FileTree
  nodes={nodes}
  expandedPaths={["src"]}
  renderRowIcon={(node, expanded) =>
    node.type === "directory"
      ? undefined // keep the kit's folder glyphs
      : <Icon name={glyphFor(node.name)} className="size-3.5" style={{ color: colorFor(node.name) }} />
  }
/>`),
};
