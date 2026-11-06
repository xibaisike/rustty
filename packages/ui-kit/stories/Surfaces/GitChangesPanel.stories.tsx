import type { Meta, StoryObj } from "@storybook/react";
import { useState } from "react";

import { GitChangesPanel } from "../../src/surfaces/git-view/git-changes-panel";
import type { GitChangeState } from "../../src/surfaces/git-view/types";
import { docs, source } from "../lib/story-docs";
import { CHANGES, gitChangesPanelArgTypes } from "./GitChangesPanel/utils";

const meta = {
  title: "Surfaces/GitChangesPanel",
  component: GitChangesPanel,
  tags: ["autodocs"],
  parameters: docs(
    "The changes column: staged, unstaged and untracked groups, each a directory tree, each row carrying its status letter and stage/unstage/discard affordance. It is controlled: the caller owns `openGroups`, `expandedDirectories` and selection, and receives `onSelect`, `onToggleGroup`, `onToggleDirectory` and `onAction`. A path with both staged and unstaged states appears in both groups; a path in `pendingPaths` disables its action without hiding the row.",
    `import { GitChangesPanel } from "@ttyx/ui-kit";

<GitChangesPanel
  changes={changes}
  selectedPath={selected}
  pendingPaths={pending}
  openGroups={openGroups}
  expandedDirectories={expanded}
  onSelect={(change) => setSelected(change.path)}
  onAction={(change, action) => mutate(change, action)}
  onToggleGroup={(group, open) => setOpenGroups(toggle(open, group))}
  onToggleDirectory={(path, open) => setExpanded(toggle(open, path))}
/>;`,
  ),
  argTypes: gitChangesPanelArgTypes,
  args: { changes: [] },
} satisfies Meta<typeof GitChangesPanel>;
export default meta;
type Story = StoryObj<typeof meta>;

/** Held so a collapsed group or directory survives a story interaction. */
function PanelHolder() {
  const [openGroups, setOpenGroups] = useState<readonly GitChangeState[]>([
    "staged",
    "unstaged",
    "untracked",
  ]);
  const [expanded, setExpanded] = useState<readonly string[]>([]);
  const [selected, setSelected] = useState<string | null>("src/ws.rs");

  return (
    <div className="h-96 w-80 border">
      <GitChangesPanel
        changes={CHANGES}
        openGroups={openGroups}
        expandedDirectories={expanded}
        selectedPath={selected}
        pendingPaths={["src/api.rs"]}
        onSelect={(change) => setSelected(change.path)}
        onToggleGroup={(group, open) =>
          setOpenGroups((current) =>
            open ? [...current, group] : current.filter((g) => g !== group),
          )
        }
        onToggleDirectory={(path, open) =>
          setExpanded((current) =>
            open ? [...current, path] : current.filter((p) => p !== path),
          )
        }
        onAction={(change, action) => console.log(action, change.path)}
      />
    </div>
  );
}

export const Populated: Story = {
  render: () => <PanelHolder />,
  ...source(`<GitChangesPanel
  changes={changes}
  openGroups={openGroups}
  expandedDirectories={expanded}
  selectedPath={selected}
  pendingPaths={["src/api.rs"]}
  onSelect={(change) => setSelected(change.path)}
  onToggleGroup={(group, open) => setOpenGroups(toggle(open, group))}
  onToggleDirectory={(path, open) => setExpanded(toggle(open, path))}
  onAction={(change, action) => mutate(change, action)}
/>`),
};

export const DefaultExpansion: Story = {
  args: { changes: CHANGES, selectedPath: "src/ws.rs" },
  ...source(`<GitChangesPanel changes={changes} selectedPath="src/ws.rs" />`),
};

/** Nothing open: the compacted chains read as single rows. */
export const Collapsed: Story = {
  args: { changes: CHANGES, expandedDirectories: [] },
  ...source(`<GitChangesPanel changes={changes} expandedDirectories={[]} />`),
};

/** One group only, and its heading carries the count. */
export const StagedOnly: Story = {
  args: { changes: CHANGES, groups: ["staged"], openGroups: ["staged"] },
  ...source(
    `<GitChangesPanel changes={changes} groups={["staged"]} openGroups={["staged"]} />`,
  ),
};

export const Clean: Story = {
  args: { changes: [] },
  ...source(`<GitChangesPanel changes={[]} />`),
};
