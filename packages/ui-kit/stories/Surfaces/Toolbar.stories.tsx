import type { Meta, StoryObj } from "@storybook/react";

import { Button } from "../../src/components/button";
import { Input } from "../../src/components/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "../../src/components/select";
import { Toolbar } from "../../src/surfaces/panel-chrome";
import { docs, source } from "../lib/story-docs";

const meta = {
  title: "Surfaces/Toolbar",
  component: Toolbar,
  tags: ["autodocs"],
  parameters: docs(
    'The quiet control strip above a panel body: one 36px row, no shadow of its own (the elevation belongs to the surface it sits on), horizontal overflow instead of wrapping. It is a `role="toolbar"` by default; use `asToolbarRole={false}` for a layout row that happens to look the same.',
    `import { Button, Input, Toolbar } from "@ttyx/ui-kit";

<Toolbar aria-label="Session filters">
  <Button size="sm" variant="outline">All</Button>
  <Button size="sm" variant="chip" aria-pressed>Open</Button>
  <Input inputSize="compact" placeholder="Filter" aria-label="Filter" />
</Toolbar>;`,
  ),
  argTypes: {
    asToolbarRole: {
      control: "boolean",
      description:
        "Groups the controls for assistive technology. Turn off for a purely visual row.",
      table: { defaultValue: { summary: "true" } },
    },
    children: {
      control: false,
      description: "The controls. They keep their own elevation and sizing.",
    },
    className: {
      control: false,
      description:
        "Merged onto the strip; `ms-auto` pushes a trailing control.",
    },
  },
  args: { asToolbarRole: true },
} satisfies Meta<typeof Toolbar>;

export default meta;
type Story = StoryObj<typeof meta>;

/** One row, one height, quiet: the controls keep their own elevation. */
export const FilterRow: Story = {
  render: () => (
    <div className="w-[560px] rounded-xl border">
      <Toolbar aria-label="Session filters" className="gap-2">
        <Button size="sm" variant="outline">
          All
        </Button>
        <Button size="sm" variant="chip" aria-pressed>
          Open
        </Button>
        <Input
          inputSize="compact"
          placeholder="Filter"
          aria-label="Filter"
          className="w-40"
        />
        <Select defaultValue="activity" onValueChange={() => undefined}>
          <SelectTrigger aria-label="Sort" className="w-36">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="activity">By activity</SelectItem>
            <SelectItem value="name">By name</SelectItem>
          </SelectContent>
        </Select>
        <Button size="sm" variant="ghost" className="ms-auto">
          Clear
        </Button>
      </Toolbar>
    </div>
  ),
  ...source(`<Toolbar aria-label="Session filters" className="gap-2">
  <Button size="sm" variant="outline">All</Button>
  <Button size="sm" variant="chip" aria-pressed>Open</Button>
  <Input inputSize="compact" placeholder="Filter" aria-label="Filter" className="w-40" />
  <Select defaultValue="activity" onValueChange={setSort}>
    <SelectTrigger aria-label="Sort" className="w-36"><SelectValue /></SelectTrigger>
    <SelectContent>
      <SelectItem value="activity">By activity</SelectItem>
      <SelectItem value="name">By name</SelectItem>
    </SelectContent>
  </Select>
  <Button size="sm" variant="ghost" className="ms-auto">Clear</Button>
</Toolbar>`),
};

/** A long strip scrolls sideways instead of wrapping. */
export const Overflowing: Story = {
  render: () => (
    <div className="w-72 rounded-xl border">
      <Toolbar aria-label="Tabs">
        {Array.from({ length: 12 }, (_, i) => (
          <Button key={i} size="xs" variant="ghost">
            tab-{i + 1}
          </Button>
        ))}
      </Toolbar>
    </div>
  ),
  ...source(`<Toolbar aria-label="Tabs">
  {tabs.map((tab) => <Button key={tab.id} size="xs" variant="ghost">{tab.label}</Button>)}
</Toolbar>`),
};

/** A layout row: same height and spacing, no toolbar semantics. */
export const LayoutRow: Story = {
  args: {
    asToolbarRole: false,
    "aria-label": "Layout row",
    children: <span className="typography-meta">not a toolbar</span>,
  },
  ...source(`<Toolbar asToolbarRole={false} aria-label="Layout row">
  <span className="typography-meta">not a toolbar</span>
</Toolbar>`),
};
