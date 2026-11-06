import type { Meta, StoryObj } from "@storybook/react";

import { Button } from "../../src/components/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "../../src/components/dialog";
import { docs, source } from "../lib/story-docs";

const meta = {
  title: "Primitives/Dialog",
  component: Dialog,
  tags: ["autodocs"],
  parameters: docs(
    "A modal window built on Base UI. Opening focuses the first text field (or the window itself), Escape dismisses, focus returns to the trigger, and the page behind never scrolls. The compound anatomy is `Dialog > DialogTrigger + DialogContent > DialogHeader (DialogTitle, DialogDescription) + body + DialogFooter`; `DialogContent` adds the close button unless `showCloseButton={false}`.",
    `import {
  Dialog, DialogContent, DialogDescription, DialogFooter,
  DialogHeader, DialogTitle, DialogTrigger, Button, Input,
} from "@ttyx/ui-kit";

<Dialog>
  <DialogTrigger asChild><Button>Rename session</Button></DialogTrigger>
  <DialogContent className="max-w-md">
    <DialogHeader>
      <DialogTitle>Rename session</DialogTitle>
      <DialogDescription>The label appears in the sidebar.</DialogDescription>
    </DialogHeader>
    <Input aria-label="Session name" defaultValue="ttyx-1" />
    <DialogFooter>
      <DialogTrigger asChild><Button variant="outline">Cancel</Button></DialogTrigger>
      <Button>Save</Button>
    </DialogFooter>
  </DialogContent>
</Dialog>;`,
    {
      subcomponents: {
        DialogTrigger,
        DialogContent,
        DialogHeader,
        DialogTitle,
        DialogDescription,
        DialogFooter,
      },
    },
  ),
  argTypes: {
    open: { control: "boolean", description: "Controlled visibility." },
    defaultOpen: {
      control: "boolean",
      description: "Visibility when uncontrolled.",
    },
    onOpenChange: {
      action: "openChanged",
      description: "Called with the next visibility.",
    },
    modal: {
      control: "boolean",
      description: "Whether outside content is inert (Base UI default).",
    },
    children: {
      control: false,
      description: "A trigger and the dialog content.",
    },
  },
  args: { defaultOpen: false },
} satisfies Meta<typeof Dialog>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Focus lands on the first text field; Escape dismisses; the body never scrolls. */
export const WithForm: Story = {
  render: () => (
    <Dialog>
      <DialogTrigger asChild>
        <Button>Rename session</Button>
      </DialogTrigger>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Rename session</DialogTitle>
          <DialogDescription>
            The label appears in the sidebar and in the tab.
          </DialogDescription>
        </DialogHeader>
        <input
          className="oc-raised oc-field h-8 rounded-md px-2.5 typography-ui-label"
          defaultValue="ttyx-1"
        />
        <DialogFooter>
          <DialogTrigger asChild>
            <Button variant="outline">Cancel</Button>
          </DialogTrigger>
          <Button>Save</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  ),
  ...source(`<Dialog>
  <DialogTrigger asChild><Button>Rename session</Button></DialogTrigger>
  <DialogContent className="max-w-md">
    <DialogHeader>
      <DialogTitle>Rename session</DialogTitle>
      <DialogDescription>The label appears in the sidebar and in the tab.</DialogDescription>
    </DialogHeader>
    <Input aria-label="Session name" defaultValue="ttyx-1" />
    <DialogFooter>
      <DialogTrigger asChild><Button variant="outline">Cancel</Button></DialogTrigger>
      <Button>Save</Button>
    </DialogFooter>
  </DialogContent>
</Dialog>`),
};

export const WithoutCloseButton: Story = {
  render: () => (
    <Dialog>
      <DialogTrigger asChild>
        <Button variant="outline">Bare window</Button>
      </DialogTrigger>
      <DialogContent showCloseButton={false} className="max-w-sm">
        <DialogHeader>
          <DialogTitle>No cross</DialogTitle>
          <DialogDescription>
            Dismiss with Escape or the footer.
          </DialogDescription>
        </DialogHeader>
      </DialogContent>
    </Dialog>
  ),
  ...source(`<DialogContent showCloseButton={false} className="max-w-sm">
  <DialogHeader><DialogTitle>No cross</DialogTitle></DialogHeader>
</DialogContent>`),
};

/** Destructive intent lives in the action, not the whole window. */
export const Destructive: Story = {
  render: () => (
    <Dialog>
      <DialogTrigger asChild>
        <Button variant="destructive">Delete session</Button>
      </DialogTrigger>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Delete this session?</DialogTitle>
          <DialogDescription>
            The scrollback will be removed. This cannot be undone.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <DialogTrigger asChild>
            <Button variant="outline" autoFocus>
              Cancel
            </Button>
          </DialogTrigger>
          <Button variant="destructive">Delete</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  ),
  ...source(`<DialogContent className="max-w-md">
  <DialogHeader>
    <DialogTitle>Delete this session?</DialogTitle>
    <DialogDescription>This cannot be undone.</DialogDescription>
  </DialogHeader>
  <DialogFooter>
    <DialogTrigger asChild><Button variant="outline" autoFocus>Cancel</Button></DialogTrigger>
    <Button variant="destructive">Delete</Button>
  </DialogFooter>
</DialogContent>`),
};

/** Content over `max-h-full` scrolls inside the popup; the header and footer
 *  stay in the same scroll flow. */
export const LongContent: Story = {
  render: () => (
    <Dialog>
      <DialogTrigger asChild>
        <Button variant="outline">Read the log</Button>
      </DialogTrigger>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Build log</DialogTitle>
          <DialogDescription>The last 60 lines.</DialogDescription>
        </DialogHeader>
        <pre className="typography-code text-muted-foreground">
          {Array.from({ length: 60 }, (_, i) => `line ${i + 1}: ok`).join("\n")}
        </pre>
        <DialogFooter>
          <DialogTrigger asChild>
            <Button variant="outline">Close</Button>
          </DialogTrigger>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  ),
  ...source(`<DialogContent className="max-w-md">
  <DialogHeader><DialogTitle>Build log</DialogTitle></DialogHeader>
  <pre className="typography-code">{log}</pre>
  <DialogFooter><DialogTrigger asChild><Button variant="outline">Close</Button></DialogTrigger></DialogFooter>
</DialogContent>`),
};
