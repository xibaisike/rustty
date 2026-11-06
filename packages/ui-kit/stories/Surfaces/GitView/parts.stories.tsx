import type { Meta, StoryObj } from "@storybook/react";
import { useState } from "react";

import { GitChangeRow } from "../../../src/surfaces/git-view/git-change-row";
import { GitChangesPanel } from "../../../src/surfaces/git-view/git-changes-panel";
import { GitCommitBox } from "../../../src/surfaces/git-view/git-commit-box";
import {
  GitCleanState,
  GitDiscoveryErrorState,
  GitNoRepositoryState,
} from "../../../src/surfaces/git-view/git-states";
import { GitView } from "../../../src/surfaces/git-view/git-view";
import { docs, source } from "../../lib/story-docs";
import { CHANGES, gitViewArgTypes } from "./utils";

const meta = {
  title: "Surfaces/GitView/Parts",
  component: GitView,
  tags: ["autodocs"],
  parameters: docs(
    "The parts a `GitView` is made of, read one at a time: `GitChangesPanel` is the changes column, `GitChangeRow` one changed path at depth, `GitCommitBox` the message field with its readiness, and the three `Git*State` frames are what the surface shows when discovery reports no repository, a failed discovery, or a clean tree. `GitView` composes exactly this anatomy; the panel and the box also have pages of their own under Surfaces.",
    `import {
  GitChangeRow,
  GitChangesPanel,
  GitCleanState,
  GitCommitBox,
  GitDiscoveryErrorState,
  GitNoRepositoryState,
} from "@ttyx/ui-kit";

<GitChangesPanel changes={changes} selectedPath="src/ws.rs" pendingPaths={["src/api.rs"]} />
<GitChangeRow change={change} directory="src" />
<GitCommitBox message={message} commit={{ status: "ready" }} onMessageChange={setMessage} onCommit={commitNow} />
<GitNoRepositoryState onInitialize={init} />
<GitDiscoveryErrorState onRetry={retry} />
<GitCleanState />;`,
    {
      subcomponents: {
        GitChangesPanel,
        GitChangeRow,
        GitCommitBox,
        GitNoRepositoryState,
        GitDiscoveryErrorState,
        GitCleanState,
      },
    },
  ),
  argTypes: gitViewArgTypes,
  args: { changes: [] },
} satisfies Meta<typeof GitView>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Every part in one column, for reading the anatomy on its own. */
function PartsColumn() {
  const [message, setMessage] = useState("Keep the kit runtime-free");
  return (
    <div className="flex w-80 flex-col gap-4">
      <div className="border">
        <GitChangesPanel
          changes={CHANGES}
          selectedPath="src/ws.rs"
          pendingPaths={["src/api.rs"]}
        />
      </div>
      <GitChangeRow change={CHANGES[2]} directory="src" />
      <GitCommitBox
        message={message}
        commit={{ status: "ready" }}
        onMessageChange={setMessage}
        onCommit={(value) => console.log(value)}
      />
      <GitNoRepositoryState onInitialize={() => {}} />
      <GitDiscoveryErrorState onRetry={() => {}} />
      <GitDiscoveryErrorState message="git: not a valid repository" />
      <GitCleanState />
    </div>
  );
}

export const Anatomy: Story = {
  render: () => <PartsColumn />,
  ...source(`<GitChangesPanel changes={changes} selectedPath="src/ws.rs" pendingPaths={["src/api.rs"]} />
<GitChangeRow change={change} directory="src" />
<GitCommitBox message={message} commit={{ status: "ready" }} onMessageChange={setMessage} onCommit={commitNow} />
<GitNoRepositoryState onInitialize={init} />
<GitDiscoveryErrorState onRetry={retry} />
<GitCleanState />`),
};
