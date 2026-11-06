import type { Meta, StoryObj } from "@storybook/react";
import { useState } from "react";

import { Button } from "../../src/components/button";
import { useConfirmDialog } from "../../src/components/confirm-dialog";
import { docs, source } from "../lib/story-docs";

const meta = {
  title: "Primitives/ConfirmDialog",
  component: Button,
  tags: ["autodocs"],
  parameters: docs(
    "`useConfirmDialog()` asks a yes/no question in the product's own dialog and returns a promise. It resolves `true` for the action, `false` for cancel or dismissal, and `false` if the owner unmounts while the question is open — a caller never waits on an answer nobody can give. Use it instead of `window.confirm`, which sits outside the page's focus tree and does not open in some webviews.",
    `import { Button, useConfirmDialog } from "@ttyx/ui-kit";

const { confirm, dialog } = useConfirmDialog();

const ok = await confirm({
  title: "Discard changes?",
  message: "This cannot be undone.",
  action: "Discard",
  destructive: true,
});

return <>{dialog}<Button onClick={ask}>Ask</Button></>;`,
  ),
  argTypes: {
    variant: {
      control: "select",
      options: [
        "default",
        "neutral",
        "outline",
        "secondary",
        "ghost",
        "destructive",
        "info",
        "chip",
        "link",
      ],
      description:
        "The trigger Button's intent (the hook itself has no component props).",
    },
  },
} satisfies Meta<typeof Button>;

export default meta;
type Story = StoryObj<typeof meta>;

/** `confirm()` resolves with the answer; a dismiss or an unmount answers "no". */
function Ask({ destructive = false }: { destructive?: boolean }) {
  const { confirm, dialog } = useConfirmDialog();
  const [answer, setAnswer] = useState("no answer yet");

  return (
    <>
      <Button
        variant={destructive ? "destructive" : "outline"}
        onClick={() => {
          void confirm({
            title: destructive ? "Discard changes?" : "Rename worktree?",
            message: "This cannot be undone once the terminal is closed.",
            action: destructive ? "Discard" : "Rename",
            decline: destructive ? "Keep editing" : undefined,
            destructive,
          }).then((yes) => setAnswer(yes ? "confirmed" : "declined"));
        }}
      >
        Ask
      </Button>
      <span className="typography-meta text-muted-foreground">{answer}</span>
      {dialog}
    </>
  );
}

export const Default: Story = {
  render: () => <Ask />,
  ...source(`const { confirm, dialog } = useConfirmDialog();

<Button onClick={() => confirm({
  title: "Rename worktree?",
  message: "This cannot be undone once the terminal is closed.",
  action: "Rename",
})}>Ask</Button>
{dialog}`),
};

export const Destructive: Story = {
  render: () => <Ask destructive />,
  ...source(`await confirm({
  title: "Discard changes?",
  message: "This cannot be undone.",
  action: "Discard",
  decline: "Keep editing",
  destructive: true,
});`),
};
