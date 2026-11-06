import type { Meta, StoryObj } from "@storybook/react";
import React from "react";

import { OverlayScrollbar } from "../../src/components/OverlayScrollbar";
import { UiKitProvider } from "../../src/i18n";
import { docs, source } from "../lib/story-docs";

const meta = {
  title: "Primitives/OverlayScrollbar",
  component: OverlayScrollbar,
  tags: ["autodocs"],
  parameters: docs(
    "A floating scrollbar painted by the kit over a scroller you already own. It measures the container, fades after activity, reveals on hover, and drag-scrolls. `ScrollableOverlay` mounts one automatically; use this component directly only when the markup must stay yours. Presentation comes from `styles/scrollbars.css` and the `--oc-scrollbar-*` tokens.",
    `import { OverlayScrollbar } from "@ttyx/ui-kit";
import { useRef } from "react";

const ref = useRef<HTMLDivElement>(null);

<div className="overlay-scrollbar-wrapper relative flex h-56 flex-col overflow-hidden">
  <div ref={ref} className="overlay-scrollbar-target overlay-scrollbar-container flex-1 overflow-auto">
    {rows}
  </div>
  <OverlayScrollbar containerRef={ref} />
</div>;`,
  ),
  argTypes: {
    containerRef: {
      control: false,
      description:
        "Ref to the scrolling element. Container replacement is picked up on the next commit.",
    },
    alwaysVisible: {
      control: "boolean",
      description: "Force thumbs visible; defaults to the provider flag.",
    },
    disableHorizontal: {
      control: "boolean",
      description: "Hide the horizontal thumb and skip horizontal geometry.",
    },
    minThumbSize: {
      control: "number",
      description: "Minimum thumb length in CSS pixels.",
    },
    hideDelayMs: {
      control: "number",
      description: "Inactivity before the thumb fades.",
    },
    userIntentOnly: {
      control: "boolean",
      description: "Require recent user input in auto-hide mode.",
    },
    suppressVisibility: {
      control: "boolean",
      description: "Hide programmatic scroll motion unless dragging.",
    },
    verticalTrackStart: {
      control: "number",
      description: "Pixels kept clear above the vertical track.",
    },
    observeMutations: {
      control: "boolean",
      description: "Track direct-child replacement.",
    },
    onThumbDragStart: {
      action: "dragStarted",
      description: "Called when a thumb drag starts.",
    },
    className: {
      control: false,
      description: "Classes on the scrollbar root.",
    },
  },
  args: {
    containerRef: {
      current: null,
    } as unknown as React.RefObject<HTMLDivElement>,
    disableHorizontal: false,
    observeMutations: true,
  },
} satisfies Meta<typeof OverlayScrollbar>;

export default meta;
type Story = StoryObj<typeof meta>;

/** The thumb is a sibling overlay of the scroller: the container scrolls,
 *  `OverlayScrollbar` measures it and paints/drag-scrolls the chrome preset.
 *  Presentation comes from styles/scrollbars.css and the `--oc-scrollbar-*`
 *  tokens, so the light/dark toolbar toggle flips the ink as well. */
function ScrollerDemo({
  alwaysVisible,
  bothAxes,
}: {
  alwaysVisible?: boolean;
  bothAxes?: boolean;
}) {
  const ref = React.useRef<HTMLDivElement>(null);
  return (
    <div className="overlay-scrollbar-wrapper relative flex h-56 w-72 flex-col min-h-0 overflow-hidden rounded-xl border">
      <div
        ref={ref}
        className={
          bothAxes
            ? "overlay-scrollbar-target overlay-scrollbar-container min-h-0 w-full flex-1 overflow-auto px-3 py-2 typography-meta"
            : "overlay-scrollbar-target overlay-scrollbar-container min-h-0 w-full flex-1 overflow-y-auto overflow-x-hidden px-3 py-2 typography-meta"
        }
      >
        {Array.from({ length: 30 }, (_, i) => (
          <p key={i} className={bothAxes ? "whitespace-nowrap" : undefined}>
            {bothAxes
              ? `row ${i + 1} — long content that also overflows horizontally`
              : `row ${i + 1}`}
          </p>
        ))}
      </div>
      <OverlayScrollbar
        containerRef={ref}
        alwaysVisible={alwaysVisible}
        disableHorizontal={!bothAxes}
      />
    </div>
  );
}

export const Fading: Story = {
  render: () => <ScrollerDemo />,
  ...source(`<div className="overlay-scrollbar-wrapper relative flex h-56 flex-col overflow-hidden">
  <div ref={ref} className="overlay-scrollbar-target overlay-scrollbar-container flex-1 overflow-y-auto">
    {rows}
  </div>
  <OverlayScrollbar containerRef={ref} />
</div>`),
};

export const AlwaysVisible: Story = {
  render: () => <ScrollerDemo alwaysVisible />,
  ...source(`<OverlayScrollbar containerRef={ref} alwaysVisible />`),
};

export const BothAxes: Story = {
  render: () => <ScrollerDemo bothAxes />,
  ...source(
    `<OverlayScrollbar containerRef={ref} disableHorizontal={false} />`,
  ),
};

/** The app-wide seam: `UiKitProvider alwaysShowScrollbars` is the store
 *  replacement, and a per-component `alwaysVisible` prop overrides it. */
export const ProviderSeam: Story = {
  render: () => (
    <UiKitProvider alwaysShowScrollbars>
      <ScrollerDemo />
    </UiKitProvider>
  ),
  ...source(`<UiKitProvider alwaysShowScrollbars>
  <App />
</UiKitProvider>`),
};
