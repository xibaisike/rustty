import { PANE_HOSTS, type PaneHost, SURFACE_ZONES } from "./zoneHosts";

/**
 * Where a dragged surface can land: rects computed once when a drag starts.
 * Where the reference (`lib/workspace/zoneDropTargets`) measured the live
 * layout — open zones' columns and bands, edge strips for closed ones — the
 * hosts here are a fixed even tiling of the workspace row: every host gets
 * an equal share of the space whatever is open and however it is sized, the
 * zones on screen keep their dimensions through the drag, and nothing
 * resizes until the drop.
 *
 * The tiling: the left and right hosts take full-height quarter columns at
 * the row's edges, and the middle half splits across the middle — the center
 * above, the bottom below. The four host rects cover the row exactly, without
 * overlaps or dead space, so a pointer inside the row picks exactly one host
 * (of the hosts the drag offers: a rail drag has no center, and its
 * middle-upper quarter hits nothing).
 *
 * `float` is not a seat in the row: it is a card over the row's middle. A
 * surface dropped there floats its zone instead of docking, so the card is
 * hit-tested first and overlaps the center/bottom boundary.
 */

/** A drop destination: a pane host (the float zone included). */
export type ZoneDropTarget = PaneHost;

/** What a rail icon drag offers: the dock zones plus the floating zone. */
export const ZONED_DROP_TARGETS: readonly ZoneDropTarget[] = [
  ...SURFACE_ZONES,
  "float",
];

/** What a tab drag offers: every host, the float zone included. */
export const HOSTED_DROP_TARGETS: readonly ZoneDropTarget[] = PANE_HOSTS;

export type ZoneRect = {
  left: number;
  top: number;
  width: number;
  height: number;
};
export type ZoneDropTargets = Record<ZoneDropTarget, ZoneRect>;
export type ZonePoint = { x: number; y: number };

// The floating card's size, clamped to leave an inset from the row's edges.
const FLOAT_TARGET_WIDTH = 260;
const FLOAT_TARGET_HEIGHT = 96;
const FLOAT_TARGET_INSET = 16;

export const computeZoneDropTargets = (row: ZoneRect): ZoneDropTargets => {
  const sideWidth = row.width / 4;
  const middleLeft = row.left + sideWidth;
  const middleWidth = row.width - sideWidth * 2;
  const halfHeight = row.height / 2;
  const floatWidth = Math.min(
    FLOAT_TARGET_WIDTH,
    Math.max(0, row.width - FLOAT_TARGET_INSET * 2),
  );
  const floatHeight = Math.min(
    FLOAT_TARGET_HEIGHT,
    Math.max(0, row.height - FLOAT_TARGET_INSET * 2),
  );
  return {
    left: {
      left: row.left,
      top: row.top,
      width: sideWidth,
      height: row.height,
    },
    right: {
      left: row.left + row.width - sideWidth,
      top: row.top,
      width: sideWidth,
      height: row.height,
    },
    bottom: {
      left: middleLeft,
      top: row.top + halfHeight,
      width: middleWidth,
      height: row.height - halfHeight,
    },
    center: {
      left: middleLeft,
      top: row.top,
      width: middleWidth,
      height: halfHeight,
    },
    float: {
      left: row.left + Math.round((row.width - floatWidth) / 2),
      top: row.top + Math.round((row.height - floatHeight) / 2),
      width: floatWidth,
      height: floatHeight,
    },
  };
};

const contains = (rect: ZoneRect, point: ZonePoint): boolean =>
  point.x >= rect.left &&
  point.x < rect.left + rect.width &&
  point.y >= rect.top &&
  point.y < rect.top + rect.height;

/** The target under the pointer, if any — absent targets simply do not hit. */
export const hitTestZoneDropTargets = (
  targets: Partial<Record<ZoneDropTarget, ZoneRect>>,
  point: ZonePoint,
): ZoneDropTarget | null => {
  // The float card sits over the host tiling, so it wins where it covers;
  // the hosts below never overlap each other, and the fixed order just keeps
  // the pick deterministic on shared edges (where `contains` is half-open).
  const float = targets.float;
  if (float && contains(float, point)) return "float";
  const order = ["bottom", "center", "left", "right"] as const;
  for (const host of order) {
    const rect = targets[host];
    if (rect && contains(rect, point)) return host;
  }
  return null;
};
