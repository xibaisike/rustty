import type { Meta, StoryObj } from "@storybook/react";
import React from "react";

import { Tab, Tabs } from "../../src/components/tabs";
import { docs, source } from "../lib/story-docs";

const meta = {
  title: "Primitives/Tabs",
  component: Tabs,
  tags: ["autodocs"],
  parameters: docs(
    "A horizontal, scrollable tab bar with roving focus. A tab picks one of four looks — `button` (raised pill, default), `ghost` (text-only), `shadcn` (segmented track), or `chrome` (browser tabs) — independent of the Button. When the row overflows, the edges fade and optionally carry scroll buttons — only while there is more to see. The bar is controlled (`value` + `onValueChange`) or uncontrolled (`defaultValue`).",
    `import { Tab, Tabs } from "@ttyx/ui-kit";

<Tabs value={view} onValueChange={setView}>
  <Tab value="overview">Overview</Tab>
  <Tab value="changes">Changes</Tab>
  <Tab value="terminal">Terminal</Tab>
</Tabs>;`,
    { subcomponents: { Tab } },
  ),
  argTypes: {
    value: { control: "text", description: "Controlled selected tab value." },
    defaultValue: {
      control: "text",
      description: "Selected tab when uncontrolled.",
    },
    onValueChange: {
      action: "changed",
      description: "Called with the next tab value.",
    },
    size: {
      control: "inline-radio",
      options: ["xs", "sm", "default", "lg"],
      description:
        "Button size for every tab, from the same ladder as `Button`.",
      table: { defaultValue: { summary: "sm" } },
    },
    variant: {
      control: "select",
      options: ["button", "ghost", "shadcn", "chrome"],
      description: "Look of the tabs.",
      table: { defaultValue: { summary: "button" } },
    },
    overflow: {
      control: "inline-radio",
      options: ["fade", "buttons", "both", "hidden"],
      description: "Edge affordance when the row overflows.",
      table: { defaultValue: { summary: "both" } },
    },
    bgColor: {
      control: "text",
      description:
        "CSS background color for the selected tab in the `chrome` variant.",
    },
    tabListClassName: {
      control: false,
      description:
        "Extra classes for the scroller (the tablist) inside the bar.",
    },
    className: { control: false, description: "Extra classes for the bar." },
    "aria-label": {
      control: "text",
      description: "Accessible name for the tab bar.",
    },
  },
  args: {
    defaultValue: "Overview",
    size: "sm",
    variant: "button",
    overflow: "both",
  },
} satisfies Meta<typeof Tabs>;

export default meta;
type Story = StoryObj<typeof meta>;

const names = [
  "Overview",
  "Changes",
  "Terminal",
  "Files",
  "Commits",
  "Settings",
  "Preview",
  "Logs",
];

function DemoTabs(
  props: { overflow?: "fade" | "buttons" | "both" | "hidden" } = {},
) {
  const [value, setValue] = React.useState("Overview");
  return (
    <Tabs
      value={value}
      onValueChange={setValue}
      overflow={props.overflow}
      className="max-w-md"
    >
      {names.slice(0, 4).map((name) => (
        <Tab key={name} value={name}>
          {name}
        </Tab>
      ))}
    </Tabs>
  );
}

/** Fits the container: no edge affordance, the selected tab is the raised
 *  `button` pill, the rest stay quiet. */
export const Default: Story = {
  render: () => <DemoTabs />,
  ...source(`<Tabs value={view} onValueChange={setView}>
  <Tab value="Overview">Overview</Tab>
  <Tab value="Changes">Changes</Tab>
  <Tab value="Terminal">Terminal</Tab>
  <Tab value="Files">Files</Tab>
</Tabs>`),
};

/** Every size, riding the Button ladder. */
export const Sizes: Story = {
  render: () => (
    <div className="flex flex-col gap-3">
      {(["xs", "sm", "default", "lg"] as const).map((size, row) => (
        <Tabs key={size} size={size} defaultValue={names[row]}>
          {names.slice(0, 4).map((name) => (
            <Tab key={name} value={name}>
              {name}
            </Tab>
          ))}
        </Tabs>
      ))}
    </div>
  ),
  ...source(`<Tabs size="xs">…</Tabs>
<Tabs size="sm">…</Tabs>
<Tabs size="default">…</Tabs>
<Tabs size="lg">…</Tabs>`),
};

/** More tabs than the container holds: both edges fade and carry a scroll
 *  button while there is more to see, and only then. The selected tab follows
 *  the keyboard into view. */
export const Overflow: Story = {
  render: () => (
    <Tabs className="w-72" defaultValue="Terminal">
      {names.map((name) => (
        <Tab key={name} value={name}>
          {name}
        </Tab>
      ))}
    </Tabs>
  ),
  ...source(`<Tabs className="w-72" defaultValue="Terminal">
  {views.map((view) => <Tab key={view} value={view}>{view}</Tab>)}
</Tabs>`),
};

/** The quiet variant: the clipped edge fades, no chevron button. */
export const OverflowFade: Story = {
  render: () => (
    <Tabs className="w-72" overflow="fade" defaultValue="Commits">
      {names.map((name) => (
        <Tab key={name} value={name}>
          {name}
        </Tab>
      ))}
    </Tabs>
  ),
  ...source(
    `<Tabs className="w-72" overflow="fade" defaultValue="Commits">…</Tabs>`,
  ),
};

/** A disabled tab reads dimmed and steps over in the keyboard ring. */
export const WithDisabled: Story = {
  render: () => (
    <Tabs className="w-80" defaultValue="Overview">
      {names.slice(0, 6).map((name, i) => (
        <Tab key={name} value={name} disabled={i === 2}>
          {name}
        </Tab>
      ))}
    </Tabs>
  ),
  ...source(`<Tab value="terminal" disabled>Terminal</Tab>`),
};

/** The four tab looks, independent of the Button. */
export const SelectedVariant: Story = {
  render: () => (
    <div className="flex flex-col gap-3">
      {(["button", "ghost", "shadcn", "chrome"] as const).map((variant) => (
        <Tabs
          key={variant}
          variant={variant}
          defaultValue={names[0]}
          className="w-72"
        >
          {names.slice(0, 5).map((name) => (
            <Tab key={name} value={name}>
              {name}
            </Tab>
          ))}
        </Tabs>
      ))}
    </div>
  ),
  ...source(`<Tabs variant="button" defaultValue="Overview">…</Tabs>
      <Tabs variant="ghost" defaultValue="Overview">…</Tabs>
      <Tabs variant="shadcn" defaultValue="Overview">…</Tabs>
      <Tabs variant="chrome" defaultValue="Overview">…</Tabs>`),
};

/** `asChild` turns a tab into a router link; the bar still drives selection. */
export const AsChild: Story = {
  render: () => (
    <Tabs defaultValue="docs">
      <Tab value="docs" asChild>
        <a href="#docs">Docs</a>
      </Tab>
      <Tab value="api" asChild>
        <a href="#api">API</a>
      </Tab>
    </Tabs>
  ),
  ...source(`<Tabs defaultValue="docs">
  <Tab value="docs" asChild><a href="/docs">Docs</a></Tab>
  <Tab value="api" asChild><a href="/api">API</a></Tab>
</Tabs>`),
};
