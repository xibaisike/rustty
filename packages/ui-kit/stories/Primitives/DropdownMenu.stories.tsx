import type { Meta, StoryObj } from "@storybook/react";
import { useState } from "react";

import { Button } from "../../src/components/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "../../src/components/dialog";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "../../src/components/dropdown-menu";
import { docs, source } from "../lib/story-docs";

const meta = {
  title: "Primitives/DropdownMenu",
  component: DropdownMenu,
  tags: ["autodocs"],
  parameters: docs(
    'An anchored menu built on Base UI. Arrow keys and Ctrl+N/P walk it, typeahead selects, Escape closes and focus returns to the trigger. Anatomy: `DropdownMenu > DropdownMenuTrigger + DropdownMenuContent > DropdownMenuItem | CheckboxItem | Label | Separator | RadioGroup/RadioItem | Sub/SubTrigger/SubContent`. `DropdownMenuItem` takes `variant="destructive"` for a discarding action; `DropdownMenuCheckboxItem` keeps the menu open while its `checked` state toggles.',
    `import {
  Button, DropdownMenu, DropdownMenuContent, DropdownMenuCheckboxItem,
  DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from "@ttyx/ui-kit";

<DropdownMenu>
  <DropdownMenuTrigger asChild>
    <Button variant="outline">Row actions</Button>
  </DropdownMenuTrigger>
  <DropdownMenuContent align="start" className="w-52">
    <DropdownMenuCheckboxItem checked={pinned} onCheckedChange={setPinned}>
      Pin session
    </DropdownMenuCheckboxItem>
    <DropdownMenuItem onSelect={rename}>Rename</DropdownMenuItem>
    <DropdownMenuSeparator />
    <DropdownMenuItem variant="destructive" onSelect={remove}>Delete</DropdownMenuItem>
  </DropdownMenuContent>
</DropdownMenu>;`,
    {
      subcomponents: {
        DropdownMenuTrigger,
        DropdownMenuContent,
        DropdownMenuItem,
        DropdownMenuCheckboxItem,
        DropdownMenuLabel,
        DropdownMenuSeparator,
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
    disableGlobalShortcuts: {
      control: "boolean",
      description:
        "Suspend the consumer's global shortcuts while the menu is open (requires `suspendShortcuts`).",
      table: { defaultValue: { summary: "false" } },
    },
    suspendShortcuts: {
      control: false,
      description: "Returns the cleanup that hands global shortcuts back.",
    },
    children: {
      control: false,
      description: "A trigger and the menu content.",
    },
  },
  args: { defaultOpen: false, disableGlobalShortcuts: false },
} satisfies Meta<typeof DropdownMenu>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Arrow keys walk it, Ctrl+N/P walk it too, Escape closes, typing is skipped. */
function SessionMenu() {
  const [sort, setSort] = useState("activity");
  const [pinned, setPinned] = useState(true);
  const [archived, setArchived] = useState(false);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline">Row actions</Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-52">
        <DropdownMenuLabel>Session</DropdownMenuLabel>
        <DropdownMenuCheckboxItem checked={pinned} onCheckedChange={setPinned}>
          Pin session
        </DropdownMenuCheckboxItem>
        <DropdownMenuCheckboxItem
          checked={archived}
          onCheckedChange={setArchived}
        >
          Show archived
        </DropdownMenuCheckboxItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem>Rename</DropdownMenuItem>
        <DropdownMenuItem>Duplicate</DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuRadioGroup value={sort}>
          <DropdownMenuRadioItem
            value="activity"
            onClick={() => setSort("activity")}
          >
            Sort by activity
          </DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="name" onClick={() => setSort("name")}>
            Sort by name
          </DropdownMenuRadioItem>
        </DropdownMenuRadioGroup>
        <DropdownMenuSeparator />
        <DropdownMenuSub>
          <DropdownMenuSubTrigger>Move to</DropdownMenuSubTrigger>
          <DropdownMenuSubContent>
            <DropdownMenuItem>New worktree</DropdownMenuItem>
            <DropdownMenuItem>Archive</DropdownMenuItem>
          </DropdownMenuSubContent>
        </DropdownMenuSub>
        <DropdownMenuItem variant="destructive">Kill terminal</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export const Default: Story = {
  render: () => <SessionMenu />,
  ...source(`<DropdownMenu>
  <DropdownMenuTrigger asChild>
    <Button variant="outline">Row actions</Button>
  </DropdownMenuTrigger>
  <DropdownMenuContent align="start" className="w-52">
    <DropdownMenuLabel>Session</DropdownMenuLabel>
    <DropdownMenuCheckboxItem checked={pinned} onCheckedChange={setPinned}>
      Pin session
    </DropdownMenuCheckboxItem>
    <DropdownMenuCheckboxItem checked={archived} onCheckedChange={setArchived}>
      Show archived
    </DropdownMenuCheckboxItem>
    <DropdownMenuSeparator />
    <DropdownMenuItem onSelect={rename}>Rename</DropdownMenuItem>
    <DropdownMenuSeparator />
    <DropdownMenuRadioGroup value={sort} onValueChange={setSort}>
      <DropdownMenuRadioItem value="activity">Sort by activity</DropdownMenuRadioItem>
      <DropdownMenuRadioItem value="name">Sort by name</DropdownMenuRadioItem>
    </DropdownMenuRadioGroup>
    <DropdownMenuSub>
      <DropdownMenuSubTrigger>Move to</DropdownMenuSubTrigger>
      <DropdownMenuSubContent>
        <DropdownMenuItem onSelect={move}>New worktree</DropdownMenuItem>
      </DropdownMenuSubContent>
    </DropdownMenuSub>
    <DropdownMenuItem variant="destructive" onSelect={kill}>Kill terminal</DropdownMenuItem>
  </DropdownMenuContent>
</DropdownMenu>`),
};

/** Inside a dialog the popup portals to the dialog, not the page. */
export const InADialog: Story = {
  render: () => (
    <Dialog>
      <DialogTrigger asChild>
        <Button variant="outline">Open dialog</Button>
      </DialogTrigger>
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle>Session actions</DialogTitle>
        </DialogHeader>
        <SessionMenu />
      </DialogContent>
    </Dialog>
  ),
  ...source(`<DialogContent>
  <DialogHeader><DialogTitle>Session actions</DialogTitle></DialogHeader>
  <DropdownMenu>…</DropdownMenu>
</DialogContent>`),
};

/** A consumer that owns global shortcuts can hand them back while it is open. */
export const SuspendsShortcuts: Story = {
  render: () => (
    <DropdownMenu
      disableGlobalShortcuts
      suspendShortcuts={() => () => undefined}
    >
      <DropdownMenuTrigger asChild>
        <Button>Menu</Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent>
        <DropdownMenuItem>Nothing steals Ctrl+N</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  ),
  ...source(`<DropdownMenu
  disableGlobalShortcuts
  suspendShortcuts={() => suspendGlobalShortcuts()}
>
  …
</DropdownMenu>`),
};
