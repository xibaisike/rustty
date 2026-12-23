// Dock fit planner (change extract-dock-layout-into-ui-kit): the pure
// `planDockZoneFit` decides fold-first, then displace the side zone, and
// never below the work-area minimum. Port of the app's zoneFit.test.ts
// scenarios against the kit's controlled seam.
import { describe, expect, test } from "vitest";
import {
  DOCK_ZONE_FIT_WORK_AREA_MIN_WIDTH,
  planDockZoneFit,
} from "../src/surfaces/dock/dock-zone-fit";

describe("planDockZoneFit", () => {
  test("a zone that fits beside the work area changes nothing", () => {
    expect(
      planDockZoneFit({
        rowWidth: 1000,
        rightWidth: 540,
        sessionsWidth: 280,
      }),
    ).toEqual({ collapseSessions: false, displace: false });
  });

  test("the sessions bar folds first when that is enough", () => {
    expect(
      planDockZoneFit({
        rowWidth: 900,
        rightWidth: 540,
        sessionsWidth: 280,
      }),
    ).toEqual({ collapseSessions: true, displace: false });
  });

  test("the side zone gives way only when folding is not enough", () => {
    expect(
      planDockZoneFit({
        rowWidth: 600,
        rightWidth: 540,
        sessionsWidth: 280,
      }),
    ).toEqual({ collapseSessions: true, displace: true });
  });

  test("with the sessions bar already folded, the side zone gives way at once", () => {
    expect(
      planDockZoneFit({
        rowWidth: 600,
        rightWidth: 540,
        sessionsWidth: null,
      }),
    ).toEqual({ collapseSessions: false, displace: true });
  });

  test("nothing is displaced when no zone stands beside the work area", () => {
    expect(
      planDockZoneFit({
        rowWidth: 600,
        rightWidth: 0,
        sessionsWidth: null,
      }),
    ).toEqual({ collapseSessions: false, displace: false });
  });

  test("exposes the work-area minimum width", () => {
    expect(DOCK_ZONE_FIT_WORK_AREA_MIN_WIDTH).toBe(400);
  });
});
