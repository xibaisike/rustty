import type { Meta, StoryObj } from "@storybook/react";

import { ScrollableOverlay } from "../../src/components/ScrollableOverlay";
import { docs, source } from "../lib/story-docs";

const meta = {
  title: "Primitives/ScrollableOverlay",
  component: ScrollableOverlay,
  tags: ["autodocs"],
  parameters: docs(
    "A scroller that mounts the kit's overlay thumb automatically. It is a two-element structure (`.overlay-scrollbar-wrapper` plus the scrolling child), fills its flex parent by default, and can add the edge fades with `useScrollShadow`. Use it instead of `overflow-auto` whenever a panel body scrolls.",
    `import { ScrollableOverlay } from "@ttyx/ui-kit";

<div className="flex h-56 flex-col rounded-xl border">
  <ScrollableOverlay useScrollShadow>
    {rows}
  </ScrollableOverlay>
</div>;`,
  ),
  argTypes: {
    as: {
      control: false,
      description:
        "Element/component to render as the scroller (e.g. `textarea`).",
      table: { defaultValue: { summary: '"div"' } },
    },
    fillContainer: {
      control: "boolean",
      description:
        "Fill the flex parent (`flex-1 min-h-0`) instead of sizing to content.",
      table: { defaultValue: { summary: "true" } },
    },
    disableHorizontal: {
      control: "boolean",
      description: "Scroll vertically only and hide the horizontal thumb.",
      table: { defaultValue: { summary: "false" } },
    },
    useScrollShadow: {
      control: "boolean",
      description: "Add `ScrollShadow` edge fades.",
      table: { defaultValue: { summary: "false" } },
    },
    scrollShadowSize: {
      control: "number",
      description: "Fade length in pixels.",
    },
    hideTopScrollShadow: {
      control: "boolean",
      description: "Suppress the top fade.",
    },
    hideBottomScrollShadow: {
      control: "boolean",
      description: "Suppress the bottom fade.",
    },
    preventOverscroll: {
      control: "boolean",
      description: "Stop scroll chaining at the boundaries.",
      table: { defaultValue: { summary: "false" } },
    },
    userIntentOnly: {
      control: "boolean",
      description: "Reveal the thumb only after recent user input.",
    },
    verticalTrackStart: {
      control: "number",
      description: "Pixels kept clear above the vertical track.",
    },
    minThumbSize: {
      control: "number",
      description: "Minimum thumb length in CSS pixels.",
    },
    hideDelayMs: {
      control: "number",
      description: "Inactivity before a thumb fades out.",
    },
    observeMutations: {
      control: "boolean",
      description: "Re-measure when children change.",
      table: { defaultValue: { summary: "true" } },
    },
    outerClassName: { control: false, description: "Classes for the wrapper." },
    className: {
      control: false,
      description: "Classes for the scrolling element.",
    },
    scrollbarClassName: {
      control: false,
      description: "Classes for the overlay thumb element.",
    },
  },
  args: {
    fillContainer: true,
    disableHorizontal: false,
    useScrollShadow: false,
    preventOverscroll: false,
    observeMutations: true,
  },
} satisfies Meta<typeof ScrollableOverlay>;

export default meta;
type Story = StoryObj<typeof meta>;

const rows = Array.from({ length: 30 }, (_, i) => <p key={i}>row {i + 1}</p>);

/** The container scrolls under the preset overlay thumb; `useScrollShadow` adds the edge fades. */
export const FillingParent: Story = {
  render: () => (
    <div className="flex h-56 w-72 flex-col rounded-xl border">
      <ScrollableOverlay
        preventOverscroll
        className="px-3 py-2 typography-meta"
      >
        {rows}
      </ScrollableOverlay>
    </div>
  ),
  ...source(`<div className="flex h-56 flex-col rounded-xl border">
  <ScrollableOverlay preventOverscroll>
    {rows}
  </ScrollableOverlay>
</div>`),
};

export const WithShadow: Story = {
  render: () => (
    <div className="flex h-56 w-72 flex-col rounded-xl border">
      <ScrollableOverlay
        useScrollShadow
        scrollShadowSize={28}
        className="px-3 py-2 typography-meta"
      >
        {rows}
      </ScrollableOverlay>
    </div>
  ),
  ...source(`<ScrollableOverlay useScrollShadow scrollShadowSize={28}>
  {rows}
</ScrollableOverlay>`),
};

export const AsTextarea: Story = {
  render: () => (
    <div className="flex h-40 w-72 flex-col rounded-xl border">
      <ScrollableOverlay
        as="textarea"
        disableHorizontal
        aria-label="Notes"
        className="px-3 py-2 typography-meta"
      />
    </div>
  ),
  ...source(
    `<ScrollableOverlay as="textarea" disableHorizontal aria-label="Notes" />`,
  ),
};

export const SizedToContent: Story = {
  render: () => (
    <div className="w-72 rounded-xl border p-2">
      <ScrollableOverlay
        fillContainer={false}
        disableHorizontal
        className="max-h-24 rounded-md bg-muted px-2 py-1 typography-meta"
      >
        {Array.from({ length: 10 }, (_, i) => (
          <p key={i}>line {i + 1}</p>
        ))}
      </ScrollableOverlay>
    </div>
  ),
  ...source(`<ScrollableOverlay fillContainer={false} disableHorizontal className="max-h-24">
  {lines}
</ScrollableOverlay>`),
};
