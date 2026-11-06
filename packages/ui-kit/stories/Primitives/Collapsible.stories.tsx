import type { Meta, StoryObj } from "@storybook/react";

import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "../../src/components/collapsible";
import { docs, source } from "../lib/story-docs";

const meta = {
  title: "Primitives/Collapsible",
  component: Collapsible,
  tags: ["autodocs"],
  parameters: docs(
    "A disclosure built on Base UI: a trigger and a panel that can be opened and closed. The trigger row is quiet chrome and the panel fades rather than animating height. Use it for optional detail inside a panel; use `Tabs` when only one section shows at a time.",
    `import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@ttyx/ui-kit";

<Collapsible defaultOpen>
  <CollapsibleTrigger>Registries</CollapsibleTrigger>
  <CollapsibleContent>…</CollapsibleContent>
</Collapsible>;`,
    { subcomponents: { CollapsibleTrigger, CollapsibleContent } },
  ),
  argTypes: {
    open: { control: "boolean", description: "Controlled open state." },
    defaultOpen: {
      control: "boolean",
      description: "Open state when uncontrolled.",
      table: { defaultValue: { summary: "false" } },
    },
    onOpenChange: {
      action: "openChanged",
      description: "Called with the next open state.",
    },
    disabled: { control: "boolean", description: "Disables the trigger." },
    children: { control: false, description: "A trigger and the panel." },
  },
  args: { defaultOpen: true, disabled: false },
} satisfies Meta<typeof Collapsible>;

export default meta;
type Story = StoryObj<typeof meta>;

/** The header is quiet chrome; only opacity animates, never height jumps. */
export const Section: Story = {
  render: () => (
    <div className="w-72">
      <Collapsible defaultOpen>
        <CollapsibleTrigger>Registries</CollapsibleTrigger>
        <CollapsibleContent>
          <ul className="flex flex-col gap-1 ps-3 typography-meta text-muted-foreground">
            <li>sessions · 12</li>
            <li>worktrees · 3</li>
            <li>commands · 8</li>
          </ul>
        </CollapsibleContent>
      </Collapsible>
    </div>
  ),
  ...source(`<Collapsible defaultOpen>
  <CollapsibleTrigger>Registries</CollapsibleTrigger>
  <CollapsibleContent>
    <ul className="flex flex-col gap-1 ps-3 typography-meta text-muted-foreground">
      <li>sessions · 12</li>
      <li>worktrees · 3</li>
      <li>commands · 8</li>
    </ul>
  </CollapsibleContent>
</Collapsible>`),
};

export const Sizes: Story = {
  render: () => (
    <div className="flex w-72 flex-col gap-2">
      {(["l", "m", "s", "xs"] as const).map((size) => (
        <Collapsible key={size} defaultOpen>
          <CollapsibleTrigger size={size}>
            {size.toUpperCase()} registries
          </CollapsibleTrigger>
          <CollapsibleContent>
            <p className="ps-3 typography-meta text-muted-foreground">
              sessions · 12
            </p>
          </CollapsibleContent>
        </Collapsible>
      ))}
    </div>
  ),
  ...source(`{(["l", "m", "s", "xs"] as const).map((size) => (
  <Collapsible key={size} defaultOpen>
    <CollapsibleTrigger size={size}>{size.toUpperCase()} registries</CollapsibleTrigger>
    <CollapsibleContent>…</CollapsibleContent>
  </Collapsible>
))}`),
};

export const Closed: Story = {
  render: () => (
    <div className="w-72">
      <Collapsible>
        <CollapsibleTrigger>Snapshots</CollapsibleTrigger>
        <CollapsibleContent>
          <p className="ps-3 typography-meta text-muted-foreground">
            Nothing captured yet.
          </p>
        </CollapsibleContent>
      </Collapsible>
    </div>
  ),
  ...source(`<Collapsible>
  <CollapsibleTrigger>Snapshots</CollapsibleTrigger>
  <CollapsibleContent>
    <p className="ps-3 typography-meta text-muted-foreground">Nothing captured yet.</p>
  </CollapsibleContent>
</Collapsible>`),
};

/** A trigger can be any child via `asChild`, while the panel keeps the
 *  provider's semantics. */
export const AsChild: Story = {
  render: () => (
    <div className="w-72">
      <Collapsible>
        <CollapsibleTrigger asChild>
          <button
            type="button"
            className="flex w-full items-center justify-between rounded-lg px-2 py-1.5 typography-ui-label hover:bg-interactive-hover"
          >
            Advanced <span aria-hidden>›</span>
          </button>
        </CollapsibleTrigger>
        <CollapsibleContent>
          <p className="ps-3 typography-meta text-muted-foreground">
            Retry limit, timeout, and proxy.
          </p>
        </CollapsibleContent>
      </Collapsible>
    </div>
  ),
  ...source(`<CollapsibleTrigger asChild>
  <button type="button" className="flex w-full items-center justify-between">
    Advanced <span aria-hidden>›</span>
  </button>
</CollapsibleTrigger>`),
};
