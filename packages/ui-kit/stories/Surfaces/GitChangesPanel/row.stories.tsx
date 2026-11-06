import type { Meta, StoryObj } from "@storybook/react";

import { GitChangeRow } from "../../../src/surfaces/git-view/git-change-row";
import { docs, source } from "../../lib/story-docs";
import { CHANGES } from "./utils";

const meta = {
  title: "Surfaces/GitChangesPanel/Row",
  component: GitChangeRow,
  tags: ["autodocs"],
  parameters: docs(
    "One changed path on its own, outside a panel: the status letter read from its index/working_dir pair, the directory chain that names its tree position, and the stage/unstage/discard verbs its states accept. `busy` with `pendingAction` spins the in-flight verb without hiding the row, and `actions={[]}` gives a row with no affordance at all. `GitChangesPanel` paints this same row inside every group.",
    `import { GitChangeRow } from "@ttyx/ui-kit";

<GitChangeRow change={change} depth={1} directory="legacy" />
<GitChangeRow change={change} depth={1} directory="legacy" busy pendingAction="stage" />
<GitChangeRow change={change} depth={1} directory="legacy" selected />
<GitChangeRow change={change} depth={1} directory="legacy" actions={[]} />;`,
  ),
  argTypes: {
    change: {
      control: false,
      description:
        "The change to paint; its status letters come from the `index`/`working_dir` pair.",
    },
    depth: {
      control: "number",
      description: "Indent depth in the tree.",
    },
    directory: {
      control: "text",
      description:
        "The chain its group collapsed to, shown when the row sits in a tree.",
    },
    selected: {
      control: "boolean",
      description: "The selected face, independent of the keyboard cursor.",
    },
    active: {
      control: "boolean",
      description: "The keyboard cursor: the row the tree tabs into.",
    },
    busy: {
      control: "boolean",
      description: "A stage/unstage/discard on this path is in flight.",
    },
    pendingAction: {
      control: false,
      description:
        "Which of the row's verbs spins while `busy`; the others stay put.",
    },
    actions: {
      control: false,
      description:
        "The verbs this row offers. Defaults to the set its states accept; `[]` removes the affordance.",
    },
    onSelect: { action: "selected", description: "The row was clicked." },
    onAction: {
      action: "action",
      description: "Stage, unstage or discard was chosen.",
    },
  },
  args: { change: CHANGES[4], depth: 1, directory: "legacy" },
} satisfies Meta<typeof GitChangeRow>;

export default meta;
type Story = StoryObj<typeof meta>;

/** The row's four faces: plain, mid-action, selected, and with its verbs
 *  withheld. */
export const Faces: Story = {
  render: () => (
    <div className="w-72">
      <GitChangeRow change={CHANGES[4]} depth={1} directory="legacy" />
      <GitChangeRow
        change={CHANGES[4]}
        depth={1}
        directory="legacy"
        busy
        pendingAction="stage"
      />
      <GitChangeRow change={CHANGES[4]} depth={1} directory="legacy" selected />
      <GitChangeRow
        change={CHANGES[4]}
        depth={1}
        directory="legacy"
        actions={[]}
      />
    </div>
  ),
  ...source(`<GitChangeRow change={change} depth={1} directory="legacy" />
<GitChangeRow change={change} depth={1} directory="legacy" busy pendingAction="stage" />
<GitChangeRow change={change} depth={1} directory="legacy" selected />
<GitChangeRow change={change} depth={1} directory="legacy" actions={[]} />`),
};
