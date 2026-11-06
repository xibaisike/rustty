import type { Meta, StoryObj } from "@storybook/react";

import {
  DockContextRail,
  DockContextRailItem,
} from "../../../src/surfaces/dock/dock-context-rail";
import { docs } from "../../lib/story-docs";
import {
  DockRow,
  noop,
  RAIL_ITEMS,
  RailStrip,
  storyNote,
  TERMINAL_ITEM,
  WorkArea,
} from "./utils";

const meta = {
  title: "Surfaces/Dock/ContextRail",
  component: DockContextRail,
  tags: ["autodocs"],
  parameters: docs(
    "The shell's right column: a fixed 44px icon strip of the caller's surfaces — lit icons for open zones, a badge per surface, drag to reorder, right-click for the zone-move menu, and arrow-key navigation. The narrow form (`narrow`) turns the strip horizontal along the shell's bottom edge. Controlled: the caller owns the lit set and every gesture outcome; the rail owns its own chrome (tooltips, drag sensors, keyboard). The one-icon building block is `DockContextRailItem`.",
    `import { DockContextRail } from "@ttyx/ui-kit";

<DockContextRail
  items={surfaces}
  litIds={openSurfaces}
  onToggle={toggleSurfaceZone}
  onReorderItem={reorderRailSurfaces}
  onMoveToZone={moveSurfaceToZone}
/>;`,
    {
      subcomponents: {
        DockContextRailItem: DockContextRailItem as never,
      },
    },
  ),
  argTypes: {
    items: {
      control: false,
      description: "The visible surfaces in the user's saved order.",
    },
    litIds: {
      control: false,
      description:
        "The surfaces lit in the caller's zone state (one or several open zones).",
    },
    onToggle: {
      action: "toggle",
      description:
        "An icon was clicked. The caller decides what a toggle means (close the open zone on its surface, otherwise activate and open it).",
    },
    onReorderItem: {
      action: "reordered",
      description: "A rail drag settled on another icon: reorder.",
    },
    onZoneDragStart: {
      action: "zone-drag-start",
      description:
        "An icon drag starts: the caller may begin its zone move gesture (called with the surface and the rail's left edge).",
    },
    onZoneDragEnd: {
      action: "zone-drag-end",
      description:
        "The drag ended: true when the caller's gesture consumed the drop (a zone move), so the rail does not also reorder.",
    },
    onZoneDragCancel: {
      action: "zone-drag-cancel",
      description: "The drag was cancelled: the caller drops its gesture.",
    },
    onMoveToZone: {
      action: "moved-to-zone",
      description: "Menu form of the drag-out gesture, per surface.",
    },
    footer: {
      control: false,
      description: "The rail's footer (the caller's configure affordance).",
    },
    showOrderNumbers: {
      control: "boolean",
      description:
        "Reveal each icon's digit position (while Ctrl/Cmd is held).",
    },
    onHoverItem: {
      action: "hovered",
      description:
        "The pointer rested on an icon: ask for that surface's hover preview.",
    },
    onLeaveItems: {
      action: "left-rail",
      description:
        "The pointer left the rail: end the pending or live preview.",
    },
    peekedId: {
      control: false,
      description:
        "The surface whose preview card is on screen; its icon shows it.",
    },
    narrow: {
      control: "boolean",
      description:
        "Narrow viewport mode: the rail runs horizontally along the shell's bottom edge — row flow, Left/Right arrows, upward tooltips, top-edge drag-out.",
    },
    children: {
      control: false,
      description:
        "The rest of the caller's right column, rendered beside the strip.",
    },
  },
  args: {
    items: RAIL_ITEMS,
    litIds: new Set<string>(),
    onToggle: noop,
    onReorderItem: noop,
    onMoveToZone: noop,
  },
} satisfies Meta<typeof DockContextRail>;

export default meta;
type Story = StoryObj<typeof meta>;

function ControlledRail({
  lit = ["changes"],
  peekedId = null,
}: {
  lit?: string[];
  peekedId?: string | null;
}) {
  return (
    <DockRow
      rail={<RailStrip initialLit={lit} peekedId={peekedId} showOrderNumbers />}
    >
      <WorkArea note="Work area" />
    </DockRow>
  );
}

/* ── The strip ────────────────────────────────────────────────────────────── */

export const Default: Story = {
  render: () => <ControlledRail />,
  ...storyNote(
    `<DockContextRail
  items={surfaces}
  litIds={openSurfaces}
  onToggle={toggleSurfaceZone}
  onReorderItem={reorderRailSurfaces}
  onMoveToZone={moveSurfaceToZone}
/>`,
    "One pressed icon (the open right zone), one badge, and each icon's digit position revealed while the order-number pass is on. Click toggles; right-click offers the zone moves; dragging reorders.",
  ),
};

export const PeekedIcon: Story = {
  render: () => <ControlledRail peekedId="terminal" />,
  ...storyNote(
    `<DockContextRail items={surfaces} litIds={openSurfaces} peekedId={peek?.surfaceId} ... />`,
    "While a surface's preview card is up, its icon hints at it tonally and the tooltip stays down — the card says what the tooltip would.",
  ),
};

export const Narrow: Story = {
  render: () => (
    <div className="relative flex h-[300px] flex-col bg-[hsl(var(--background))]">
      <div className="typography-micro flex flex-1 flex-col items-center justify-center pb-11 text-muted-foreground">
        Narrow viewport: the same strip resting along the shell's bottom edge as
        the work area's floor.
      </div>
      <RailStrip narrow initialLit={["changes"]} />
    </div>
  ),
  ...storyNote(
    `<DockContextRail narrow items={surfaces} litIds={openSurfaces} onToggle={toggleSurfaceZone} />`,
    "The narrow form: 44px tall along the shell's floor instead of wide along its right edge — items flow left to right, Left/Right arrows navigate with wrap, tooltips open upward, and a drag past the strip's top edge is the zone-move gesture.",
  ),
};

/* ── The building block ───────────────────────────────────────────────────── */

export const ItemStates: Story = {
  render: () => (
    <div className="flex items-start gap-6 bg-[hsl(var(--background))] p-4">
      <DockContextRailItem
        item={TERMINAL_ITEM}
        isActive={false}
        onSelect={noop}
      />
      <DockContextRailItem item={TERMINAL_ITEM} isActive onSelect={noop} />
      <DockContextRailItem
        item={TERMINAL_ITEM}
        isActive={false}
        onSelect={noop}
        isPeeking
      />
      <DockContextRailItem
        item={TERMINAL_ITEM}
        isActive={false}
        onSelect={noop}
        orderNumber={3}
        showOrderNumber
      />
    </div>
  ),
  ...storyNote(
    `<DockContextRailItem item={surface} isActive isPeeking orderNumber={3} showOrderNumber ... />`,
    "The building block: idle with a badge, pressed (tonal fill), peeking (between), and with its digit position revealed.",
  ),
};
