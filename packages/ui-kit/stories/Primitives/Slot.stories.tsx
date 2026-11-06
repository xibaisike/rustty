import type { Meta, StoryObj } from "@storybook/react";

import { Slot } from "../../src/components/slot";
import { docs, source } from "../lib/story-docs";

const meta = {
  title: "Primitives/Slot",
  component: Slot,
  tags: ["autodocs"],
  parameters: docs(
    "Merges the slot's props onto its single child. Class names concatenate, event handlers chain (slot first, child second), and the child's own props win otherwise. It is the mechanism behind `asChild` on Button, Dialog and the menu triggers; most apps use `asChild` rather than reaching for `Slot` directly.",
    `import { Slot } from "@ttyx/ui-kit";

<Slot className="typography-ui-label rounded-md border px-2 py-1">
  <a href="/docs">a link, styled by the slot</a>
</Slot>;`,
  ),
  argTypes: {
    children: {
      control: false,
      description: "Exactly one React element; the slot's props fold onto it.",
    },
    className: {
      control: "text",
      description: "Concatenated with the child's own classes.",
    },
  },
} satisfies Meta<typeof Slot>;

export default meta;
type Story = StoryObj<typeof meta>;

/** The slot's props fold onto its child: classes concatenate, handlers chain. */
export const MergesOntoChild: Story = {
  render: () => (
    <Slot
      className="typography-ui-label rounded-md border px-2 py-1"
      data-slot-demo="host"
    >
      <a href="#docs" className="text-muted-foreground">
        a link, styled by the slot
      </a>
    </Slot>
  ),
  ...source(`<Slot className="typography-ui-label rounded-md border px-2 py-1">
  <a href="/docs" className="text-muted-foreground">a link, styled by the slot</a>
</Slot>`),
};

export const StyleWins: Story = {
  render: () => (
    <Slot style={{ color: "var(--primary-text)" }}>
      <span style={{ color: "var(--status-error)" }}>
        the slot colour wins, the element stays
      </span>
    </Slot>
  ),
  ...source(`<Slot style={{ color: "var(--primary-text)" }}>
  <span style={{ color: "var(--status-error)" }}>the slot colour wins</span>
</Slot>`),
};
