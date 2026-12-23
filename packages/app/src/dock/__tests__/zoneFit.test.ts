import { describe, expect, test } from "vitest";
import { planZoneFit, ZONE_FIT_WORK_AREA_MIN_WIDTH } from "../zone/zoneFit";

describe("planZoneFit", () => {
  test("a zone that fits beside the work area changes nothing", () => {
    expect(
      planZoneFit({ rowWidth: 1000, rightWidth: 540, sessionsWidth: 280 }),
    ).toEqual({ collapseSessions: false, displace: false });
  });

  test("the sessions bar folds first when that is enough", () => {
    expect(
      planZoneFit({ rowWidth: 900, rightWidth: 540, sessionsWidth: 280 }),
    ).toEqual({ collapseSessions: true, displace: false });
  });

  test("the side zone gives way only when folding is not enough", () => {
    expect(
      planZoneFit({ rowWidth: 600, rightWidth: 540, sessionsWidth: 280 }),
    ).toEqual({ collapseSessions: true, displace: true });
  });

  test("with the sessions bar already folded, the side zone gives way at once", () => {
    expect(
      planZoneFit({ rowWidth: 600, rightWidth: 540, sessionsWidth: null }),
    ).toEqual({ collapseSessions: false, displace: true });
  });

  test("nothing is displaced when no zone stands beside the work area", () => {
    expect(
      planZoneFit({ rowWidth: 600, rightWidth: 0, sessionsWidth: null }),
    ).toEqual({ collapseSessions: false, displace: false });
  });

  test("exposes the work-area minimum width", () => {
    expect(ZONE_FIT_WORK_AREA_MIN_WIDTH).toBe(400);
  });
});
