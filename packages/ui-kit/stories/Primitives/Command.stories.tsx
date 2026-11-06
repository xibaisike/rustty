import type { Meta, StoryObj } from "@storybook/react";
import { useState } from "react";

import { Button } from "../../src/components/button";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
  CommandShortcut,
} from "../../src/components/command";
import { docs, source } from "../lib/story-docs";

const meta = {
  title: "Primitives/Command",
  component: Command,
  tags: ["autodocs"],
  parameters: docs(
    "A command palette list built on cmdk. cmdk owns filtering and keyboard navigation; the kit supplies the elevated surface, the input row and the selected/highlighted item styling. Anatomy: `Command > CommandInput + CommandList > CommandEmpty | CommandGroup > CommandItem + CommandShortcut`.",
    `import {
  Command, CommandEmpty, CommandGroup, CommandInput,
  CommandItem, CommandList, CommandShortcut,
} from "@ttyx/ui-kit";

<Command>
  <CommandInput placeholder="Type a command…" />
  <CommandList>
    <CommandEmpty>No results.</CommandEmpty>
    <CommandGroup heading="Session">
      <CommandItem onSelect={rename}>
        Rename session <CommandShortcut>⌘ + R</CommandShortcut>
      </CommandItem>
    </CommandGroup>
  </CommandList>
</Command>;`,
    {
      subcomponents: {
        CommandInput,
        CommandList,
        CommandEmpty,
        CommandGroup,
        CommandItem,
        CommandShortcut,
      },
    },
  ),
  argTypes: {
    label: {
      control: "text",
      description: "Accessible label for the command list (cmdk).",
    },
    shouldFilter: {
      control: "boolean",
      description: "Let cmdk filter items against the input.",
      table: { defaultValue: { summary: "true" } },
    },
    loop: {
      control: "boolean",
      description: "Wrap keyboard navigation at the ends.",
    },
    className: {
      control: false,
      description: "Merged onto the command surface.",
    },
    children: { control: false, description: "Input, list, groups and items." },
  },
} satisfies Meta<typeof Command>;

export default meta;
type Story = StoryObj<typeof meta>;

/** cmdk filters; the wrapper only carries the kit's tokens and surfaces. */
function Palette() {
  const [log, setLog] = useState("nothing run yet");
  const run = (name: string) => setLog(name);

  return (
    <div className="flex w-full max-w-xl flex-col gap-3">
      <div className="oc-surface-elevated oc-modal-shadow h-72 w-full rounded-xl border">
        <Command>
          <CommandInput placeholder="Type a command…" />
          <CommandList>
            <CommandEmpty>No results.</CommandEmpty>
            <CommandGroup heading="Session">
              <CommandItem value="rename" onSelect={() => run("rename")}>
                Rename session
                <CommandShortcut>⌘ + R</CommandShortcut>
              </CommandItem>
              <CommandItem value="close" onSelect={() => run("close")}>
                Close session
                <CommandShortcut>⌘ + W</CommandShortcut>
              </CommandItem>
            </CommandGroup>
            <CommandSeparator />
            <CommandGroup heading="Go to">
              <CommandItem value="sessions" onSelect={() => run("sessions")}>
                Sessions
              </CommandItem>
              <CommandItem value="files" onSelect={() => run("files")}>
                Files
              </CommandItem>
            </CommandGroup>
          </CommandList>
        </Command>
      </div>
      <span className="typography-meta text-muted-foreground">ran: {log}</span>
    </div>
  );
}

export const Default: Story = {
  render: () => <Palette />,
  ...source(`<Command>
  <CommandInput placeholder="Type a command…" />
  <CommandList>
    <CommandEmpty>No results.</CommandEmpty>
    <CommandGroup heading="Session">
      <CommandItem onSelect={rename}>
        Rename session <CommandShortcut>⌘ + R</CommandShortcut>
      </CommandItem>
      <CommandItem onSelect={close}>
        Close session <CommandShortcut>⌘ + W</CommandShortcut>
      </CommandItem>
    </CommandGroup>
    <CommandSeparator />
    <CommandGroup heading="Go to">
      <CommandItem onSelect={goSessions}>Sessions</CommandItem>
    </CommandGroup>
  </CommandList>
</Command>`),
};

/** A row can be disabled, and keywords widen what a query matches. */
export const Options: Story = {
  render: () => (
    <div className="oc-surface-elevated h-48 w-96 rounded-xl border">
      <Command>
        <CommandInput placeholder="git…" />
        <CommandList>
          <CommandEmpty>Nothing</CommandEmpty>
          <CommandGroup heading="Source control">
            <CommandItem value="git-diff" keywords={["changes", "staged"]}>
              Show diff
            </CommandItem>
            <CommandItem value="git-push" disabled>
              Push (disabled)
            </CommandItem>
          </CommandGroup>
        </CommandList>
      </Command>
    </div>
  ),
  ...source(`<CommandItem value="git-diff" keywords={["changes", "staged"]}>Show diff</CommandItem>
<CommandItem value="git-push" disabled>Push (disabled)</CommandItem>`),
};

/** The trigger: a quiet button that opens the palette. The palette is usually
 *  mounted in a dialog or a popover, not inline. */
export const TriggerButton: Story = {
  render: () => (
    <div className="flex items-center gap-2">
      <Button size="sm" variant="outline">
        ⌘K
      </Button>
      <span className="typography-meta text-muted-foreground">
        the palette above is what that opens
      </span>
    </div>
  ),
  ...source(`<Button size="sm" variant="outline" onClick={() => setPaletteOpen(true)}>
  ⌘K
</Button>`),
};
