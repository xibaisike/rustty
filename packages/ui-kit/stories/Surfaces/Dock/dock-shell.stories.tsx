import type { Meta, StoryObj } from "@storybook/react";
import { useCallback, useEffect, useRef, useState } from "react";
import { expect, fireEvent, userEvent, within } from "storybook/test";

import { DockContextRail } from "../../../src/surfaces/dock/dock-context-rail";
import { DockFloatingBar } from "../../../src/surfaces/dock/dock-floating-bar";
import { DockShell } from "../../../src/surfaces/dock/dock-shell";
import {
  DOCK_SIDEBAR_DEFAULT_WIDTH,
  DockSidebar,
} from "../../../src/surfaces/dock/dock-sidebar";
import { DockSidebarToggle } from "../../../src/surfaces/dock/dock-sidebar-toggle";
import { DockTabs } from "../../../src/surfaces/dock/dock-tabs";
import { DockZoneDropOverlay } from "../../../src/surfaces/dock/dock-zone-drop-overlay";
import {
  type DockFloatingRect,
  DockZoneFrame,
} from "../../../src/surfaces/dock/dock-zone-frame";
import {
  DOCK_ZONES,
  type DockDropTargetRect,
  type DockZone,
} from "../../../src/surfaces/dock/types";
import { docs } from "../../lib/story-docs";
import { RAIL_ITEMS, StubPanel, storyNote } from "./utils";

const meta = {
  title: "Surfaces/Dock/DockShell",
  component: DockShell,
  tags: ["autodocs"],
  parameters: docs(
    "The dock layout itself: session sidebar, left zone, workspace column (the center host's tabs above the center, the bottom zone beneath it), and the right column, where the shell composes the context rail by default — its props pass through the shell, and the shell's children (the right zone and its peek card) dock beside the strip so the panel and the icon strip join as one surface. A caller-built right column overrides the default. On a narrow viewport the zones collapse into a hamburger drawer hosting one surface at a time — the panes keep their live mounts elsewhere while their hosts are gone — and the same rail rests along the shell's bottom edge, horizontal. Every remaining region is a controlled slot: the caller renders elements and the shell composes the row, reserves the rail's gutter, and gates which chrome exists in each mode. The rail surfaces are live — clicking an icon toggles that surface's panel: Terminal is the bottom zone, Changes and Chat alternate in the right zone's frame.",
    `import { DockShell } from "@ttyx/ui-kit";

<DockShell
  narrow={isNarrow}
  clusterReserve={clusterReserve}
  sidebar={<SessionSidebar open={sidebarOpen}>...</SessionSidebar>}
  clusterChrome={<ControlCluster />}
  centerHeader={<HostTabsRow host="center" />}
  centerHostRef={registerCenterHost}
  centerWelcome={centerHasTab ? null : <WelcomePage />}
  leftZone={<DockZoneFrame zone="left" open={sessionsOpen}>...</DockZoneFrame>}
  bottomZone={<DockZoneFrame zone="bottom" open={terminalOpen}>...</DockZoneFrame>}
  bottomPeek={<DockRailPeek zone="bottom" peek={railPeek} />}
  leftPeek={<DockRailPeek zone="left" peek={railPeek} />}
  // The context rail lives in the right column by default: its props pass
  // through the shell, and the shell's children dock beside the strip.
  items={surfaces}
  litIds={openSurfaces}
  onToggle={toggle}
  overlay={overlayOpen ? { open: true, side: "right", content: <Panel />, onBackdropClick: closeOverlay } : null}
  onToggleDrawer={toggleDrawer}
  rowSiblings={<><DockZoneDropOverlay ports={ports} /><DockZoneFitArbiter ... /></>}
  afterRow={<><SurfacePanes /><CommandPalette /></>}
  floatingZones={floating.map((rect) => (
    <DockZoneFrame key={...} variant="floating" zone="right" floatingRect={rect} ... />
  ))}
  floatingBar={<DockFloatingBar items={minimizedZones} onRestore={restore} />}
>
  <DockZoneFrame zone="right" open={changesOpen}>...</DockZoneFrame>
  <DockRailPeek zone="right" peek={railPeek} />
</DockShell>`,
  ),
} satisfies Meta<typeof DockShell>;

export default meta;
type Story = StoryObj<typeof meta>;

/* ── Workbench pieces ─────────────────────────────────────────────────────── */

/** The center tabs stub: the host's mixed tab strip slot. */
function TabsStub() {
  return (
    <div className="flex h-9 items-center gap-3 border-b border-[hsl(var(--border))] px-3 text-sm text-[hsl(var(--muted-foreground))]">
      <span className="text-[hsl(var(--foreground))]">Terminal 1</span>
      <span>README.md</span>
    </div>
  );
}

/** A zone frame stub. Open state defaults to the stub's own toggle; hand an
 * `open`/`onToggleOpen` pair in to bind the pane to the story's zone state —
 * the rail's lit set — the way the app's panels follow its surfaces. */
function ZoneStub({
  zone,
  label,
  size,
  open,
  onToggleOpen,
}: {
  zone: "left" | "right" | "bottom";
  label: string;
  size?: number;
  /** The caller-owned open state; the stub toggles its own when omitted. */
  open?: boolean;
  /** Fired by the pane's close control while `open` is caller-owned. */
  onToggleOpen?: () => void;
}) {
  const [ownOpen, setOwnOpen] = useState(true);
  const [expanded, setExpanded] = useState(false);
  const isOpen = open ?? ownOpen;
  return (
    <DockZoneFrame
      zone={zone}
      open={isOpen}
      expanded={expanded}
      manualSize={size ?? null}
      otherSideReserved={0}
      ariaLabel={`${label} zone`}
      tabs={
        <DockTabs
          host={zone}
          tabs={[{ key: zone, label }]}
          activeKey={zone}
          onActivate={() => {}}
          onClose={() => {}}
          onReorder={() => {}}
          onMoveToHost={() => {}}
        />
      }
      onClose={() => (onToggleOpen ? onToggleOpen() : setOwnOpen(false))}
      onToggleExpanded={() => setExpanded((prev) => !prev)}
      onResizeCommit={() => {}}
    >
      <StubPanel lines={4} />
    </DockZoneFrame>
  );
}

/* ── Panel-to-zone drag: the caller's controlled gesture ─────────────────── */

type StoryZoneDrag = {
  label: string;
  targets: Record<DockZone, DockDropTargetRect>;
};

type StoryZoneGesture = {
  finish: () => boolean;
  cancel: () => void;
};

const hitTest = (
  targets: Record<DockZone, DockDropTargetRect>,
  point: { x: number; y: number },
): DockZone | null => {
  for (const zone of DOCK_ZONES) {
    const rect = targets[zone];
    if (
      point.x >= rect.left &&
      point.x < rect.left + rect.width &&
      point.y >= rect.top &&
      point.y < rect.top + rect.height
    ) {
      return zone;
    }
  }
  return null;
};

/** The measurement and DOM side the real app's ZoneDragController supplies.
 * Kept in the story rather than the kit shell: placement remains caller state. */
function startStoryZoneGesture({
  shell,
  item,
  railEdge,
  onOverlay,
  onDrop,
}: {
  shell: HTMLElement;
  item: { id: string; label: string };
  railEdge: number;
  onOverlay: (drag: StoryZoneDrag | null, hovered: DockZone | null) => void;
  onDrop: (id: string, zone: DockZone) => void;
}): StoryZoneGesture {
  const row = shell.querySelector<HTMLElement>("[data-workspace-row]");
  if (!row) return { finish: () => false, cancel: () => {} };

  // Overlay rects are shell-relative; pointer coordinates are client-relative.
  const shellRect = shell.getBoundingClientRect();
  const rowRect = row.getBoundingClientRect();
  const left = rowRect.left - shellRect.left;
  const top = rowRect.top - shellRect.top;
  const sideWidth = rowRect.width / 4;
  const middleWidth = rowRect.width - sideWidth * 2;
  const halfHeight = rowRect.height / 2;
  const targets: StoryZoneDrag["targets"] = {
    left: { left, top, width: sideWidth, height: rowRect.height },
    right: {
      left: left + rowRect.width - sideWidth,
      top,
      width: sideWidth,
      height: rowRect.height,
    },
    bottom: {
      left: left + sideWidth,
      top: top + halfHeight,
      width: middleWidth,
      height: rowRect.height - halfHeight,
    },
  };
  const drag = { label: item.label, targets };
  let active = false;
  let hovered: DockZone | null = null;

  const clear = () => {
    active = false;
    hovered = null;
    onOverlay(null, null);
  };
  const onMove = (event: PointerEvent) => {
    if (event.clientX >= railEdge - 16) {
      // Returning to the rail restores its ordinary reorder meaning.
      if (active) clear();
      return;
    }
    const next = hitTest(targets, {
      x: event.clientX - shellRect.left,
      y: event.clientY - shellRect.top,
    });
    if (active && next === hovered) return;
    active = true;
    hovered = next;
    onOverlay(drag, hovered);
  };
  window.addEventListener("pointermove", onMove);
  const stop = () => window.removeEventListener("pointermove", onMove);

  return {
    finish: () => {
      stop();
      if (!active) return false;
      if (hovered) onDrop(item.id, hovered);
      clear();
      // Even a miss outside the rail is not an in-rail reorder.
      return true;
    },
    cancel: () => {
      stop();
      clear();
    },
  };
}

function PanelToZoneDragExample() {
  const rootRef = useRef<HTMLDivElement>(null);
  const gestureRef = useRef<StoryZoneGesture | null>(null);
  // One visible panel per zone keeps the composition readable. A move opens
  // the dragged surface at its destination and closes it at its old one.
  const [placement, setPlacement] = useState<Partial<Record<DockZone, string>>>(
    { right: "changes" },
  );
  const [drag, setDrag] = useState<StoryZoneDrag | null>(null);
  const [hovered, setHovered] = useState<DockZone | null>(null);

  const move = useCallback((id: string, zone: DockZone) => {
    setPlacement((previous) => {
      const next = { ...previous };
      for (const host of DOCK_ZONES) {
        if (next[host] === id) delete next[host];
      }
      next[zone] = id;
      return next;
    });
  }, []);
  const toggle = useCallback((id: string) => {
    setPlacement((previous) => {
      const next = { ...previous };
      let wasOpen = false;
      for (const host of DOCK_ZONES) {
        if (next[host] === id) {
          delete next[host];
          wasOpen = true;
        }
      }
      if (!wasOpen) {
        next[
          id === "terminal" ? "bottom" : id === "sessions" ? "left" : "right"
        ] = id;
      }
      return next;
    });
  }, []);
  const beginDrag = useCallback(
    (item: { id: string; label: string }, railEdge: number) => {
      gestureRef.current?.cancel();
      const shell = rootRef.current?.querySelector<HTMLElement>(".ttyd-shell");
      if (!shell) return;
      gestureRef.current = startStoryZoneGesture({
        shell,
        item,
        railEdge,
        onOverlay: (nextDrag, nextHovered) => {
          setDrag(nextDrag);
          setHovered(nextHovered);
        },
        onDrop: move,
      });
    },
    [move],
  );
  const finishDrag = useCallback(() => {
    const gesture = gestureRef.current;
    gestureRef.current = null;
    return gesture?.finish() ?? false;
  }, []);
  const cancelDrag = useCallback(() => {
    gestureRef.current?.cancel();
    gestureRef.current = null;
  }, []);
  useEffect(() => () => gestureRef.current?.cancel(), []);

  const items = RAIL_ITEMS.map((item) => ({
    ...item,
    currentZone: DOCK_ZONES.find((zone) => placement[zone] === item.id) ?? null,
  }));
  const litIds = new Set(Object.values(placement));
  const zoneFrame = (zone: DockZone) => {
    const id = placement[zone];
    const label =
      RAIL_ITEMS.find((item) => item.id === id)?.label ??
      zone.charAt(0).toUpperCase() + zone.slice(1);
    return (
      <ZoneStub
        zone={zone}
        label={label}
        size={zone === "bottom" ? 140 : zone === "left" ? 220 : 280}
        open={id != null}
        onToggleOpen={() => id && toggle(id)}
      />
    );
  };

  return (
    <div ref={rootRef} className="h-[560px] w-[900px]">
      <DockShell
        centerHeader={
          <DockTabs
            host="center"
            tabs={[
              { key: "aa", label: "Terminal 1" },
              { key: "bb", label: "README.md" },
            ]}
            activeKey="aa"
            onActivate={() => {}}
            onClose={() => {}}
            onReorder={() => {}}
            onMoveToHost={() => {}}
          />
        }
        centerWelcome={
          <div className="flex h-full items-center justify-center text-sm text-[hsl(var(--muted-foreground))]">
            Drag Changes left, or drag any rail panel to another zone.
          </div>
        }
        leftZone={zoneFrame("left")}
        bottomZone={zoneFrame("bottom")}
        items={items}
        litIds={litIds}
        onToggle={toggle}
        onReorderItem={() => {}}
        onMoveToZone={move}
        onZoneDragStart={beginDrag}
        onZoneDragEnd={finishDrag}
        onZoneDragCancel={cancelDrag}
        rowSiblings={<DockZoneDropOverlay drag={drag} hovered={hovered} />}
      >
        {zoneFrame("right")}
      </DockShell>
    </div>
  );
}

/* ── The full dock as one composition ─────────────────────────────────────── */

export const ShellWide: Story = {
  render: () => {
    // The lit set is this story's zone state: each lit surface's panel is
    // open — Terminal in the bottom zone, Changes and Chat alternating in
    // the right zone's single frame (the just-touched surface shows, like
    // the app's active tab). Clicking a rail icon toggles its surface, and
    // the pane's close control toggles the same lit set back.
    const [lit, setLit] = useState<Set<string>>(new Set(["changes"]));
    const [activeRight, setActiveRight] = useState<"changes" | "chat">(
      "changes",
    );
    const [sidebarWidth, setSidebarWidth] = useState(
      DOCK_SIDEBAR_DEFAULT_WIDTH,
    );
    const [sidebarOpen, setSidebarOpen] = useState(true);

    const toggle = (id: string) => {
      const next = new Set(lit);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      setLit(next);
      if (id !== "changes" && id !== "chat") return;
      setActiveRight((prev) => {
        // The just-opened surface takes the right zone.
        if (next.has(id)) return id;
        // Closing a surface that is not showing: keep the shown one.
        if (next.has(prev)) return prev;
        // The shown surface closed: yield to whichever right surface stays lit.
        return next.has("chat") ? "chat" : "changes";
      });
    };
    return (
      <div className="h-[560px] w-[900px]">
        <DockShell
          clusterReserve="zone"
          clusterChrome={
            <DockSidebarToggle
              sidebarOpen={sidebarOpen}
              onToggleSidebar={() => setSidebarOpen((open) => !open)}
            />
          }
          sidebar={
            <DockSidebar
              open={sidebarOpen}
              width={sidebarWidth}
              onWidthChange={setSidebarWidth}
            >
              <StubPanel lines={5} />
            </DockSidebar>
          }
          centerHeader={
            <DockTabs
              host="center"
              tabs={[
                { key: "aa", label: "Terminal 1" },
                { key: "bb", label: "README.md" },
              ]}
              activeKey="aa"
              onActivate={() => {}}
              onClose={() => {}}
              onReorder={() => {}}
              onMoveToHost={() => {}}
            />
          }
          centerWelcome={
            <div className="flex h-full items-center justify-center text-sm text-[hsl(var(--muted-foreground))]">
              No open tab — panes portal into this host.
            </div>
          }
          leftZone={
            <ZoneStub
              zone="left"
              label="Sessions"
              size={220}
              open={lit.has("sessions")}
              onToggleOpen={() => toggle("sessions")}
            />
          }
          bottomZone={
            <ZoneStub
              zone="bottom"
              label="Terminal"
              size={140}
              open={lit.has("terminal")}
              onToggleOpen={() => toggle("terminal")}
            />
          }
          items={RAIL_ITEMS}
          litIds={lit}
          onToggle={toggle}
        >
          {/* The right zone docks beside the default rail strip: the panel
              of the just-touched right surface, open while it is lit. */}
          <ZoneStub
            zone="right"
            label={activeRight === "chat" ? "Chat" : "Changes"}
            size={300}
            open={lit.has(activeRight)}
            onToggleOpen={() => toggle(activeRight)}
          />
        </DockShell>
      </div>
    );
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const rail = canvas.getByRole("toolbar");
    const changes = within(rail).getByRole("button", { name: "Changes" });
    const terminal = within(rail).getByRole("button", {
      name: "Terminal, 3 unread",
    });
    const chat = within(rail).getByRole("button", { name: "Chat" });

    // The lit set is the zone state: Changes starts lit with its pane open.
    await expect(changes).toHaveAttribute("aria-pressed", "true");
    const changesPane = canvas.getByRole("complementary", {
      name: "Changes zone",
    });
    await expect(changesPane).toHaveAttribute(
      "data-context-panel-open",
      "true",
    );

    // Expand floats the pane over the work area; the same control docks it.
    const zone = within(changesPane);
    await userEvent.click(zone.getByRole("button", { name: "Expand panel" }));
    await expect(changesPane).toHaveClass("ttyd-zone--expanded");
    await expect(
      zone.getByRole("button", { name: "Collapse panel" }),
    ).toHaveAttribute("aria-pressed", "true");

    await userEvent.click(zone.getByRole("button", { name: "Collapse panel" }));
    await expect(changesPane).not.toHaveClass("ttyd-zone--expanded");
    await expect(
      zone.getByRole("button", { name: "Expand panel" }),
    ).toHaveAttribute("aria-pressed", "false");

    // Clicking the lit icon unlights it and folds its panel away.
    await userEvent.click(changes);
    await expect(changes).toHaveAttribute("aria-pressed", "false");
    await expect(changesPane).toHaveAttribute(
      "data-context-panel-open",
      "false",
    );

    // Clicking another surface lights it and opens its panel in the same
    // right zone.
    await userEvent.click(chat);
    await expect(chat).toHaveAttribute("aria-pressed", "true");
    const chatPane = canvas.getByRole("complementary", { name: "Chat zone" });
    await expect(chatPane).toHaveAttribute("data-context-panel-open", "true");

    // Terminal's panel is the bottom zone: lit opens it under the work area,
    // a second click folds it back, and the still-lit chat pane stays open.
    await userEvent.click(terminal);
    await expect(terminal).toHaveAttribute("aria-pressed", "true");
    const terminalPane = canvas.getByRole("complementary", {
      name: "Terminal zone",
    });
    await expect(terminalPane).toHaveAttribute(
      "data-context-panel-open",
      "true",
    );

    await userEvent.click(terminal);
    await expect(terminal).toHaveAttribute("aria-pressed", "false");
    await expect(terminalPane).toHaveAttribute(
      "data-context-panel-open",
      "false",
    );
    await expect(chatPane).toHaveAttribute("data-context-panel-open", "true");
  },
  ...storyNote(
    `<DockShell
  sidebar={<SessionSidebar ... />}
  centerHeader={<HostTabsRow host="center" />}
  leftZone={<DockZoneFrame zone="left" ... />}
  bottomZone={
    <DockZoneFrame zone="bottom" open={lit.has("terminal")} onClose={() => toggle("terminal")} ... />
  }
  items={surfaces}
  litIds={lit}
  onToggle={toggle}
>
  <DockZoneFrame
    zone="right"
    open={lit.has(activeRight)}
    title={activeRight === "chat" ? "Chat" : "Changes"}
    onClose={() => toggle(activeRight)}
  />
</DockShell>`,
    "The whole dock: sidebar on the left edge, Sessions zone beside it, the work area's tabs and center host, the Terminal zone beneath, and — composed by the shell's default right column — the context rail whose icons toggle their panels: clicking a rail surface opens or closes its pane (Terminal is the bottom zone; Changes and Chat alternate in the right zone's frame, the just-touched one showing), and the pane's close control unlights the same icon. The row reserves the strip's 44px as its end margin and every zone is independently controlled.",
  ),
};

export const PanelToZoneDrag: Story = {
  render: () => <PanelToZoneDragExample />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const changes = within(canvas.getByRole("toolbar")).getByRole("button", {
      name: "Changes",
    });
    const rail = canvasElement.querySelector<HTMLElement>(".ttyd-context-rail");
    if (!rail) throw new Error("Expected the rail to be mounted");
    const start = changes.getBoundingClientRect();
    const railLeft = rail.getBoundingClientRect().left;
    const startX = start.left + start.width / 2;
    const startY = start.top + start.height / 2;

    fireEvent.mouseDown(changes, {
      button: 0,
      clientX: startX,
      clientY: startY,
    });
    fireEvent.mouseMove(document, {
      clientX: railLeft - 32,
      clientY: startY,
    });
    fireEvent.pointerMove(window, {
      clientX: railLeft - 32,
      clientY: startY,
    });

    // Icon drags offer zones only, never the center tab host.
    const leftLabel = await canvas.findByText("Left zone");
    await expect(canvas.getByText("Bottom zone")).toBeVisible();
    await expect(canvas.getByText("Right zone")).toBeVisible();
    const leftTarget = leftLabel.parentElement;
    if (!leftTarget) throw new Error("Expected the left drop target");
    const leftRect = leftTarget.getBoundingClientRect();
    const dropX = leftRect.left + leftRect.width / 2;
    const dropY = leftRect.top + leftRect.height / 2;
    fireEvent.pointerMove(window, { clientX: dropX, clientY: dropY });
    await expect(leftTarget).toHaveClass("ttyd-zone-drop__target--active");

    fireEvent.mouseUp(document, { clientX: dropX, clientY: dropY });

    const movedPane = await canvas.findByRole("complementary", {
      name: "Changes zone",
    });
    await expect(movedPane).toHaveAttribute("data-context-zone", "left");
    await expect(movedPane).toHaveAttribute("data-context-panel-open", "true");
    await expect(
      canvas.getByRole("complementary", { name: "Right zone" }),
    ).toHaveAttribute("data-context-panel-open", "false");
    await expect(canvasElement.querySelector("[data-zone-drop]")).toBeNull();
  },
  ...storyNote(
    `// The shell only forwards the controlled seams. The caller's adapter
// measures once, follows the pointer, and owns the resulting placement.
<DockShell
  items={surfaces}
  litIds={litSurfaces}
  onZoneDragStart={(item, railEdge) => {
    gesture.current = startZoneDragGesture(item, railEdge);
  }}
  onZoneDragEnd={() => gesture.current?.finish() ?? false}
  onZoneDragCancel={() => gesture.current?.cancel()}
  rowSiblings={
    <DockZoneDropOverlay drag={zoneDrag} hovered={hoveredZone} />
  }
  leftZone={<DockZoneFrame zone="left" ... />}
  bottomZone={<DockZoneFrame zone="bottom" ... />}
>
  <DockZoneFrame zone="right" ... />
</DockShell>`,
    "Drag a panel icon more than 16px past the rail's inner edge: the shell forwards the controlled drag lifecycle, the story adapter supplies the live overlay, and the drop moves Changes from the right zone to the left. Escape cancels. Returning inside the rail restores ordinary icon reordering; a consumed drag-out never also reorders. The play function performs the complete drag and asserts the new zone and idle overlay.",
  ),
};

export const ShellNarrowDrawer: Story = {
  render: () => {
    const [overlayOpen, setOverlayOpen] = useState(false);
    const [sidebarWidth, setSidebarWidth] = useState(
      DOCK_SIDEBAR_DEFAULT_WIDTH,
    );
    const [sidebarOpen, setSidebarOpen] = useState(true);
    return (
      <div className="h-[520px] w-[720px]">
        <DockShell
          narrow
          clusterChrome={
            <DockSidebarToggle
              sidebarOpen={sidebarOpen}
              onToggleSidebar={() => setSidebarOpen((open) => !open)}
            />
          }
          sidebar={
            <DockSidebar
              open={sidebarOpen}
              width={sidebarWidth}
              onWidthChange={setSidebarWidth}
            >
              <StubPanel lines={5} />
            </DockSidebar>
          }
          centerHeader={
            <DockTabs
              host="center"
              tabs={[
                { key: "aa", label: "Terminal 1" },
                { key: "bb", label: "README.md" },
              ]}
              activeKey="aa"
              onActivate={() => {}}
              onClose={() => {}}
              onReorder={() => {}}
              onMoveToHost={() => {}}
            />
          }
          centerWelcome={null}
          onToggleDrawer={() => setOverlayOpen((prev) => !prev)}
          overlay={{
            open: overlayOpen,
            side: "right",
            content: <StubPanel lines={8} />,
            onBackdropClick: () => setOverlayOpen(false),
          }}
          // The default rail follows the shell into narrow mode: the same
          // strip, horizontal along the bottom edge.
          items={RAIL_ITEMS}
          litIds={new Set(["changes"])}
          onToggle={() => {}}
        />
      </div>
    );
  },
  ...storyNote(
    `// Zones collapse: one surface rides in the drawer, the panes keep
// their detached live mounts in the caller's after-row chrome. The
// context rail stays: the shell lays it along the bottom edge in its
// horizontal narrow form, fed by the same pass-through rail props.
<DockShell
  narrow
  items={surfaces}
  litIds={openSurfaces}
  onToggle={toggle}
  onToggleDrawer={toggleDrawer}
  overlay={{ open, side: "right", content: <Panel />, onBackdropClick: close }}
/>`,
    "On a narrow viewport the hamburger opens a drawer over the center hosting one surface, and the context rail — the default rail flipping with `narrow` — runs horizontally along the shell's floor beneath the center: icons in a row, Left/Right keyboard flow, upward tooltips. The sidebar, the cluster chrome, and the zones do not render; the caller keeps passing the same cluster in both modes and the shell gates it out here, so the stub above stays invisible while the drawer layout is up.",
  ),
};

export const ShellWelcomeHost: Story = {
  render: () => {
    const [sidebarWidth, setSidebarWidth] = useState(
      DOCK_SIDEBAR_DEFAULT_WIDTH,
    );
    return (
      <div className="h-[420px] w-full min-w-[720px]">
        <DockShell
          sidebar={
            <DockSidebar
              open
              width={sidebarWidth}
              onWidthChange={setSidebarWidth}
            >
              <StubPanel lines={5} />
            </DockSidebar>
          }
          centerHeader={<TabsStub />}
          centerWelcome={
            <div className="flex h-full items-center justify-center text-sm text-[hsl(var(--muted-foreground))]">
              Welcome content overlays the empty center host.
            </div>
          }
          rightColumn={
            <DockContextRail
              items={RAIL_ITEMS}
              litIds={new Set()}
              onToggle={() => {}}
            />
          }
        />
      </div>
    );
  },
  ...storyNote(
    `<DockShell
  centerHeader={<HostTabsRow host="center" />}
  centerHostRef={registerCenterHost}
  centerWelcome={<WelcomePage />}
  // A caller-built column replaces the shell's default rail.
  rightColumn={<DockContextRail ... />}
/>`,
    "The override seam: a caller-built right column renders verbatim in place of the shell's default context rail — here the minimum shell plus a hand-made rail, with the welcome card over the empty host.",
  ),
};

export const ShellFloatingZones: Story = {
  render: () => {
    const [open, setOpen] = useState(true);
    const [expanded, setExpanded] = useState(false);
    const [minimized, setMinimized] = useState(false);
    const [rect, setRect] = useState<DockFloatingRect>({
      x: 300,
      y: 72,
      width: 420,
      height: 280,
    });
    const [name, setName] = useState("Changes");
    return (
      <div className="h-[420px] w-full min-w-[720px]">
        <DockShell
          centerHeader={<TabsStub />}
          centerWelcome={
            open ? (
              <div className="flex h-full items-center justify-center text-sm text-[hsl(var(--muted-foreground))]">
                The floating card lives inside the shell's layout.
              </div>
            ) : (
              <div className="flex h-full items-center justify-center">
                <button
                  type="button"
                  className="rounded-md border border-[hsl(var(--border))] px-3 py-1.5 text-sm"
                  onClick={() => setOpen(true)}
                >
                  Reopen the floating card
                </button>
              </div>
            )
          }
          rightColumn={
            <DockContextRail
              items={RAIL_ITEMS}
              litIds={new Set()}
              onToggle={() => {}}
            />
          }
          floatingZones={
            open ? (
              <DockZoneFrame
                zone="right"
                variant="floating"
                open
                expanded={expanded}
                minimized={minimized}
                floatingRect={rect}
                name={name}
                ariaLabel={`${name} floating zone`}
                title={<span className="ttyd-zone__title-label">{name}</span>}
                onClose={() => setOpen(false)}
                onToggleExpanded={() => setExpanded((prev) => !prev)}
                onMinimize={() => setMinimized(true)}
                onRectCommit={setRect}
                onRenameCommit={setName}
              >
                <StubPanel lines={5} />
              </DockZoneFrame>
            ) : null
          }
          floatingBar={
            <DockFloatingBar
              items={minimized ? [{ key: "changes", label: name }] : []}
              onRestore={() => setMinimized(false)}
            />
          }
        />
      </div>
    );
  },
  ...storyNote(
    `// Floating cards are shell slots: mounted in a layout-neutral layer at the
// root, they overlay every region while sharing the shell's context.
<DockShell
  floatingZones={
    <DockZoneFrame variant="floating" zone="right" floatingRect={rect}
      onRectCommit={setRect} onMinimize={minimize} onClose={close} ... />
  }
  floatingBar={<DockFloatingBar items={minimizedZones} onRestore={restore} />}
/>`,
    "Floating zone cards enter the shell through `floatingZones`, with their minimized pill bar in `floatingBar`. Both mount in a `display: contents` layer at the shell root, so they overlay the row without becoming a flex item — and still live inside the shell's theme, direction, and layout context. Drag the header to move, an edge or corner to resize; minimize sends the card to the bottom pill bar.",
  ),
};
