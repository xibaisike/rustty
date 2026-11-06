import type { Meta, StoryObj } from "@storybook/react";

import { Button } from "../../src/components/button";
import { Icon } from "../../src/icon/Icon";
import { EmptyState } from "../../src/surfaces/empty-state";
import { HoverActionRow } from "../../src/surfaces/hover-action-row";
import { PanelChrome } from "../../src/surfaces/panel-chrome";
import { docs, source } from "../lib/story-docs";

const meta = {
  title: "Surfaces/PanelChrome",
  component: PanelChrome,
  tags: ["autodocs"],
  parameters: docs(
    "The frame every side panel wears: a fixed header (label plus an actions slot) over a region that scrolls inside the panel. The header never moves with the content, the page behind is not the scroller, and the body mounts the kit's overlay scrollbar. `scrollShadow` adds edge fades to the body.",
    `import { Button, Icon, PanelChrome } from "@ttyx/ui-kit";

<PanelChrome
  title="Sessions"
  scrollShadow
  actions={<Button size="xs" variant="ghost" aria-label="New session"><Icon name="add" /></Button>}
>
  {rows}
</PanelChrome>;`,
  ),
  argTypes: {
    title: {
      control: "text",
      description:
        "Header label. Chrome text is a role, so this is a plain string.",
    },
    actions: {
      control: false,
      description: "Header actions at the header's end.",
    },
    scrollShadow: {
      control: "boolean",
      description: "Fade the body's scroll edges as it scrolls.",
      table: { defaultValue: { summary: "false" } },
    },
    headerClassName: {
      control: false,
      description: "Extra classes on the header row.",
    },
    bodyClassName: {
      control: false,
      description: "Extra classes on the scrolling body.",
    },
    children: {
      control: false,
      description: "The panel body, normally rows or an EmptyState.",
    },
  },
  args: { title: "Sessions" },
} satisfies Meta<typeof PanelChrome>;

export default meta;
type Story = StoryObj<typeof meta>;

/** The header never moves; the region under it scrolls inside the panel. */
export const WithContent: Story = {
  render: () => (
    <div className="h-80 w-80">
      <PanelChrome
        title="Sessions"
        scrollShadow
        actions={
          <Button size="xs" variant="ghost" aria-label="New session">
            <Icon name="add" className="size-3.5" />
          </Button>
        }
      >
        {Array.from({ length: 14 }, (_, i) => (
          <HoverActionRow
            key={i}
            meta={`${i}m`}
            actions={
              <Button size="xs" variant="ghost">
                ⋮
              </Button>
            }
            actionCount={1}
          >
            session-{String(i + 1).padStart(2, "0")}
          </HoverActionRow>
        ))}
      </PanelChrome>
    </div>
  ),
  ...source(`<PanelChrome
  title="Sessions"
  scrollShadow
  actions={<Button size="xs" variant="ghost" aria-label="New session"><Icon name="add" /></Button>}
>
  {sessions.map((session) => <SessionRow key={session.id} session={session} />)}
</PanelChrome>`),
};

export const Empty: Story = {
  render: () => (
    <div className="h-64 w-80">
      <PanelChrome title="Snapshots">
        <EmptyState
          icon="search"
          title="No snapshots yet"
          description="Capture the page a terminal was showing when it closed."
          action={<Button size="sm">Capture now</Button>}
        />
      </PanelChrome>
    </div>
  ),
  ...source(`<PanelChrome title="Snapshots">
  <EmptyState
    icon="search"
    title="No snapshots yet"
    description="Capture the page a terminal was showing when it closed."
    action={<Button size="sm">Capture now</Button>}
  />
</PanelChrome>`),
};

export const HeaderOnly: Story = {
  render: () => (
    <div className="h-40 w-80">
      <PanelChrome title="Info" />
    </div>
  ),
  ...source(`<PanelChrome title="Info" />`),
};

/** A header without a title still keeps its action at the end. */
export const ActionOnly: Story = {
  render: () => (
    <div className="h-40 w-80">
      <PanelChrome
        actions={
          <Button size="xs" variant="ghost" aria-label="Refresh">
            <Icon name="restart" className="size-3.5" />
          </Button>
        }
      >
        <p className="typography-meta text-muted-foreground">
          The body starts under a titleless header.
        </p>
      </PanelChrome>
    </div>
  ),
  ...source(`<PanelChrome actions={<Button size="xs" variant="ghost" aria-label="Refresh"><Icon name="restart" /></Button>}>
  <p className="typography-meta">Body</p>
</PanelChrome>`),
};
