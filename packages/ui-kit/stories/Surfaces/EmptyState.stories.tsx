import type { Meta, StoryObj } from "@storybook/react";

import { Button } from "../../src/components/button";
import { EmptyState } from "../../src/surfaces/empty-state";
import { docs, source } from "../lib/story-docs";

const meta = {
  title: "Surfaces/EmptyState",
  component: EmptyState,
  tags: ["autodocs"],
  parameters: docs(
    'What a panel shows when it has nothing to show: a quiet glyph, a label, one sentence, and the action that gets you out. It carries `role="status"`, so assistive technology announces the change when a loading panel resolves to empty. Keep the sentence to one line and the action to one verb.',
    `import { Button, EmptyState } from "@ttyx/ui-kit";

<EmptyState
  icon="search"
  title="No matching sessions"
  description="Nothing matches “ttyx” in this workspace."
  action={<Button size="sm">Clear filter</Button>}
/>;`,
  ),
  argTypes: {
    icon: {
      control: "text",
      description: "Sprite glyph for the mark.",
      table: { type: { summary: "IconName" } },
    },
    state: {
      control: "select",
      options: ["idle", "empty"],
      description:
        "Placeholder mode for an empty table or results region. `idle` is shown before any query; `empty` after a query returns nothing. Omit it for a plain empty state with no implicit copy.",
    },
    title: {
      control: "text",
      description: "The one-line label. Required unless `state` is set.",
    },
    description: {
      control: "text",
      description: "One sentence of context, not a paragraph.",
    },
    action: {
      control: false,
      description: "Usually a `Button`; rendered under the sentence.",
    },
    children: {
      control: false,
      description: "Extra content under the action, e.g. a retry countdown.",
    },
  },
  args: { icon: "search", title: "Nothing here yet" },
} satisfies Meta<typeof EmptyState>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Icon, label, one sentence, and the action that gets you out of it. */
export const WithAction: Story = {
  args: {
    icon: "search",
    title: "No matching sessions",
    description: "Nothing matches “ttyx” in this workspace.",
    action: <Button size="sm">Clear filter</Button>,
  },
  ...source(`<EmptyState
  icon="search"
  title="No matching sessions"
  description="Nothing matches “ttyx” in this workspace."
  action={<Button size="sm">Clear filter</Button>}
/>`),
};

export const SentenceOnly: Story = {
  args: { icon: "restart", title: "Nothing captured yet" },
  ...source(`<EmptyState icon="restart" title="Nothing captured yet" />`),
};

export const WithExtraContent: Story = {
  render: () => (
    <EmptyState
      icon="error-warning"
      title="Connection lost"
      description="ttyd stopped answering."
    >
      <p className="typography-micro text-muted-foreground">Retrying in 5s</p>
    </EmptyState>
  ),
  ...source(`<EmptyState icon="error-warning" title="Connection lost" description="ttyd stopped answering.">
  <p className="typography-micro text-muted-foreground">Retrying in 5s</p>
</EmptyState>`),
};

/** Without an icon or action it is still a complete state: the label and one
 *  sentence are the minimum. */
export const Bare: Story = {
  render: () => (
    <EmptyState
      title="No snapshots"
      description="A snapshot appears when a terminal closes."
    />
  ),
  ...source(
    `<EmptyState title="No snapshots" description="A snapshot appears when a terminal closes." />`,
  ),
};

/** The placeholder for an empty table before any query: a prompt to search, drawn
 *  entirely from the kit's localized defaults. */
export const Idle: Story = {
  render: () => <EmptyState state="idle" />,
  ...source(`<EmptyState state="idle" />`),
};

/** The placeholder after a query completes with no results, also from the kit's
 *  localized defaults. */
export const Empty: Story = {
  render: () => <EmptyState state="empty" />,
  ...source(`<EmptyState state="empty" />`),
};
