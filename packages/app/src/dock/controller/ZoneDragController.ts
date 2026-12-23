import { useStore } from "zustand";
import {
  type ActiveZoneDrag,
  ZoneDragModel,
  type ZoneDragSnapshot,
} from "../models/ZoneDragModel";
import {
  computeLeftRailDropTarget,
  computeZoneDropTargets,
  hitTestZoneDropTargets,
  ZONED_DROP_TARGETS,
  type ZoneDropTarget,
  type ZonePoint,
  type ZoneRect,
} from "../zone/zoneDropTargets";
import { PANE_HOSTS } from "../zone/zoneHosts";
import { moveSurfaceToZone, type SurfaceZone } from "./SurfaceZonesController";

/**
 * Controller — moving a surface or a tab to another host by dragging it out
 * of its source (port of the reference `zoneDrag`): the targets are measured
 * once when the drag starts and only the hovered one changes while it runs;
 * nothing reflows until the drop, which runs the drag's drop action once.
 *
 * Rail-icon drags offer the two zones (panels and whole surfaces live in
 * zones, never the center) plus the left rail for panels; tab drags offer all
 * four hosts. This module owns everything the model must not: DOM
 * measurement, pointer hit-testing, the window-level gesture follower, and the
 * cross-model default drop (`moveSurfaceToZone` on the shared zone model).
 *
 * Ownership: one lazily created, app-wide singleton — the drag is started by
 * one component (a rail icon or a tab strip) and painted by another
 * (`ZoneDropOverlay`), so the gesture state is genuinely shared and must
 * outlive either mount.
 */

let sharedModel: ZoneDragModel | undefined;

export function getSharedZoneDragModel(): ZoneDragModel {
  sharedModel ??= new ZoneDragModel();
  return sharedModel;
}

/**
 * React subscription to the drag gesture state — zustand's binding over the
 * model's vanilla store. Without a selector: the whole snapshot; with one:
 * just the selected slice, re-rendering only when it changes by `Object.is`
 * (wrap object slices in `useShallow`, re-exported below).
 */
export function useZoneDrag(): ZoneDragSnapshot;
export function useZoneDrag<TSlice>(
  selector: (state: ZoneDragSnapshot) => TSlice,
): TSlice;
export function useZoneDrag<TSlice>(
  selector: (state: ZoneDragSnapshot) => TSlice = (state) => state as TSlice,
): TSlice {
  return useStore(getSharedZoneDragModel().store, selector);
}

/** Imperative read for non-hook call sites (gestures, escape handling). */
export const getZoneDragState = () => getSharedZoneDragModel().store.getState();

export const subscribeZoneDrag = (listener: () => void): (() => void) =>
  getSharedZoneDragModel().store.subscribe(listener);

const rectOf = (element: Element | null): ZoneRect | null => {
  if (!element) return null;
  const { left, top, width, height } = element.getBoundingClientRect();
  return width > 0 && height > 0 ? { left, top, width, height } : null;
};

// The gutters a zone's card keeps from its surroundings: none above (cards
// start at the top of the workspace), 6 px beside, 8 px below.
const insetLikeCard = (rect: ZoneRect): ZoneRect => ({
  left: rect.left + 6,
  top: rect.top,
  width: Math.max(0, rect.width - 12),
  height: Math.max(0, rect.height - 8),
});

const openZoneCard = (zone: SurfaceZone): ZoneRect | null =>
  rectOf(
    document.querySelector(
      `[data-context-zone="${zone}"][data-context-panel-open="true"] [data-zone-card]`,
    ),
  );

/** Shows the drop targets. False when the layout has no workspace to drop into. */
export const beginZoneDrag = (
  drag: Omit<ActiveZoneDrag, "targets" | "frames">,
): boolean => {
  const row = rectOf(document.querySelector("[data-workspace-row]"));
  if (!row) return false;
  // The host targets are an even tiling of the row — every host an equal
  // share, whatever the current layout — with the float card over its middle.
  // The zones on screen keep their dimensions through the drag; nothing
  // resizes until the drop.
  const all = computeZoneDropTargets(row);
  const hosts = drag.hosts ?? ZONED_DROP_TARGETS;
  const targets: Partial<Record<ZoneDropTarget, ZoneRect>> = {};
  const frames: Partial<Record<ZoneDropTarget, ZoneRect>> = {};
  for (const host of PANE_HOSTS) {
    if (!hosts.includes(host)) continue;
    if (host === "float") {
      // The floating zone is an action target, not a seat: it has no
      // docked frame to measure.
      targets.float = all.float;
      continue;
    }
    targets[host] = all[host];
    frames[host] =
      host === "center"
        ? insetLikeCard(all.center)
        : (openZoneCard(host) ?? insetLikeCard(all[host]));
  }
  if (hosts.includes("left-rail")) {
    // The rail is not a host seat: its quarter column is measured from the
    // row, and only the drags that offer it carry it.
    const rail = computeLeftRailDropTarget(row);
    targets["left-rail"] = rail;
    frames["left-rail"] = insetLikeCard(rail);
  }
  getSharedZoneDragModel().begin({ ...drag, targets, frames });
  return true;
};

export const updateZoneDrag = (point: ZonePoint): void => {
  const model = getSharedZoneDragModel();
  const { drag } = model.store.getState();
  if (!drag) return;
  model.setHovered(hitTestZoneDropTargets(drag.targets, point));
};

export const cancelZoneDrag = (): void => {
  getSharedZoneDragModel().cancel();
};

/**
 * Drops the dragged thing on the hovered target: it moves there and is on
 * screen afterwards (the store's move opens the target host on it).
 * Returns whether it landed on a target, so a source can skip what the
 * gesture would otherwise do.
 */
export const finishZoneDrag = (): boolean => {
  const { drag, hovered } = getSharedZoneDragModel().end();
  if (!drag || !hovered) return false;
  if (drag.onDrop) drag.onDrop(hovered);
  // A drag without an override is a rail icon: it only ever offered zones.
  // Floating needs the shell's presentation store, so it is the source's
  // business (the drop override), and so is the left rail.
  else if (hovered === "right" || hovered === "bottom") {
    moveSurfaceToZone(drag.surfaceId, hovered);
  }
  return true;
};

export type ZoneDragGesture = {
  /**
   * Ends the gesture. True when it ended outside the source: the drop was
   * the zone drag's, on a target or not, and the source does nothing more.
   */
  finish: () => boolean;
  cancel: () => void;
};

/**
 * Follows a drag a source already runs (a sortable rail icon or tab). The
 * targets show once the pointer leaves the source (`isOutside`), and hide
 * again when it comes back, so a drag that stays inside keeps its own
 * meaning (reordering).
 */
export const startZoneDragGesture = (
  drag: Omit<ActiveZoneDrag, "targets" | "frames">,
  isOutside: (point: ZonePoint) => boolean,
): ZoneDragGesture => {
  let active = false;
  const onMove = (event: PointerEvent) => {
    const point = { x: event.clientX, y: event.clientY };
    if (isOutside(point)) {
      if (!active) active = beginZoneDrag(drag);
      if (active) updateZoneDrag(point);
    } else if (active) {
      cancelZoneDrag();
      active = false;
    }
  };
  window.addEventListener("pointermove", onMove);
  const stop = () => window.removeEventListener("pointermove", onMove);
  return {
    finish: () => {
      stop();
      if (!active) return false;
      finishZoneDrag();
      return true;
    },
    cancel: () => {
      stop();
      if (active) cancelZoneDrag();
    },
  };
};

/** Drop the singleton (for testing): the next access re-creates a clean model. */
export function resetZoneDragForTests(): void {
  sharedModel = undefined;
}

// Shallow-comparing selector wrapper for object slices (see useZoneDrag).
export { useShallow } from "zustand/react/shallow";

export type {
  ActiveZoneDrag,
  HostRects,
  ZoneDragSnapshot,
} from "../models/ZoneDragModel";
