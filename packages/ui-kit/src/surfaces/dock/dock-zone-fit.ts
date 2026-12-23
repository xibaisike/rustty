// derived from: ttyx/packages/app/src/dock/zone/zoneFit.ts @ 15aff70
// provenance: extract-dock-layout-into-ui-kit (openspec)
//
// Room for the side zone in a narrow window (port of the reference
// `lib/workspace/zoneFit`): the work area keeps its minimum usable width.
// The caller's navigation column folds first (navigation, one click back);
// only when that is not enough does the side zone close.

/** The work area (the center) never gets narrower than this beside the side zone. */
export const DOCK_ZONE_FIT_WORK_AREA_MIN_WIDTH = 400;

export interface DockZoneFitInput {
  /** The workspace row's width now: work area and the side zone. */
  rowWidth: number;
  /** Width the side zone takes once it is on screen. */
  rightWidth: number;
  /** The caller's navigation column beside the row, when it is open. */
  sessionsWidth: number | null;
}

export interface DockZoneFitPlan {
  collapseSessions: boolean;
  /** The side zone, closed to make room. */
  displace: boolean;
}

export const planDockZoneFit = ({
  rowWidth,
  rightWidth,
  sessionsWidth,
}: DockZoneFitInput): DockZoneFitPlan => {
  let workAreaWidth = rowWidth - rightWidth;
  if (workAreaWidth >= DOCK_ZONE_FIT_WORK_AREA_MIN_WIDTH) {
    return { collapseSessions: false, displace: false };
  }

  const collapseSessions = sessionsWidth !== null;
  if (collapseSessions) workAreaWidth += sessionsWidth;
  if (workAreaWidth >= DOCK_ZONE_FIT_WORK_AREA_MIN_WIDTH) {
    return { collapseSessions, displace: false };
  }

  return { collapseSessions, displace: true };
};
