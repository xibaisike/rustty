import type { Meta, StoryObj } from "@storybook/react";
import { useState } from "react";

import { Button } from "../../src/components/button";
import { Icon } from "../../src/icon/Icon";
import { HoverActionRow } from "../../src/surfaces/hover-action-row";
import { docs, source } from "../lib/story-docs";

const meta = {
  title: "Surfaces/HoverActionRow",
  component: HoverActionRow,
  tags: ["autodocs"],
  parameters: docs(
    "A list row whose actions appear without moving anything: the actions sit over the row's end, the covered meta fades, and the label's tail dissolves under them through `oc-actions-mask`. The reserve is a fixed width per action count, so revealing two actions never reflows the list. Keyboard users get the same reveal via `focus-within`; `alwaysShowActions` keeps them shown while a row menu is open.",
    `import { Button, HoverActionRow, Icon } from "@ttyx/ui-kit";

<HoverActionRow
  selected={selected}
  leading={<Icon name="terminal-box" />}
  meta="3m"
  actionCount={2}
  actions={
    <>
      <Button size="xs" variant="ghost" aria-label="Rename"><Icon name="pencil" /></Button>
      <Button size="xs" variant="ghost" aria-label="Close"><Icon name="close" /></Button>
    </>
  }
>
  ttyx-frontend
</HoverActionRow>;`,
  ),
  argTypes: {
    children: {
      control: "text",
      description: "The row label. Its tail fades under the actions.",
    },
    leading: {
      control: false,
      description: "Leading marker (icon, status dot) — never covered.",
    },
    meta: {
      control: "text",
      description:
        "Trailing meta (timestamp, count) — fades while actions show.",
    },
    actions: {
      control: false,
      description: "Hover-revealed actions, rendered at the row's end.",
    },
    actionCount: {
      control: "number",
      description: "Picks the default reserve from the action count.",
    },
    actionsReserve: {
      control: "number",
      description:
        "How far actions reach in, in pixels. Overrides the count-derived reserve.",
    },
    alwaysShowActions: {
      control: "boolean",
      description: "Reveal regardless of hover, e.g. while a row menu is open.",
    },
    selected: {
      control: "boolean",
      description: "Selection face for the row.",
    },
    as: {
      control: false,
      description: "Render as an interactive element, e.g. `button` or `a`.",
    },
  },
  args: { children: "a session row", meta: "3m" },
} satisfies Meta<typeof HoverActionRow>;

export default meta;
type Story = StoryObj<typeof meta>;

/** The actions sit over the row's end; the meta fades and the label's tail
 *  dissolves under them through `oc-actions-mask`. Nothing re-lays out. */
function SessionList() {
  const [selected, setSelected] = useState(1);

  return (
    <div className="flex w-80 flex-col gap-0.5">
      {[
        "ttyx-frontend",
        "ttyx-server",
        "docs-rewrite",
        "spike-wasm-terminal",
      ].map((label, index) => (
        <HoverActionRow
          key={label}
          as="button"
          onClick={() => setSelected(index)}
          selected={selected === index}
          leading={
            <Icon
              name={index % 2 ? "arrow-right-s" : "check"}
              className="size-3.5 text-muted-foreground"
            />
          }
          meta={`${index + 1}m`}
          actions={
            <>
              <Button size="xs" variant="ghost" aria-label="Rename">
                <Icon name="restart" className="size-3.5" />
              </Button>
              <Button size="xs" variant="ghost" aria-label="Close">
                <Icon name="close" className="size-3.5" />
              </Button>
            </>
          }
          actionCount={2}
        >
          {label}
        </HoverActionRow>
      ))}
    </div>
  );
}

export const SidebarRows: Story = {
  render: () => <SessionList />,
  ...source(`<HoverActionRow
  as="button"
  selected={selected === index}
  leading={<Icon name="check" className="size-3.5 text-muted-foreground" />}
  meta="1m"
  actionCount={2}
  actions={
    <>
      <Button size="xs" variant="ghost" aria-label="Rename"><Icon name="pencil" /></Button>
      <Button size="xs" variant="ghost" aria-label="Close"><Icon name="close" /></Button>
    </>
  }
>
  {label}
</HoverActionRow>`),
};

/** Keyboard users get the same reveal: focus inside the row shows the actions. */
export const OneAction: Story = {
  render: () => (
    <div className="w-80">
      <HoverActionRow
        actions={
          <Button size="xs" variant="ghost">
            Open
          </Button>
        }
        actionCount={1}
        meta="now"
      >
        a single action needs less reach-in
      </HoverActionRow>
    </div>
  ),
  ...source(`<HoverActionRow
  actions={<Button size="xs" variant="ghost">Open</Button>}
  actionCount={1}
  meta="now"
>
  a single action needs less reach-in
</HoverActionRow>`),
};

/** A row menu keeps the actions shown, so what they cover gives way too. */
export const AlwaysShown: Story = {
  render: () => (
    <div className="w-80">
      <HoverActionRow
        alwaysShowActions
        actions={
          <Button size="xs" variant="ghost">
            Pin
          </Button>
        }
        actionCount={1}
        meta="8m"
      >
        menu open over this row
      </HoverActionRow>
    </div>
  ),
  ...source(`<HoverActionRow alwaysShowActions actions={<Button size="xs">Pin</Button>} actionCount={1}>
  menu open over this row
</HoverActionRow>`),
};
