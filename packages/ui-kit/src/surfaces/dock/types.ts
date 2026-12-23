// derived from: ttyx/packages/app/src/dock/zone/zoneHosts.ts @ 15aff70
// Types the dock chrome shares: the zone positions around the work area and
// the drop hosts a dragged surface can land on. The app keeps its own
// SurfaceZone/PaneHost names; these are the kit's controlled seam.
//
// provenance: extract-dock-layout-into-ui-kit (openspec)

/** The zones around the work area. */
export type DockZone = "right" | "bottom";

export const DOCK_ZONES: readonly DockZone[] = ["right", "bottom"];

/**
 * Where a dragging surface can drop: one of the dock zones, the center, or
 * the floating zone card.
 */
export type DockDropHost = DockZone | "center" | "float";

export const DOCK_DROP_HOSTS: readonly DockDropHost[] = [
  "right",
  "bottom",
  "center",
  "float",
];

/** The floating-zone card: a host, but not a docked seat. */
export type DockFloatDropTarget = "float";

/** The left rail: a panel's destination, never a host for tabs. */
export type DockRailDropTarget = "left-rail";

/** Every target the drop overlay can paint. */
export type DockDropTarget = DockDropHost | DockRailDropTarget;

export const DOCK_DROP_TARGETS: readonly DockDropTarget[] = [
  ...DOCK_DROP_HOSTS,
  "left-rail",
];

/** A drop target's screen position, read once per drag. */
export interface DockDropTargetRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** What the fit arbiter needs measured fresh at decision time. */
export interface DockZoneFitSnapshot {
  /** The workspace row's width now: work area and the side zone. */
  rowWidth: number;
  /** Width the side zone takes right now (0 when closed). */
  rightWidth: number;
  /** Width a closed side zone would take when it comes back. */
  rightRememberedWidth: number;
  /** Open fact, re-read at decision time (fresher than render-captured). */
  rightOpen: boolean;
}
