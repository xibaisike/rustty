import type { Meta, StoryObj } from "@storybook/react";
import { type ComponentProps, useState } from "react";
import { expect, userEvent, within } from "storybook/test";

import { Icon } from "../../src/icon/Icon";
import { DockFloatingBar } from "../../src/surfaces/dock/dock-floating-bar";
import { DockFloatingZoneFrame } from "../../src/surfaces/dock/dock-floating-zone-frame";
import {
  type DockFloatingRect,
  DockZoneFrame,
} from "../../src/surfaces/dock/dock-zone-frame";
import type { DockZone } from "../../src/surfaces/dock/types";
import { docs } from "../lib/story-docs";
import {
  ControlledZoneFrame,
  DockRow,
  noop,
  RailStrip,
  StubPanel,
  SurfaceTitle,
  storyNote,
  storySource,
  WorkArea,
} from "./Dock/utils";

const meta = {
  title: "Surfaces/Dock",
  component: DockZoneFrame,
  tags: ["autodocs"],
  parameters: docs(
    "The dock layout's zone frame: `DockZoneFrame` wraps one zone around the work area — a header that leads with the caller's tab strip and carries the active surface's toolbar slot and the window controls (float, minimize, expand, close), a resize handle on the edge facing the work area, an expand control that floats it over the work area without resizing it, and animated open/close/expand. `variant=\"floating\"` renders the same chrome as a fixed-position card, whose header names the surface and adds rename, embed in center, and maximize. All state lives in the caller; the frame owns the chrome: geometry, the floating card's rename editing, resize gestures, and animations. A minimized docked zone is restored from the caller's `DockFloatingBar`, whose pill names the zone (`Left`/`Right`/`Bottom`) unless the caller labels it. Pass a size, get a size back through `onResizeCommit`. The pieces the frame composes with document themselves under `Surfaces/Dock`: the context rail, the rail peek card, the drop overlay, and the fit arbiter.",
    `import { DockZoneFrame } from "@ttyx/ui-kit";

<DockZoneFrame
  zone="right"
  open={changesOpen}
  expanded={false}
  manualSize={size}
  otherSideReserved={0}
  ariaLabel="Changes zone"
  tabs={<HostTabs host="right" />}
  onClose={closeChanges}
  onToggleExpanded={toggleExpanded}
  onResizeCommit={setSize}
>
  <ChangesPanel />
</DockZoneFrame>;`,
    { subcomponents: { DockFloatingBar } },
  ),
  argTypes: {
    zone: {
      control: "select",
      options: ["left", "right", "bottom"],
      description: "Which of the three zones around the work area.",
    },
    open: {
      control: "boolean",
      description: "A surface is active in this zone.",
    },
    expanded: {
      control: "boolean",
      description: "The zone floats over the work area.",
    },
    manualSize: {
      control: { type: "number" },
      description: "The user-resolved size in px, or null for the default.",
    },
    otherSideReserved: {
      control: { type: "number" },
      description: "The width the other side zone holds.",
    },
  },
  args: {
    zone: "right",
    open: true,
    expanded: false,
    manualSize: 360,
    otherSideReserved: 0,
    ariaLabel: "Dock zone",
    onClose: noop,
    onToggleExpanded: noop,
    onResizeCommit: noop,
  },
} satisfies Meta<typeof DockZoneFrame>;

export default meta;
type Story = StoryObj<typeof meta>;

/* ── The zone frame beside the work area ──────────────────────────────────── */

export const ZoneRightDefault: Story = {
  render: () => (
    <DockRow rail={<RailStrip />}>
      <ControlledZoneFrame
        zone="right"
        open
        expanded={false}
        otherSideReserved={0}
        ariaLabel="Changes zone"
        tabs={
          <div
            role="tablist"
            aria-label="Changes zone"
            className="typography-micro flex items-stretch border-b border-[hsl(var(--border))] text-muted-foreground"
          >
            <button
              type="button"
              role="tab"
              aria-selected="true"
              className="text-foreground border-b-2 border-[hsl(var(--primary))] px-3 py-2"
            >
              Working tree
            </button>
            <button
              type="button"
              role="tab"
              aria-selected="false"
              className="px-3 py-2"
            >
              Stashes
            </button>
          </div>
        }
        onToggleExpanded={noop}
      >
        <StubPanel lines={10} />
      </ControlledZoneFrame>
    </DockRow>
  ),
  ...storyNote(
    `// The dock surface as the app composes it: work area, the right zone, and
// the rail strip that opens it. The row reserves the strip's 44px at its end;
// the strip hangs in that gutter (left: 100%).
<div data-workspace-row className="relative flex" style={{ marginRight: 44 }}>
  <main className="flex-1">…work area…</main>
  <DockZoneFrame zone="right" open manualSize={size} onResizeCommit={setSize}
    tabs={<HostTabs host="right" />} ...>
    <ChangesPanel />
  </DockZoneFrame>
  <DockContextRail items={surfaces} litIds={openSurfaces} onToggle={toggle} />
</div>`,
    "The dock as one surface: the work area, the open right zone beside it, and the rail strip on the window edge (Changes lit, Terminal badged, Chat idle). Drag the handle on the card's inner edge: the drag follows the pointer, and the size commits back through `onResizeCommit` on release. Click a rail icon to toggle its zone.",
  ),
};

export const ZoneExpandedOverWorkArea: Story = {
  render: () => (
    <DockRow rail={<RailStrip />}>
      <WorkArea note="Work area (sized as if the zone stayed docked)" />
      <DockZoneFrame
        zone="right"
        open
        expanded
        manualSize={360}
        otherSideReserved={0}
        ariaLabel="Terminal zone"
        onClose={noop}
        onToggleExpanded={noop}
        onResizeCommit={noop}
      >
        <StubPanel lines={8} />
      </DockZoneFrame>
    </DockRow>
  ),
  ...storyNote(
    `<DockZoneFrame zone="right" open expanded manualSize={360} ...>
  <TerminalPanel />
</DockZoneFrame>`,
    "Expanded, the zone floats over the work area while a spacer keeps its docked size in the layout — the work area never changes size under it. The toolbar's expand control is rendered pressed.",
  ),
};

export const ZoneDockedWindowControls: Story = {
  render: () => {
    const [minimized, setMinimized] = useState(false);
    return (
      <DockRow>
        <ControlledZoneFrame
          zone="right"
          open
          expanded={false}
          otherSideReserved={0}
          ariaLabel="Changes zone"
          minimized={minimized}
          onMinimize={() => setMinimized(true)}
          onToggleExpanded={noop}
          initialSize={360}
        >
          <StubPanel lines={9} />
        </ControlledZoneFrame>
        <DockFloatingBar
          items={
            minimized
              ? [
                  {
                    key: "right",
                    zone: "right",
                    icon: <Icon name="git-branch" />,
                  },
                ]
              : []
          }
          onRestore={() => setMinimized(false)}
        />
      </DockRow>
    );
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(
      canvas.getByRole("button", { name: "Minimize panel" }),
    );
    const pill = await canvas.findByRole("button", {
      name: "Restore panel: Right",
    });
    await userEvent.click(pill);
    expect(
      canvas.queryByRole("button", { name: "Restore panel: Right" }),
    ).toBeNull();
  },
  ...storyNote(
    `const [minimized, setMinimized] = useState(false);

<DockZoneFrame
  zone="right"
  open
  manualSize={size}
  minimized={minimized}
  onMinimize={() => setMinimized(true)}
  onToggleExpanded={toggleExpanded}
  onClose={close}
>
  <ChangesPanel />
</DockZoneFrame>
<DockFloatingBar
  items={minimized ? [{ key: "right", zone: "right" }] : []}
  onRestore={() => setMinimized(false)}
/>`,
    "A docked zone's window controls: minimize it into the caller's pill bar, expand it over the work area, or close it. A docked zone's pill is named after its origin zone (`Right` here) because its header shows a tab strip, not a surface title; a floating card keeps its own name. Minimized, the zone takes no seat and its chrome goes inert, but its body stays mounted so live content keeps running; the bar restores it.",
  ),
};

export const ZoneBottom: Story = {
  render: () => (
    <DockRow vertical rail={<RailStrip />}>
      <ControlledZoneFrame
        zone="bottom"
        open
        expanded={false}
        otherSideReserved={0}
        ariaLabel="Sessions zone"
        onToggleExpanded={noop}
        initialSize={220}
        closedLabel="The bottom zone"
      >
        <StubPanel lines={3} />
      </ControlledZoneFrame>
    </DockRow>
  ),
  ...storySource(
    `<DockZoneFrame zone="bottom" open manualSize={height} onResizeCommit={setHeight} ... />`,
  ),
};

export const ZoneClampedByRow: Story = {
  render: () => (
    <DockRow rail={<RailStrip />}>
      <DockZoneFrame
        zone="left"
        open
        expanded={false}
        manualSize={560}
        otherSideReserved={0}
        ariaLabel="Sessions zone"
        onClose={noop}
        onToggleExpanded={noop}
        onResizeCommit={noop}
      >
        <StubPanel lines={6} />
      </DockZoneFrame>
      <WorkArea note="Work area keeps its ≥400px minimum" />
    </DockRow>
  ),
  ...storyNote(
    `// Asks for 560px in a 760px row: the frame gives back 360px so the work
// area keeps its 400px minimum.
<DockZoneFrame zone="left" open manualSize={560} ... />`,
    "The zone never leaves the work area less than its minimum: even with a large stored size, a narrow row clamps the left zone. Ask for 560px here; the row gives back less.",
  ),
};

/* ── Closed, and the three positions ──────────────────────────────────────── */

export const ZoneClosed: Story = {
  render: () => {
    const [open, setOpen] = useState(false);
    return (
      <DockRow>
        <DockZoneFrame
          zone="right"
          open={open}
          expanded={false}
          manualSize={360}
          otherSideReserved={0}
          ariaLabel="Changes zone"
          onClose={() => setOpen(false)}
          onToggleExpanded={noop}
          onResizeCommit={noop}
        >
          <StubPanel lines={10} />
        </DockZoneFrame>
        <div className="flex min-w-0 flex-1 items-center justify-center">
          <button
            type="button"
            className="rounded-md border border-[hsl(var(--border))] px-3 py-1.5 text-sm"
            onClick={() => setOpen(true)}
          >
            Open the zone
          </button>
        </div>
      </DockRow>
    );
  },
  ...storyNote(
    `const [open, setOpen] = useState(false);
<DockZoneFrame open={open} onClose={() => setOpen(false)} ... />`,
    "Closed, the frame reserves no space and its card is faded out of the accessibility tree; opening animates it back and moves focus inside so Escape has a scope.",
  ),
};

export const ZonePositions: Story = {
  render: () => {
    const zones: DockZone[] = ["left", "bottom", "right"];
    return (
      <div className="flex flex-col gap-2">
        {zones.map((zone, i) => (
          <DockRow
            key={zone}
            height={zone === "bottom" ? 260 : 200}
            vertical={zone === "bottom"}
          >
            <ControlledZoneFrame
              zone={zone}
              open
              expanded={false}
              otherSideReserved={0}
              ariaLabel={`${zone} zone`}
              onToggleExpanded={noop}
              initialSize={zone === "bottom" ? 120 : 200}
            >
              <StubPanel lines={1 + i} />
            </ControlledZoneFrame>
          </DockRow>
        ))}
      </div>
    );
  },
  ...storyNote(
    `// DockZone: the three positions around the work area.
<DockZoneFrame zone={zone} open ... />`,
    "`DockZone` is left, bottom, or right: the frame's geometry, handle, and card radii follow it.",
  ),
};

/* ── Floating variant ─────────────────────────────────────────────────────── */

const FLOATING_START: DockFloatingRect = {
  x: 120,
  y: 72,
  width: 440,
  height: 320,
};

export const ZoneFloating: Story = {
  render: () => {
    const [open, setOpen] = useState(true);
    const [expanded, setExpanded] = useState(false);
    const [minimized, setMinimized] = useState(false);
    const [rect, setRect] = useState<DockFloatingRect>(FLOATING_START);
    const [name, setName] = useState("Changes");
    return (
      <div className="relative h-[420px] overflow-hidden rounded-[10px] bg-[hsl(var(--muted)/0.6)]">
        <div className="typography-micro flex h-full items-center justify-center text-muted-foreground">
          Work area — drag the header, rename the title, maximize, minimize, or
          close.
        </div>
        <DockZoneFrame
          zone="right"
          variant="floating"
          open={open}
          expanded={expanded}
          floatingRect={rect}
          minimized={minimized}
          name={name}
          ariaLabel={`${name} floating zone`}
          title={<SurfaceTitle icon="git-branch" label={name} />}
          onClose={() => setOpen(false)}
          onToggleExpanded={() => setExpanded((value) => !value)}
          onMinimize={() => setMinimized(true)}
          onRectCommit={setRect}
          onRenameCommit={setName}
        >
          <StubPanel lines={8} />
        </DockZoneFrame>
        <DockFloatingBar
          items={
            minimized
              ? [
                  {
                    key: "changes",
                    label: name,
                    icon: <Icon name="git-branch" />,
                  },
                ]
              : []
          }
          onRestore={() => setMinimized(false)}
        />
        {open ? null : (
          <button
            type="button"
            className="absolute bottom-4 left-1/2 -translate-x-1/2 rounded-md border border-[hsl(var(--border))] px-3 py-1.5 text-sm"
            onClick={() => setOpen(true)}
          >
            Reopen the floating card
          </button>
        )}
      </div>
    );
  },
  ...storyNote(
    `const [rect, setRect] = useState({ x: 120, y: 72, width: 440, height: 320 });
const [minimized, setMinimized] = useState(false);

<DockZoneFrame
  variant="floating"
  zone="right"
  open
  expanded={expanded}
  minimized={minimized}
  floatingRect={rect}
  name={name}
  title={<span className="ttyd-zone__title-label">{name}</span>}
  onRectCommit={setRect}
  onRenameCommit={setName}
  onMinimize={() => setMinimized(true)}
  onToggleExpanded={toggleExpanded}
  onClose={close}
>
  <ChangesPanel />
</DockZoneFrame>
<DockFloatingBar
  items={minimized ? [{ key: "changes", label: name }] : []}
  onRestore={() => setMinimized(false)}
/>`,
    "The floating variant is a fixed card over the viewport: drag its header to move it, drag an edge or corner to resize it (one rect commits on release), double-click the title or press the pencil to rename, and the window controls maximize it to the viewport, minimize it into the bottom pill bar, or close it. All state stays with the caller.",
  ),
};

type FloatingZoneState = {
  key: string;
  label: string;
  icon: ComponentProps<typeof Icon>["name"];
  rect: DockFloatingRect;
  expanded: boolean;
  minimized: boolean;
};

export const ZoneFloatAndEmbed: Story = {
  render: () => {
    const [placement, setPlacement] = useState<
      "docked" | "floating" | "center"
    >("docked");
    const [rect, setRect] = useState<DockFloatingRect>({
      x: 420,
      y: 72,
      width: 380,
      height: 300,
    });
    const content = <StubPanel lines={8} />;
    return (
      <DockRow>
        {placement === "center" ? (
          <div
            data-testid="center-surface"
            className="flex min-w-0 flex-1 flex-col gap-2 rounded-[10px] bg-[hsl(var(--muted)/0.6)] p-3"
          >
            <span className="typography-micro text-muted-foreground">
              Embedded in the center zone.
            </span>
            {content}
          </div>
        ) : (
          <WorkArea
            note={
              placement === "docked"
                ? "Docked on the right — press Float panel."
                : "The card floats over the work area — press Embed in center."
            }
          />
        )}
        {placement === "docked" ? (
          <DockZoneFrame
            zone="right"
            open
            expanded={false}
            manualSize={360}
            otherSideReserved={0}
            ariaLabel="Changes zone"
            tabs={<span className="px-3">Changes</span>}
            onClose={noop}
            onToggleExpanded={noop}
            onFloat={() => setPlacement("floating")}
          >
            {content}
          </DockZoneFrame>
        ) : null}
        {placement === "floating" ? (
          <DockZoneFrame
            zone="right"
            variant="floating"
            open
            expanded={false}
            floatingRect={rect}
            name="Changes"
            ariaLabel="Changes floating zone"
            title={<SurfaceTitle icon="git-branch" label="Changes" />}
            onClose={() => setPlacement("docked")}
            onToggleExpanded={noop}
            onMinimize={noop}
            onRectCommit={setRect}
            onRenameCommit={noop}
            onEmbedToCenter={() => setPlacement("center")}
          >
            {content}
          </DockZoneFrame>
        ) : null}
      </DockRow>
    );
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("button", { name: "Float panel" }));
    const card = canvasElement.querySelector("[data-floating-zone]");
    if (!card) throw new Error("Expected the floating card to mount");
    await userEvent.click(
      within(card as HTMLElement).getByRole("button", {
        name: "Embed in center",
      }),
    );
    expect(canvasElement.querySelector("[data-floating-zone]")).toBeNull();
    expect(canvas.getByTestId("center-surface")).toBeVisible();
  },
  ...storyNote(
    `const [placement, setPlacement] = useState<"docked" | "floating" | "center">("docked");

{placement === "docked" ? (
  <DockZoneFrame zone="right" onFloat={() => setPlacement("floating")} ... />
) : placement === "floating" ? (
  <DockZoneFrame
    zone="right"
    variant="floating"
    floatingRect={rect}
    onRectCommit={setRect}
    onEmbedToCenter={() => setPlacement("center")}
    ...
  />
) : (
  <CenterHost><ChangesPanel /></CenterHost>
)}`,
    "Two host moves, both caller-owned: the docked frame's Float panel action reports the intent and the caller re-renders the same surface as a floating card at its origin zone; the floating card's Embed in center action reports the intent and the caller moves the surface into the center host. The frame never moves content itself — it emits, the caller decides.",
  ),
};

function FloatingWorkbench() {
  const [zones, setZones] = useState<FloatingZoneState[]>([
    {
      key: "changes",
      label: "Changes",
      icon: "git-branch",
      rect: { x: 80, y: 60, width: 420, height: 280 },
      expanded: false,
      minimized: true,
    },
    {
      key: "terminal",
      label: "Terminal",
      icon: "terminal-box",
      rect: { x: 340, y: 150, width: 420, height: 230 },
      expanded: false,
      minimized: true,
    },
  ]);

  const update = (key: string, patch: Partial<FloatingZoneState>) =>
    setZones((current) =>
      current.map((zone) => (zone.key === key ? { ...zone, ...patch } : zone)),
    );

  return (
    <div className="relative h-[420px] overflow-hidden rounded-[10px] bg-[hsl(var(--muted)/0.6)]">
      <div className="typography-micro flex h-full items-center justify-center text-muted-foreground">
        Both floating zones are minimized — restore one from the pill bar.
      </div>
      {zones.map((zone) => (
        <DockFloatingZoneFrame
          key={zone.key}
          zone={zone.key}
          open
          expanded={zone.expanded}
          minimized={zone.minimized}
          floatingRect={zone.rect}
          name={zone.label}
          ariaLabel={`${zone.label} floating zone`}
          title={<SurfaceTitle icon={zone.icon} label={zone.label} />}
          onClose={() =>
            setZones((current) =>
              current.filter((entry) => entry.key !== zone.key),
            )
          }
          onToggleExpanded={() =>
            update(zone.key, { expanded: !zone.expanded })
          }
          onMinimize={() => update(zone.key, { minimized: true })}
          onRectCommit={(rect) => update(zone.key, { rect })}
          onRenameCommit={(name) => update(zone.key, { label: name })}
        >
          <StubPanel lines={5} />
        </DockFloatingZoneFrame>
      ))}
      <DockFloatingBar
        items={zones
          .filter((zone) => zone.minimized)
          .map((zone) => ({
            key: zone.key,
            label: zone.label,
            icon: <Icon name={zone.icon} />,
          }))}
        onRestore={(key) => update(key, { minimized: false })}
      />
    </div>
  );
}

export const ZoneFloatingMinimized: Story = {
  render: () => <FloatingWorkbench />,
  ...storyNote(
    `<DockFloatingZoneFrame zone={key} open minimized={minimized} floatingRect={rect} ... />
<DockFloatingBar
  items={minimizedZones.map(({ key, label, icon }) => ({ key, label, icon }))}
  onRestore={(key) => restore(key)}
/>`,
    "Every minimized floating zone becomes a pill in the fixed bottom bar. The bar is one surface for the whole dock; clicking a pill restores that card at its last position, and the pills scroll sideways when they outgrow the viewport. Each card's `zone` names its pill (`data-floating-pill`), so the minimize flight lands on its own pill.",
  ),
};
