// Dock fit planner (change extract-dock-layout-into-ui-kit): the pure
// `planDockZoneFit` decides fold-first, then displace the opposite side, and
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
        rowWidth: 1600,
        leftWidth: 480,
        rightWidth: 540,
        sessionsWidth: 280,
        opening: "left",
      }),
    ).toEqual({ collapseSessions: false, displace: null });
  });

  test("the sessions bar folds first when that is enough", () => {
    expect(
      planDockZoneFit({
        rowWidth: 1300,
        leftWidth: 480,
        rightWidth: 540,
        sessionsWidth: 280,
        opening: "left",
      }),
    ).toEqual({ collapseSessions: true, displace: null });
  });

  test("the opposite zone gives way only when folding is not enough", () => {
    expect(
      planDockZoneFit({
        rowWidth: 1000,
        leftWidth: 480,
        rightWidth: 540,
        sessionsWidth: 280,
        opening: "left",
      }),
    ).toEqual({ collapseSessions: true, displace: "right" });
  });

  test("with the sessions bar already folded, the opposite side gives way at once", () => {
    expect(
      planDockZoneFit({
        rowWidth: 1200,
        leftWidth: 480,
        rightWidth: 540,
        sessionsWidth: null,
        opening: "right",
      }),
    ).toEqual({ collapseSessions: false, displace: "left" });
  });

  test("the displaced side is the one opposite the opening side", () => {
    expect(
      planDockZoneFit({
        rowWidth: 1000,
        leftWidth: 480,
        rightWidth: 540,
        sessionsWidth: null,
        opening: "right",
      }),
    ).toEqual({ collapseSessions: false, displace: "left" });
  });

  test("nothing is displaced when no zone stands on the other side", () => {
    expect(
      planDockZoneFit({
        rowWidth: 600,
        leftWidth: 480,
        rightWidth: 0,
        sessionsWidth: null,
        opening: "left",
      }),
    ).toEqual({ collapseSessions: false, displace: null });
  });

  test("exposes the work-area minimum width", () => {
    expect(DOCK_ZONE_FIT_WORK_AREA_MIN_WIDTH).toBe(400);
  });
});