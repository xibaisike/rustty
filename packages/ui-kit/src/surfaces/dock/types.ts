// derived from: ttyx/packages/app/src/dock/zone/zoneHosts.ts @ 15aff70
// Types the dock chrome shares: the zone positions around the work area and
// the drop hosts a dragged surface can land on. The app keeps its own
// SurfaceZone/PaneHost names; these are the kit's controlled seam.
//
// provenance: extract-dock-layout-into-ui-kit (openspec)

/** The three zones around the work area. */
export type DockZone = "left" | "right" | "bottom";

export const DOCK_ZONES: readonly DockZone[] = ["left", "right", "bottom"];

/**
 * Where a dragging surface can drop: one of the three dock zones, the
 * center, or the floating zone card.
 */
export type DockDropHost = DockZone | "center" | "float";

export const DOCK_DROP_HOSTS: readonly DockDropHost[] = [
  "left",
  "right",
  "bottom",
  "center",
  "float",
];

/** The floating-zone card: a host, but not a docked seat. */
export type DockFloatDropTarget = "float";

/** Every target the drop overlay can paint. */
export type DockDropTarget = DockDropHost;

export const DOCK_DROP_TARGETS: readonly DockDropTarget[] = DOCK_DROP_HOSTS;

/** A drop target's screen position, read once per drag. */
export interface DockDropTargetRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** What the fit arbiter needs measured fresh at decision time. */
export interface DockZoneFitSnapshot {
  /** The workspace row's width now: left zone, work area, right zone. */
  rowWidth: number;
  /** Width the left/right side zone takes right now (0 when closed). */
  leftWidth: number;
  rightWidth: number;
  /** Width a closed side zone would take when it comes back. */
  leftRememberedWidth: number;
  rightRememberedWidth: number;
  /** Open facts, re-read at decision time (fresher than render-captured). */
  leftOpen: boolean;
  rightOpen: boolean;
}
