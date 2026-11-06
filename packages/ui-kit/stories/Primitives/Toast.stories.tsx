import type { Meta, StoryObj } from "@storybook/react";
import { toast } from "sonner";
import { Button } from "../../src/components/button";
import { Toaster } from "../../src/components/sonner";
import { docs, source } from "../lib/story-docs";

const meta = {
  title: "Primitives/Toast",
  component: Toaster,
  tags: ["autodocs"],
  parameters: {
    ...docs(
      "Transient feedback rendered by the kit's `Toaster` (a styled sonner). Mount it once near the app root, then call `toast`, `toast.success`, `toast.error` or `toast.warning`. The toaster follows the root `.dark` class and mirrors its corner under RTL.",
      `import { Toaster, toast, Button } from "@ttyx/ui-kit";

<div>
  <Button onClick={() => toast.success("Reconnected")}>Reconnect</Button>
  <Toaster position="bottom-right" />
</div>;`,
    ),
    layout: "fullscreen",
  },
  argTypes: {
    position: {
      control: "select",
      options: [
        "top-left",
        "top-center",
        "top-right",
        "bottom-left",
        "bottom-center",
        "bottom-right",
      ],
      description: "Screen corner. Mirrored under RTL.",
      table: { defaultValue: { summary: "bottom-right" } },
    },
    dir: {
      control: "inline-radio",
      options: ["ltr", "rtl"],
      description: "Overrides the provider direction.",
    },
    closeButton: {
      control: "boolean",
      description: "Show a close button on each toast.",
      table: { defaultValue: { summary: "false" } },
    },
    expand: {
      control: "boolean",
      description: "Expand all toasts, as on hover.",
    },
    richColors: {
      control: "boolean",
      description:
        "Accepted by sonner; the kit's styling already maps status colour.",
    },
  },
  args: { position: "bottom-right" },
} satisfies Meta<typeof Toaster>;

export default meta;
type Story = StoryObj<typeof meta>;

/** The toaster wears the elevated surface and pins its own shadow. */
export const Kinds: Story = {
  render: () => (
    <>
      <div className="flex flex-wrap gap-2">
        <Button onClick={() => toast("Session renamed")}>Plain</Button>
        <Button variant="outline" onClick={() => toast.success("Reconnected")}>
          Success
        </Button>
        <Button variant="destructive" onClick={() => toast.error("PTY closed")}>
          Error
        </Button>
        <Button
          variant="info"
          onClick={() =>
            toast.warning("Slow upstream", {
              description: "1.9s to first byte",
            })
          }
        >
          Warning
        </Button>
        <Button
          variant="neutral"
          onClick={() =>
            toast("Undo close?", {
              action: { label: "Undo", onClick: () => toast("Undone") },
              cancel: { label: "Dismiss", onClick: () => undefined },
            })
          }
        >
          With actions
        </Button>
      </div>
      <Toaster position="bottom-right" />
    </>
  ),
  ...source(`<Button onClick={() => toast.success("Reconnected")}>Reconnect</Button>
<Button onClick={() => toast.error("PTY closed")}>Close</Button>
<Button onClick={() => toast.warning("Slow upstream", { description: "1.9s to first byte" })}>
  Warn
</Button>
<Button onClick={() => toast("Undo close?", {
  action: { label: "Undo", onClick: undo },
  cancel: { label: "Dismiss", onClick: dismiss },
})}>Undo</Button>

<Toaster position="bottom-right" />`),
};

/** Right-to-left stacks the column on the other side, corners mirrored. */
export const RightToLeft: Story = {
  render: () => (
    <>
      <Button onClick={() => toast("حفظ الجلسة")}>Emit</Button>
      <Toaster position="top-right" dir="rtl" />
    </>
  ),
  ...source(`<Toaster position="top-right" dir="rtl" />`),
};

/** A description gives the title context without turning the toast into a
 *  paragraph. Keep it to one short line. */
export const WithDescription: Story = {
  render: () => (
    <>
      <Button
        onClick={() =>
          toast.success("Worktree created", {
            description: "packages/app/.worktrees/feature-x",
          })
        }
      >
        Create
      </Button>
      <Toaster position="top-right" />
    </>
  ),
  ...source(`toast.success("Worktree created", {
  description: "packages/app/.worktrees/feature-x",
});`),
};
