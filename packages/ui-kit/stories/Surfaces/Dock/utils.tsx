// The Dock story workbench, shared by the split story files: the row
// scaffolding, the stub surface pieces, the rail fixtures, and the
// doc-source helpers.

import type { ComponentProps, ReactNode } from "react";
import { useState } from "react";

import { Icon } from "../../../src/icon/Icon";
import {
  DockContextRail,
  type DockRailItemDescriptor,
} from "../../../src/surfaces/dock/dock-context-rail";
import { DockZoneFrame } from "../../../src/surfaces/dock/dock-zone-frame";

/** Show this exact consumer code in the story's "Show code" panel. */
export const storySource = (code: string) => ({
  parameters: { docs: { source: { code, language: "tsx" } } },
});

/** The story's note plus its consumer code, in one. */
export const storyNote = (code: string, note: string) => ({
  parameters: {
    docs: {
      description: { story: note },
      source: { code, language: "tsx" },
    },
  },
});

export const noop = () => {};

/* ── Workbench pieces ─────────────────────────────────────────────────────── */

export function SurfaceTitle({
  icon,
  label,
}: {
  icon: ComponentProps<typeof Icon>["name"];
  label: string;
}) {
  return (
    <>
      <Icon name={icon} />
      <span className="ttyd-zone__title-label">{label}</span>
    </>
  );
}

export function StubPanel({ lines }: { lines: number }) {
  return (
    <div className="flex h-full flex-col gap-2 overflow-hidden p-3">
      {Array.from({ length: lines }, (_, i) => (
        <div
          key={i}
          className="rounded-md bg-muted"
          style={{ height: 14, width: `${88 - ((i * 13) % 40)}%` }}
        />
      ))}
    </div>
  );
}

export function WorkArea({ note }: { note: ReactNode }) {
  return (
    <div
      data-work-area=""
      className="typography-micro flex min-w-0 flex-1 items-center justify-center self-stretch rounded-[10px] bg-muted/60 text-muted-foreground"
    >
      {note}
    </div>
  );
}

/**
 * A one-row workspace: the work area plus zones, mirroring the app's
 * `[data-workspace-row]` contract the frame measures against.
 */
export function DockRow({
  height = 420,
  width = "100%",
  vertical = false,
  rail,
  children,
}: {
  height?: number;
  width?: number | string;
  vertical?: boolean;
  /** The rail strip: it hangs in the row's reserved end gutter, not in flow. */
  rail?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div
      data-workspace-row=""
      className={`relative flex bg-background${vertical ? " flex-col" : ""}`}
      style={{
        height,
        // The strip hangs at `left: 100%` of the row, so the row must give
        // up the strip's width itself — a flex child does that for free,
        // but this block-level workbench row has to subtract it.
        width: rail
          ? `calc(${typeof width === "number" ? `${width}px` : width} - var(--ttyd-context-rail-width, 44px))`
          : width,
        minWidth: 560,
        marginRight: rail ? "var(--ttyd-context-rail-width, 44px)" : 0,
      }}
    >
      {children}
      {rail}
    </div>
  );
}

/** The frame, fully controlled by the story: resize commits loop back in. */
export function ControlledZoneFrame(
  props: Omit<
    ComponentProps<typeof DockZoneFrame>,
    "manualSize" | "onResizeCommit" | "onClose"
  > & { initialSize?: number; closedLabel?: string },
) {
  const { initialSize = 360, closedLabel, zone, ...rest } = props;
  const [size, setSize] = useState<number | null>(initialSize);
  const [open, setOpen] = useState(props.open);
  const frame = (
    <DockZoneFrame
      {...rest}
      zone={zone}
      open={open}
      manualSize={size}
      onResizeCommit={setSize}
      onClose={() => setOpen(false)}
    />
  );
  const workArea = (
    <WorkArea
      note={open ? "Work area" : `${closedLabel ?? "The zone"} is closed.`}
    />
  );
  // The zone docks on the side it names: the work area comes first on the
  // right (and under the row's last child at the bottom), exactly as the
  // app's shell orders the row.
  return (
    <>
      {workArea}
      {frame}
    </>
  );
}

/* ── Rail pieces (shared by the rail stories and the dock composition) ─────── */

export const TERMINAL_ITEM: DockRailItemDescriptor = {
  id: "terminal",
  label: "Terminal",
  description: "Workspace terminal",
  icon: <Icon name="terminal-box" />,
  currentZone: "bottom",
  moveDestinations: ["right", "bottom"],
  badge: {
    count: 3,
    ariaLabel: "Terminal, 3 unread",
    description: "3 running",
  },
};

export const RAIL_ITEMS: DockRailItemDescriptor[] = [
  {
    id: "changes",
    label: "Changes",
    description: "Review uncommitted changes",
    icon: <Icon name="git-branch" />,
    currentZone: "right",
    moveDestinations: ["right", "bottom"],
  },
  TERMINAL_ITEM,
  {
    id: "sessions",
    label: "Sessions",
    description: "Session conversation",
    icon: <Icon name="node-tree" />,
    currentZone: null,
    moveDestinations: ["right", "bottom"],
  },
  {
    id: "chat",
    label: "Chat",
    description: "Session conversation",
    icon: <Icon name="chat-3" />,
    currentZone: null,
    moveDestinations: ["right", "bottom"],
  },
];

function SettingsRailButton() {
  return (
    <button
      type="button"
      className="ttyd-context-rail__configure"
      aria-label="Configure rail surfaces"
    >
      <Icon name="settings" />
    </button>
  );
}

/**
 * The rail strip on its own, as a caller owns its lit set: clicking a
 * surface toggles it, exactly the store binding the app's adapter does.
 */
export function RailStrip({
  initialLit = ["changes"],
  peekedId = null,
  showOrderNumbers = false,
  narrow = false,
}: {
  initialLit?: string[];
  peekedId?: string | null;
  showOrderNumbers?: boolean;
  /** The shell's narrow viewport: the strip lies along the bottom edge. */
  narrow?: boolean;
}) {
  const [lit, setLit] = useState<Set<string>>(() => new Set(initialLit));
  const toggle = (id: string) =>
    setLit((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  return (
    <DockContextRail
      narrow={narrow}
      items={RAIL_ITEMS}
      litIds={lit}
      onToggle={toggle}
      onReorderItem={noop}
      onMoveToZone={noop}
      peekedId={peekedId}
      showOrderNumbers={showOrderNumbers}
      footer={<SettingsRailButton />}
    />
  );
}
