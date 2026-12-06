// The dock's popped-out panel cards, rendered in the shell's floating layer
// (`floatingZones`) rather than inside any zone frame. A pop-out is the user's
// choice to keep a panel over the workspace; it must outlive the zone's docked
// seat — another surface taking the zone, or the zone closing, is not a reason
// to take the card away. Living in the shell-root layer keeps the card out of
// the rail/zone subtree entirely, so rail clicks and zone-frame re-renders or
// remounts never disturb it.
//
// One card per popped-out surface: several panels can float at once, even panels
// that share a zone, so the layer lists the popped-out surfaces themselves.
import { type DockFloatingRect, DockFloatingZoneFrame } from "@ttyx/ui-kit";
import { useCallback, useState } from "react";
import { ZoneHeaderSlotProvider } from "../components/zone/zoneHeaderSlot";
import { activateSurface } from "../controller/SurfaceZonesController";
import { getPanelById } from "../surface/SidebarRegistry";
import { isInstanceSurface } from "../surface/surfaceInstances";
import type { SurfaceZone } from "../zone/zoneHosts";
import { useFloatingZones } from "./FloatingZones";
import { useMinimizedPanel } from "./MinimizedPanels";
import { centeredPanelRect } from "./ZoneFrame";

/**
 * A popped-out panel's own card. The panel keeps this card over the workspace
 * regardless of what the zone's docked seat shows (or whether it is open at
 * all). The card owns only its chrome — a panel has no tab list of its own, so
 * its content renders inline, and the toolbar slot is the card's own, not the
 * zone's. Its minimized state and its bottom-bar pill are its own too.
 */
function PoppedOutPanelCard({
  zone,
  surfaceId,
  rect,
  onRectCommit,
  onDock,
  name,
  onRenameCommit,
}: {
  zone: SurfaceZone;
  surfaceId: string;
  rect: DockFloatingRect;
  onRectCommit: (rect: DockFloatingRect) => void;
  /** The card closes by docking the panel back into its zone. */
  onDock: () => void;
  name: string;
  onRenameCommit: (name: string) => void;
}) {
  const panel = getPanelById(surfaceId);
  const Content = panel?.content;
  const [headerSlot, setHeaderSlot] = useState<HTMLDivElement | null>(null);
  const [minimized, setMinimized] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const label = name || panel?.label || "";

  // The pop-out's stand-in in the shell's bottom bar (the rail icon's place
  // while the panel floats): the first click brings the card back, the next
  // docks the panel into its zone.
  const handleRestore = useCallback(() => {
    if (minimized) {
      setMinimized(false);
      return;
    }
    onDock();
  }, [minimized, onDock]);

  useMinimizedPanel(`surface:${surfaceId}`, {
    label: label || zone,
    icon: panel?.icon ?? null,
    restore: handleRestore,
  });

  return (
    <DockFloatingZoneFrame
      zone={zone}
      open
      expanded={expanded}
      ariaLabel={`${label} zone`}
      name={label}
      title={
        panel ? (
          <>
            {panel.icon}
            <span className="ttyd-zone__title-label">{label}</span>
          </>
        ) : null
      }
      floatingRect={rect}
      minimized={minimized}
      onClose={onDock}
      onToggleExpanded={() => setExpanded((current) => !current)}
      onMinimize={() => setMinimized(true)}
      onRectCommit={onRectCommit}
      onRenameCommit={onRenameCommit}
      onHeaderSlotMount={setHeaderSlot}
    >
      {Content ? (
        <ZoneHeaderSlotProvider value={headerSlot}>
          <Content />
        </ZoneHeaderSlotProvider>
      ) : null}
    </DockFloatingZoneFrame>
  );
}

// Each new card steps down-right from the last so simultaneous pop-outs do not
// stack exactly on top of one another.
const CASCADE_STEP = 28;
const cascadedRect = (index: number): DockFloatingRect => {
  const base = centeredPanelRect();
  const offset = index * CASCADE_STEP;
  return {
    ...base,
    x: Math.max(0, base.x + offset),
    y: Math.max(0, base.y + offset),
  };
};

/**
 * One popped-out panel's card. Stable for the life of the pop-out (keyed by
 * surface): it owns the card's viewport rect and renamed name, and docks the
 * panel back on close. Instance-surface pop-outs carry the zone's tab list and
 * stay with the zone frame; they are not handled here.
 */
function PanelPopOut({
  surfaceId,
  zone,
  index,
}: {
  surfaceId: string;
  zone: SurfaceZone;
  index: number;
}) {
  const floatingZones = useFloatingZones();
  const [rect, setRect] = useState<DockFloatingRect>(() => cascadedRect(index));
  const [renamed, setRenamed] = useState<string | null>(null);

  // Dock the panel back: the zone shows it again and the rail icon returns.
  const handleDock = useCallback(() => {
    activateSurface(surfaceId);
    floatingZones.dockSurface(surfaceId);
  }, [floatingZones, surfaceId]);

  return (
    <PoppedOutPanelCard
      zone={zone}
      surfaceId={surfaceId}
      rect={rect}
      onRectCommit={setRect}
      onDock={handleDock}
      name={renamed ?? ""}
      onRenameCommit={setRenamed}
    />
  );
}

/** Every popped-out panel's card, mounted in the shell's floating layer. */
export function FloatingPanelCards() {
  const { floated } = useFloatingZones();
  const panels = Object.entries(floated).filter(
    ([surfaceId]) => !isInstanceSurface(surfaceId),
  );
  return (
    <>
      {panels.map(([surfaceId, zone], index) => (
        <PanelPopOut
          key={surfaceId}
          surfaceId={surfaceId}
          zone={zone}
          index={index}
        />
      ))}
    </>
  );
}