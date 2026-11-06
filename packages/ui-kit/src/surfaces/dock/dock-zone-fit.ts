// derived from: ttyx/packages/app/src/dock/zone/zoneFit.ts @ 15aff70
// provenance: extract-dock-layout-into-ui-kit (openspec)
//
// Room for a side zone in a narrow window (port of the reference
// `lib/workspace/zoneFit`): the work area keeps its minimum usable width.
// The caller's navigation column folds first (navigation, one click back);
// only when that is not enough does the zone on the other side close.

/** The work area (the center) never gets narrower than this beside the side zones. */
export const DOCK_ZONE_FIT_WORK_AREA_MIN_WIDTH = 400;

export interface DockZoneFitInput {
  /** The workspace row's width now: left zone, work area, right zone. */
  rowWidth: number;
  /** Widths the side zones take once the one being opened is on screen. */
  leftWidth: number;
  rightWidth: number;
  /** The caller's navigation column beside the row, when it is open. */
  sessionsWidth: number | null;
  /** The side zone that just opened; the other side is the one that may give way. */
  opening: "left" | "right";
}

export interface DockZoneFitPlan {
  collapseSessions: boolean;
  /** The opposite side zone, closed to make room. */
  displace: "left" | "right" | null;
}

export const planDockZoneFit = ({
  rowWidth,
  leftWidth,
  rightWidth,
  sessionsWidth,
  opening,
}: DockZoneFitInput): DockZoneFitPlan => {
  let workAreaWidth = rowWidth - leftWidth - rightWidth;
  if (workAreaWidth >= DOCK_ZONE_FIT_WORK_AREA_MIN_WIDTH) {
    return { collapseSessions: false, displace: null };
  }

  const collapseSessions = sessionsWidth !== null;
  if (collapseSessions) workAreaWidth += sessionsWidth;
  if (workAreaWidth >= DOCK_ZONE_FIT_WORK_AREA_MIN_WIDTH) {
    return { collapseSessions, displace: null };
  }

  const other = opening === "left" ? "right" : "left";
  const otherWidth = other === "left" ? leftWidth : rightWidth;
  return { collapseSessions, displace: otherWidth > 0 ? other : null };
};
