/**
 * Room for the side zone in a narrow window (port of the reference
 * `lib/workspace/zoneFit`): the work area keeps its minimum usable width.
 * The session sidebar folds first (navigation, one click back); only when
 * that is not enough does the side zone close.
 */

/** The work area (the center) never gets narrower than this beside the side zone. */
export const ZONE_FIT_WORK_AREA_MIN_WIDTH = 400;

export interface ZoneFitInput {
  /** The workspace row's width now: work area plus the side zone. */
  rowWidth: number;
  /** The width the side zone takes once it is on screen. */
  rightWidth: number;
  /** The session sidebar beside the row, when it is open. */
  sessionsWidth: number | null;
}

export interface ZoneFitPlan {
  collapseSessions: boolean;
  /** The side zone, closed to make room. */
  displace: boolean;
}

export const planZoneFit = ({
  rowWidth,
  rightWidth,
  sessionsWidth,
}: ZoneFitInput): ZoneFitPlan => {
  let workAreaWidth = rowWidth - rightWidth;
  if (workAreaWidth >= ZONE_FIT_WORK_AREA_MIN_WIDTH) {
    return { collapseSessions: false, displace: false };
  }

  const collapseSessions = sessionsWidth !== null;
  if (collapseSessions) workAreaWidth += sessionsWidth;
  if (workAreaWidth >= ZONE_FIT_WORK_AREA_MIN_WIDTH) {
    return { collapseSessions, displace: false };
  }

  return { collapseSessions, displace: true };
};
