import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import {
  DockTabs,
  type DockTab,
} from "../../../src/index";
import { docs } from "../../lib/story-docs";
import { storyNote, storySource } from "./utils";

type Story = StoryObj;

/**
 * A host's tab strip — the mixed row of files, diffs, and terminals homed in
 * a zone or the center. The kit owns the sortable chrome, the close/activate
 * controls, the host-move context menu, and the drag-out seam; the tab list,
 * labels, and icons arrive as controlled descriptors and every intent leaves
 * through a callback.
 */
export default {
  title: "Surfaces/Dock/DockTabs",
  parameters: {
    layout: "centered",
    ...docs(
      "Host tab strip · derived from " +
        "`packages/app/src/dock/components/surface/HostTabsRow.tsx` and " +
        "`surface.scss` @ 15aff70 (design D1 of " +
        "extract-dock-layout-into-ui-kit). The kit owns the strip DOM, dnd-kit " +
        "sorting, the context menu, and the drag-out boundary; the app adapter " +
        "resolves labels/icons and binds the surface-zones store behind the " +
        "callbacks.",
    ),
  },
} satisfies Meta;

const initial: DockTab[] = [
  { key: "editor::src/app.ts", label: "app.ts" },
  { key: "editor::src/index.ts", label: "index.ts" },
  { key: "terminal::s1", label: "s1" },
];

/** A zone strip with live activate/close/move wiring driven by local state. */
export const ZoneStrip: Story = {
  render: () => {
    const [tabs, setTabs] = useState(initial);
    const [active, setActive] = useState(initial[0].key);
    return (
      <div className="w-[420px] rounded-lg border border-border p-2">
        <DockTabs
          host="right"
          tabs={tabs}
          activeKey={active}
          onActivate={setActive}
          onClose={(key) => setTabs((list) => list.filter((t) => t.key !== key))}
          onReorder={(a, b) => {
            setTabs((list) => {
              const next = [...list];
              const from = next.findIndex((t) => t.key === a);
              const to = next.findIndex((t) => t.key === b);
              if (from === -1 || to === -1) return list;
              const [moved] = next.splice(from, 1);
              next.splice(to, 0, moved);
              return next;
            });
          }}
          onMoveToHost={() => {}}
        />
        <p className="mt-2 text-xs opacity-60">
          click to activate, × to close, drag to reorder, right-click to move
        </p>
      </div>
    );
  },
  parameters: {
    ...storyNote(
      "<DockTabs host=\"right\" tabs={tabs} activeKey={active} … />",
      "The strip lists a zone's mixed tabs; the active tab is tonally lit and the close control never starts a drag.",
    ),
    ...storySource(
      "<DockTabs\n  host=\"right\"\n  tabs={tabs}\n  activeKey={active}\n  onActivate={setActive}\n  onClose={close}\n  onReorder={reorder}\n  onMoveToHost={move}\n/>",
    ),
  },
};

/** The center keeps the terminal bar chrome even while empty. */
export const CenterStrip: Story = {
  render: () => {
    const [active, setActive] = useState(initial[0].key);
    return (
      <div className="w-[520px] rounded-lg border border-border">
        <DockTabs
          host="center"
          tabs={initial}
          activeKey={active}
          onActivate={setActive}
          onClose={() => {}}
          onReorder={() => {}}
          onMoveToHost={() => {}}
        />
        <div className="flex h-40 items-center justify-center text-xs opacity-60">
          work area
        </div>
      </div>
    );
  },
  parameters: {
    ...storyNote(
      "<DockTabs host=\"center\" … />",
      "The center strip keeps the terminal bar anchor (`data-terminal-strip`) and never hides, even with no tabs.",
    ),
  },
};