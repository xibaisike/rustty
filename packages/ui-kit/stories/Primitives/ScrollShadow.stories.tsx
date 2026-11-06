import type { Meta, StoryObj } from "@storybook/react";

import { ScrollShadow } from "../../src/components/ScrollShadow";
import { docs, source } from "../lib/story-docs";

const meta = {
  title: "Primitives/ScrollShadow",
  component: ScrollShadow,
  tags: ["autodocs"],
  parameters: docs(
    "Fades the scroll edges of any element. The hook behind it sets `data-top-scroll` / `data-bottom-scroll` (or the horizontal pair), and CSS paints the gradient. Use it when the element must stay a plain scroller; `ScrollableOverlay` combines it with the overlay thumb.",
    `import { ScrollShadow } from "@ttyx/ui-kit";

<ScrollShadow className="h-48 overflow-y-auto">
  {rows}
</ScrollShadow>;`,
  ),
  argTypes: {
    as: {
      control: false,
      description: "Element or component to render instead of `div`.",
      table: { defaultValue: { summary: '"div"' } },
    },
    orientation: {
      control: "inline-radio",
      options: ["vertical", "horizontal"],
      description: "Which axis fades.",
      table: { defaultValue: { summary: "vertical" } },
    },
    size: {
      control: "number",
      description: "Fade length in pixels.",
      table: { defaultValue: { summary: "48" } },
    },
    offset: {
      control: "number",
      description: "Distance from the edge before the fade starts.",
      table: { defaultValue: { summary: "0" } },
    },
    isEnabled: {
      control: "boolean",
      description: "Turn tracking and fades off without unmounting.",
      table: { defaultValue: { summary: "true" } },
    },
    hideTopShadow: {
      control: "boolean",
      description: "Suppress the start-edge fade.",
      table: { defaultValue: { summary: "false" } },
    },
    hideBottomShadow: {
      control: "boolean",
      description: "Suppress the end-edge fade.",
      table: { defaultValue: { summary: "false" } },
    },
    observeMutations: {
      control: "boolean",
      description: "Re-measure when children change.",
      table: { defaultValue: { summary: "true" } },
    },
    onVisibilityChange: {
      action: "visibilityChanged",
      description: "Called with `none`, `top`, `bottom` or `both`.",
    },
    className: {
      control: false,
      description: "The scroller's classes, including its overflow and size.",
    },
  },
  args: {
    orientation: "vertical",
    size: 48,
    offset: 0,
    isEnabled: true,
    hideTopShadow: false,
    hideBottomShadow: false,
    observeMutations: true,
  },
} satisfies Meta<typeof ScrollShadow>;

export default meta;
type Story = StoryObj<typeof meta>;

/** `data-top-scroll` / `data-bottom-scroll` drive the fades in CSS. */
export const Vertical: Story = {
  render: () => (
    <ScrollShadow className="h-48 w-72 overflow-y-auto rounded-xl border p-3">
      <ol className="flex flex-col gap-2 typography-meta">
        {Array.from({ length: 24 }, (_, i) => (
          <li key={i}>session-{String(i + 1).padStart(2, "0")}</li>
        ))}
      </ol>
    </ScrollShadow>
  ),
  ...source(`<ScrollShadow className="h-48 overflow-y-auto">
  {rows.map((row) => <p key={row.id}>{row.label}</p>)}
</ScrollShadow>`),
};

export const Horizontal: Story = {
  render: () => (
    <ScrollShadow
      orientation="horizontal"
      size={32}
      className="h-20 w-72 overflow-x-auto rounded-xl border p-3"
    >
      <div className="flex gap-2">
        {Array.from({ length: 12 }, (_, i) => (
          <span
            key={i}
            className="oc-raised shrink-0 rounded-md border px-3 py-1 typography-ui-label"
          >
            tab {i + 1}
          </span>
        ))}
      </div>
    </ScrollShadow>
  ),
  ...source(`<ScrollShadow orientation="horizontal" size={32} className="overflow-x-auto">
  {tabs}
</ScrollShadow>`),
};

export const HiddenTop: Story = {
  render: () => (
    <ScrollShadow
      hideTopShadow
      className="h-40 w-72 overflow-y-auto rounded-xl border p-3"
    >
      {Array.from({ length: 18 }, (_, i) => (
        <p key={i} className="typography-meta">
          line {i + 1}
        </p>
      ))}
    </ScrollShadow>
  ),
  ...source(`<ScrollShadow hideTopShadow className="h-40 overflow-y-auto">
  {lines}
</ScrollShadow>`),
};
