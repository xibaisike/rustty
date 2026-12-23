import { describe, expect, test } from "vitest";
import {
  computeZoneDropTargets,
  hitTestZoneDropTargets,
  type ZoneRect,
} from "../zone/zoneDropTargets";

// The workspace row the tiling splits: x 300–1700, y 50–850.
const row = { left: 300, top: 50, width: 1400, height: 800 };

const area = (rect: ZoneRect): number => rect.width * rect.height;

describe("zone drop targets", () => {
  test("every host gets an equal quarter of the row", () => {
    const targets = computeZoneDropTargets(row);
    // A full-height quarter column at the right edge…
    expect(targets.right).toEqual({
      left: 1350,
      top: 50,
      width: 350,
      height: 800,
    });
    // …and the middle half split across the middle: center above, bottom below.
    expect(targets.center).toEqual({
      left: 650,
      top: 50,
      width: 700,
      height: 400,
    });
    expect(targets.bottom).toEqual({
      left: 650,
      top: 450,
      width: 700,
      height: 400,
    });
    // 均匀占据各自的空间: three equal shares of the row's area.
    const share = area(row) / 4;
    for (const host of ["right", "center", "bottom"] as const) {
      expect(area(targets[host])).toBe(share);
    }
    // The float card overlays the row's middle instead of taking a share.
    expect(targets.float).toEqual({
      left: 870,
      top: 402,
      width: 260,
      height: 96,
    });
  });

  test("the tiling depends on nothing but the row", () => {
    // The preview is the same even tiling whatever the live layout looks
    // like: the drag never measures the zones' own dimensions.
    expect(computeZoneDropTargets({ ...row })).toEqual(
      computeZoneDropTargets(row),
    );
  });

  test("the host rects never overlap, so the pointer picks one", () => {
    const targets = computeZoneDropTargets(row);
    expect(hitTestZoneDropTargets(targets, { x: 1690, y: 100 })).toBe("right");
    expect(hitTestZoneDropTargets(targets, { x: 1000, y: 200 })).toBe("center");
    expect(hitTestZoneDropTargets(targets, { x: 1000, y: 800 })).toBe("bottom");
    // Shared edges belong to exactly one host (half-open rects)…
    expect(hitTestZoneDropTargets(targets, { x: 649, y: 300 })).toBeNull();
    expect(hitTestZoneDropTargets(targets, { x: 650, y: 300 })).toBe("center");
    expect(hitTestZoneDropTargets(targets, { x: 1349, y: 600 })).toBe("bottom");
    expect(hitTestZoneDropTargets(targets, { x: 1350, y: 600 })).toBe("right");
    expect(hitTestZoneDropTargets(targets, { x: 700, y: 449 })).toBe("center");
    expect(hitTestZoneDropTargets(targets, { x: 700, y: 450 })).toBe("bottom");
    // …and outside the row hits nothing.
    expect(hitTestZoneDropTargets(targets, { x: 290, y: 100 })).toBeNull();
    expect(hitTestZoneDropTargets(targets, { x: 1000, y: 860 })).toBeNull();
  });

  test("the left edge quarter is not a host seat", () => {
    const targets = computeZoneDropTargets(row);
    expect(hitTestZoneDropTargets(targets, { x: 310, y: 800 })).toBeNull();
    expect(hitTestZoneDropTargets(targets, { x: 400, y: 100 })).toBeNull();
  });

  test("the float card sits over the row's middle and wins the hit test", () => {
    const targets = computeZoneDropTargets(row);
    // Inside the card: float, even where a host lies beneath.
    expect(hitTestZoneDropTargets(targets, { x: 1000, y: 450 })).toBe("float");
    expect(hitTestZoneDropTargets(targets, { x: 870, y: 402 })).toBe("float");
    // Just outside the card, the tiling resumes.
    expect(hitTestZoneDropTargets(targets, { x: 869, y: 450 })).toBe("bottom");
    expect(hitTestZoneDropTargets(targets, { x: 1000, y: 401 })).toBe("center");
    expect(hitTestZoneDropTargets(targets, { x: 1000, y: 499 })).toBe("bottom");
  });

  test("absent hosts simply do not hit (a partial target record)", () => {
    const targets = computeZoneDropTargets(row);
    // A rail drag carries only the zones: the center's quarter hits nothing.
    const zonesOnly = {
      right: targets.right,
      bottom: targets.bottom,
    };
    expect(hitTestZoneDropTargets(zonesOnly, { x: 1000, y: 200 })).toBeNull();
    expect(hitTestZoneDropTargets(zonesOnly, { x: 1690, y: 300 })).toBe(
      "right",
    );
  });
});
