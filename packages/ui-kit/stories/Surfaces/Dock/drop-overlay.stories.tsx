import type { Meta, StoryObj } from "@storybook/react";

import { DockZoneDropOverlay } from "../../../src/surfaces/dock/dock-zone-drop-overlay";
import { docs } from "../../lib/story-docs";
import { storyNote } from "./utils";

const meta = {
  title: "Surfaces/Dock/DropOverlay",
  component: DockZoneDropOverlay,
  tags: ["autodocs"],
  parameters: docs(
    "The drop targets while a surface or tab is dragged: a scrim over the workspace, one dashed target per drop host (the hovered one accented), a raised card in the middle that floats the dragged surface, and a chip with the dragged item's name under the pointer. Pointer-transparent — the drag source keeps the gesture — and the chip follows the pointer by writing its own transform, so a drag re-renders React only when the hovered target changes.",
    `import { DockZoneDropOverlay } from "@ttyx/ui-kit";

<DockZoneDropOverlay
  drag={{ label: zoneDragLabel, targets: zoneDragTargets }}
  hovered={zoneDragHoveredHost}
/>;`,
  ),
  argTypes: {
    drag: {
      control: false,
      description:
        "The live drag: the label under the pointer and one target rect per drop host.",
    },
    hovered: {
      control: "select",
      options: ["left", "bottom", "right", "center", "float"],
      description: "The target the pointer is over.",
    },
    container: {
      control: false,
      description: "Portal target; without it the overlay renders in place.",
    },
  },
  args: {
    drag: {
      label: "Terminal",
      targets: {
        left: { left: 12, top: 24, width: 220, height: 380 },
        right: { left: 540, top: 24, width: 220, height: 380 },
        bottom: { left: 240, top: 300, width: 290, height: 100 },
        center: { left: 240, top: 24, width: 290, height: 268 },
        float: { left: 272, top: 112, width: 226, height: 88 },
      },
    },
    hovered: "center",
  },
} satisfies Meta<typeof DockZoneDropOverlay>;

export default meta;
type Story = StoryObj<typeof meta>;

export const DropTargets: Story = {
  render: ({ drag, hovered }) => (
    <div className="relative h-[420px] overflow-hidden bg-[hsl(var(--background))] p-4 w-[760px]">
      <div className="flex h-full gap-2">
        <div className="w-40 rounded-[10px] bg-[hsl(var(--muted)/0.6)]" />
        <div className="flex-1 rounded-[10px] bg-[hsl(var(--muted)/0.6)]" />
        <div className="w-40 rounded-[10px] bg-[hsl(var(--muted)/0.6)]" />
      </div>
      <DockZoneDropOverlay drag={drag} hovered={hovered} />
    </div>
  ),
  ...storyNote(
    `<DockZoneDropOverlay
  drag={{ label: zoneDragLabel, targets: zoneDragTargets }}
  hovered={zoneDragHoveredHost}
/>`,
    "While a surface is dragged: a scrim, one dashed target per drop host, the hovered one accented, and the surface's name as a chip under the pointer.",
  ),
};
