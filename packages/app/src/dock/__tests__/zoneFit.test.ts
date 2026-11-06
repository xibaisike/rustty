import { describe, expect, test } from "vitest";
import { planZoneFit } from "../zone/zoneFit";

describe("planZoneFit", () => {
  test("a zone that fits beside the work area changes nothing", () => {
    expect(
      planZoneFit({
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
      planZoneFit({
        rowWidth: 1300,
        leftWidth: 480,
        rightWidth: 540,
        sessionsWidth: 280,
        opening: "left",
      }),
    ).toEqual({ collapseSessions: true, displace: null });
  });

  test("the zone on the other side gives way when the sessions bar is not enough", () => {
    expect(
      planZoneFit({
        rowWidth: 1000,
        leftWidth: 480,
        rightWidth: 540,
        sessionsWidth: 280,
        opening: "left",
      }),
    ).toEqual({ collapseSessions: true, displace: "right" });
  });

  test("with the sessions bar already folded, the other side gives way at once", () => {
    expect(
      planZoneFit({
        rowWidth: 1200,
        leftWidth: 480,
        rightWidth: 540,
        sessionsWidth: null,
        opening: "right",
      }),
    ).toEqual({ collapseSessions: false, displace: "left" });
  });

  test("nothing is displaced when no zone stands on the other side", () => {
    expect(
      planZoneFit({
        rowWidth: 600,
        leftWidth: 480,
        rightWidth: 0,
        sessionsWidth: null,
        opening: "left",
      }),
    ).toEqual({ collapseSessions: false, displace: null });
  });
});
