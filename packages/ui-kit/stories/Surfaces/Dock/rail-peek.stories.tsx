import type { Meta, StoryObj } from "@storybook/react";
import { useRef } from "react";

import { DockRailPeek } from "../../../src/surfaces/dock/dock-rail-peek";
import { docs } from "../../lib/story-docs";
import { noop, StubPanel, SurfaceTitle, storyNote, WorkArea } from "./utils";

const meta = {
  title: "Surfaces/Dock/RailPeek",
  component: DockRailPeek,
  tags: ["autodocs"],
  parameters: docs(
    "The rail's hover preview card: the previewed surface's panel floated at the edge of the zone it lives in, sized the way the user resized that surface — but drawn outside the zone frames, so the work area never resizes, no zone state changes, and nothing refits. The caller owns the preview state machine (phase, dismiss, hover choreography); the card owns its geometry and slide.",
    `import { DockRailPeek } from "@ttyx/ui-kit";

<DockRailPeek
  zone="right"
  surfaceId={peek.surfaceId}
  phase={peek.phase}
  animationMs={peek.animationMs}
  overlayRef={peek.overlayRef}
  ariaLabel={\`\${peek.label} preview\`}
  title={...}
  rememberedSize={peek.rememberedSize}
  onDismiss={peek.dismiss}
  {...peek.panelHandlers}
/>;`,
  ),
  argTypes: {
    zone: {
      control: "select",
      options: ["left", "right", "bottom"],
      description: "Which of the three edges this card belongs to.",
    },
    surfaceId: {
      control: "text",
      description: "The previewed surface, for the card's data hooks.",
    },
    phase: {
      control: "inline-radio",
      options: ["in", "out"],
      description: "The slide phase the caller's state machine reports.",
    },
    animationMs: {
      control: "number",
      description: "Slide duration; zero with reduced motion.",
    },
    overlayRef: {
      control: false,
      description: "The card node, for the caller's hold-open guards.",
    },
    ariaLabel: {
      control: "text",
      description: "The header's accessible label.",
    },
    title: {
      control: false,
      description: "The surface's icon and label, rendered in the header.",
    },
    children: {
      control: false,
      description: "The surface's previewable content.",
    },
    rememberedSize: {
      control: false,
      description:
        "The size the user gave this surface, by the caller's state.",
    },
    onHeaderSlotMount: {
      control: false,
      description:
        "The preview's own toolbar slot mount, for the caller's registry.",
    },
    onDismiss: {
      action: "dismissed",
      description: "The close control was clicked.",
    },
    onPointerEnter: {
      action: "pointer-enter",
      description: "The pointer entered the card: keep the preview up.",
    },
    onPointerLeave: {
      action: "pointer-leave",
      description: "The pointer left the card: dismiss it.",
    },
    onAnimationEnd: {
      action: "animation-end",
      description: "The slide finished: the caller's state machine proceeds.",
    },
  },
  args: {
    zone: "right",
    surfaceId: "terminal",
    phase: "in",
    animationMs: 200,
    overlayRef: { current: null },
    ariaLabel: "Terminal preview",
    title: null,
    children: null,
    rememberedSize: { width: 320, height: null },
    onDismiss: noop,
    onPointerEnter: noop,
    onPointerLeave: noop,
    onAnimationEnd: noop,
  },
} satisfies Meta<typeof DockRailPeek>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Card: Story = {
  render: () => {
    const overlayRef = useRef<HTMLElement | null>(null);
    return (
      <div className="relative h-[420px] bg-[hsl(var(--background))] p-3">
        <WorkArea note="Work area (never resizes for a preview)" />
        <DockRailPeek
          zone="right"
          surfaceId="terminal"
          phase="in"
          animationMs={200}
          overlayRef={overlayRef}
          ariaLabel="Terminal preview"
          title={<SurfaceTitle icon="terminal-box" label="Terminal" />}
          rememberedSize={{ width: 320, height: null }}
          onDismiss={noop}
          onPointerEnter={noop}
          onPointerLeave={noop}
          onAnimationEnd={noop}
        >
          <StubPanel lines={8} />
        </DockRailPeek>
      </div>
    );
  },
  ...storyNote(
    `<DockRailPeek
  zone="right"
  surfaceId={peek.surfaceId}
  phase={peek.phase}
  animationMs={peek.animationMs}
  overlayRef={peek.overlayRef}
  ariaLabel={\`\${peek.label} preview\`}
  title={...}
  rememberedSize={peek.rememberedSize}
  onDismiss={peek.dismiss}
  {...peek.panelHandlers}
/>`,
    "The rail's hover preview: the previewed surface's panel floated at the zone's edge, sized the way the user resized it. The caller's state machine owns the `phase`; the card owns the slide.",
  ),
};
