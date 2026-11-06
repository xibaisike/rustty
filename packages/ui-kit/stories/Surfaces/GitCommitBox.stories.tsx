import type { Meta, StoryObj } from "@storybook/react";
import { useState } from "react";

import { GitCommitBox } from "../../src/surfaces/git-view/git-commit-box";
import type { CommitState } from "../../src/surfaces/git-view/types";
import { docs, source } from "../lib/story-docs";

const meta = {
  title: "Surfaces/GitCommitBox",
  component: GitCommitBox,
  tags: ["autodocs"],
  parameters: docs(
    'The message field and commit action, with the caller\'s readiness. The box never decides why it is disabled: `commit` is `{ status: "ready" }`, `{ status: "busy", reason }` or `{ status: "blocked", reason }`, and the reason is what the button points at. Ctrl/Cmd+Enter submits only when the state is ready. The message is owned by the caller and reported through `onMessageChange`.',
    `import { GitCommitBox } from "@ttyx/ui-kit";

<GitCommitBox
  message={message}
  commit={commit}
  onMessageChange={setMessage}
  onCommit={() => commitNow(message)}
/>;`,
  ),
  argTypes: {
    message: {
      control: "text",
      description: "The message, owned by the caller.",
    },
    commit: {
      control: false,
      description: "Ready, busy, or blocked with a reason.",
    },
    showSubmit: {
      control: "boolean",
      description: "Hides the action row for a read-only box.",
      table: { defaultValue: { summary: "true" } },
    },
    onMessageChange: {
      action: "messageChanged",
      description: "The caller writes the new message.",
    },
    onCommit: {
      action: "commit",
      description:
        "Commit was clicked or Ctrl/Cmd+Enter was pressed while ready.",
    },
  },
  args: {
    message: "",
    commit: { status: "blocked", reason: "Write a message first" },
  },
} satisfies Meta<typeof GitCommitBox>;
export default meta;
type Story = StoryObj;

const MESSAGE =
  "Port the file and git surfaces into the kit\n\nKeeps the runtime out of both panes.";

/** Ready: the caller says the commit would go through. */
export const Ready: Story = {
  args: { message: MESSAGE, commit: { status: "ready" } satisfies CommitState },
  ...source(
    `<GitCommitBox message={message} commit={{ status: "ready" }} onCommit={commitNow} />`,
  ),
};

/** Blocked with a reason the button points at. */
export const Blocked: Story = {
  args: {
    message: "",
    commit: {
      status: "blocked",
      reason: "Stage a change to commit",
    } satisfies CommitState,
  },
  ...source(`<GitCommitBox
  message=""
  commit={{ status: "blocked", reason: "Stage a change to commit" }}
/>`),
};

/** Busy: disabled, spinning, and still explaining itself. */
export const Busy: Story = {
  args: {
    message: MESSAGE,
    commit: { status: "busy", reason: "Committing…" } satisfies CommitState,
  },
  ...source(
    `<GitCommitBox message={message} commit={{ status: "busy", reason: "Committing…" }} />`,
  ),
};

/** A read-only box: the field without the action row. */
export const WithoutSubmit: Story = {
  args: {
    message: MESSAGE,
    commit: { status: "ready" } satisfies CommitState,
    showSubmit: false,
  },
  ...source(
    `<GitCommitBox message={message} commit={{ status: "ready" }} showSubmit={false} />`,
  ),
};

/** Held by the caller: the message lives outside, as the surface expects. */
function HeldBox() {
  const [message, setMessage] = useState("");
  const [commit, setCommit] = useState<CommitState>({
    status: "blocked",
    reason: "Write a message first",
  });

  const edit = (value: string) => {
    setMessage(value);
    setCommit(
      value.trim().length === 0
        ? { status: "blocked", reason: "Write a message first" }
        : { status: "ready" },
    );
  };

  return (
    <div className="flex w-80 flex-col gap-2">
      <GitCommitBox
        message={message}
        commit={commit}
        onMessageChange={edit}
        onCommit={() => setCommit({ status: "busy", reason: "Committing…" })}
      />
      <p className="px-2 typography-meta text-muted-foreground">
        {commit.status === "ready"
          ? `Would commit: ${message.split("\n")[0]}`
          : "Nothing submitted."}
      </p>
    </div>
  );
}

export const CallerHoldsIt: Story = {
  render: () => <HeldBox />,
  ...source(`const [message, setMessage] = useState("");
const [commit, setCommit] = useState<CommitState>({ status: "blocked", reason: "Write a message first" });

<GitCommitBox
  message={message}
  commit={commit}
  onMessageChange={(value) => {
    setMessage(value);
    setCommit(value.trim() ? { status: "ready" } : { status: "blocked", reason: "Write a message first" });
  }}
  onCommit={() => setCommit({ status: "busy", reason: "Committing…" })}
/>`),
};
