import type { Meta, StoryObj } from "@storybook/react";
import { useState } from "react";

import { Button } from "../../src/components/button";
import {
  CommandPalette,
  type CommandPaletteEntry,
} from "../../src/surfaces/command-palette";
import { docs, source } from "../lib/story-docs";

const DEMO_ENTRIES: readonly CommandPaletteEntry[] = [
  { id: "command:find-files", kind: "command", label: "Find Files by Name" },
  { id: "command:find-content", kind: "command", label: "Find in Files" },
  { id: "recent:src/config.ts", kind: "recent", label: "src/config.ts" },
  { id: "file:src/index.tsx", kind: "file", label: "src/index.tsx" },
  { id: "file:docs/README.md", kind: "file", label: "docs/README.md" },
];

const HINT = "Type > to run a command. Type a name to find files.";

const clamp = (value: number, min: number, max: number) =>
  Math.max(min, Math.min(max, value));

const meta = {
  title: "Surfaces/CommandPalette",
  component: CommandPalette,
  tags: ["autodocs"],
  parameters: docs(
    "A modal, keyboard-first command overlay: a fixed backdrop with a centered box holding a combobox input over a listbox of options. This surface is fully controlled — the consumer owns the query, the result list, the highlight and the feedback line, and receives every interaction back through callbacks, so search, focus restoration, and command/file dispatch stay in the app's controller. It grabs focus on open, closes on Escape or an outside press, and tracks the highlight through `aria-activedescendant`.",
    `import { CommandPalette } from "@ttyx/ui-kit";

<CommandPalette
  open={palette.isOpen}
  query={palette.query}
  entries={palette.entries}
  highlight={palette.highlight}
  message={palette.message}
  searching={palette.searching}
  onQueryChange={palette.setQuery}
  onDismiss={palette.dismiss}
  onActivate={palette.activate}
  onActivateHighlighted={palette.activateHighlighted}
  onMoveHighlight={palette.moveHighlight}
  onSetHighlight={palette.setHighlight}
/>;`,
  ),
  argTypes: {
    open: {
      control: "boolean",
      description: "Whether the overlay is shown; `false` renders nothing.",
    },
    query: {
      control: "text",
      description: "The input's value, owned by the caller.",
    },
    entries: {
      control: false,
      description: "The result list rendered as options.",
    },
    highlight: {
      control: "number",
      description: "Index of the highlighted option, or -1 for none.",
    },
    message: {
      control: "text",
      description:
        "Feedback line above the results (hints, empty/error states); wins over the searching placeholder.",
    },
    searching: {
      control: "boolean",
      description:
        "Shows the kit's searching placeholder when message is null.",
    },
    onQueryChange: {
      control: false,
      description: "Called with the input's next value.",
    },
    onDismiss: {
      control: false,
      description: "Called on Escape or an outside pointer press.",
    },
    onActivate: {
      control: false,
      description: "Called with the entry that was pressed or activated.",
    },
    onActivateHighlighted: {
      control: false,
      description: "Called on Enter when the input has a highlighted entry.",
    },
    onMoveHighlight: {
      control: false,
      description: "Called with the arrow-key delta.",
    },
    onSetHighlight: {
      control: false,
      description: "Called with an index on pointer hover.",
    },
  },
  args: {
    open: true,
    query: "",
    entries: DEMO_ENTRIES,
    highlight: 0,
    message: HINT,
    searching: false,
  },
} satisfies Meta<typeof CommandPalette>;

export default meta;
type Story = StoryObj<typeof meta>;

/** An interactive harness: the palette is mounted behind a trigger, state is
 *  kept locally, and every callback feeds back in. Type to filter, arrow up
 *  and down to move the highlight, Enter or a click to "run" an entry. */
export const Playground: Story = {
  render: function PaletteDemo() {
    const [open, setOpen] = useState(false);
    const [query, setQuery] = useState("");
    const [highlight, setHighlight] = useState(0);
    const [log, setLog] = useState("nothing run yet");

    const needle = query.trim().toLowerCase();
    const entries = needle
      ? DEMO_ENTRIES.filter((entry) =>
          entry.label.toLowerCase().includes(needle),
        )
      : DEMO_ENTRIES;
    const message =
      query.trim() !== "" && entries.length === 0
        ? `No results for "${query.trim()}".`
        : HINT;

    const run = (entry: CommandPaletteEntry) => {
      setLog(entry.label);
      setOpen(false);
    };

    return (
      <div className="flex flex-col items-start gap-3">
        <Button size="sm" variant="outline" onClick={() => setOpen(true)}>
          ⌘ + Shift + P
        </Button>
        <span className="typography-meta text-muted-foreground">
          ran: {log}
        </span>
        <CommandPalette
          open={open}
          query={query}
          entries={entries}
          highlight={highlight}
          message={message}
          searching={false}
          onQueryChange={(next) => {
            setQuery(next);
            setHighlight(0);
          }}
          onDismiss={() => setOpen(false)}
          onActivate={run}
          onActivateHighlighted={() => {
            const entry = entries[highlight];
            if (entry) run(entry);
          }}
          onMoveHighlight={(delta) =>
            setHighlight((h) => clamp(h + delta, 0, entries.length - 1))
          }
          onSetHighlight={setHighlight}
        />
      </div>
    );
  },
  ...source(`<CommandPalette
  open={palette.isOpen}
  query={palette.query}
  entries={palette.entries}
  highlight={palette.highlight}
  message={palette.message}
  searching={palette.searching}
  onQueryChange={palette.setQuery}
  onDismiss={palette.dismiss}
  onActivate={palette.activate}
  onActivateHighlighted={palette.activateHighlighted}
  onMoveHighlight={palette.moveHighlight}
  onSetHighlight={palette.setHighlight}
/>`),
};

/** While a filename search is debouncing or in flight: the input stays, the
 *  list is cleared, and the kit's searching placeholder shows. */
export const Searching: Story = {
  args: {
    open: true,
    query: "config",
    entries: [],
    highlight: -1,
    message: null,
    searching: true,
  },
  render: (args) => (
    <CommandPalette
      {...args}
      onQueryChange={() => {}}
      onDismiss={() => {}}
      onActivate={() => {}}
      onActivateHighlighted={() => {}}
      onMoveHighlight={() => {}}
      onSetHighlight={() => {}}
    />
  ),
  ...source(`<CommandPalette
  open
  query="config"
  entries={[]}
  highlight={-1}
  message={null}
  searching
  onQueryChange={setQuery}
  onDismiss={dismiss}
  onActivate={activate}
  onActivateHighlighted={activateHighlighted}
  onMoveHighlight={moveHighlight}
  onSetHighlight={setHighlight}
/>`),
};

/** A consumer-provided feedback line — an empty query hint, a no-match
 *  message, or an error — renders above the (possibly empty) list. */
export const Message: Story = {
  args: {
    open: true,
    query: ">zzz",
    entries: [],
    highlight: -1,
    message: 'No commands match "zzz".',
    searching: false,
  },
  render: (args) => (
    <CommandPalette
      {...args}
      onQueryChange={() => {}}
      onDismiss={() => {}}
      onActivate={() => {}}
      onActivateHighlighted={() => {}}
      onMoveHighlight={() => {}}
      onSetHighlight={() => {}}
    />
  ),
  ...source(`<CommandPalette
  open
  query=">zzz"
  entries={[]}
  highlight={-1}
  message='No commands match "zzz".'
  onQueryChange={setQuery}
  onDismiss={dismiss}
  onActivate={activate}
  onActivateHighlighted={activateHighlighted}
  onMoveHighlight={moveHighlight}
  onSetHighlight={setHighlight}
/>`),
};
