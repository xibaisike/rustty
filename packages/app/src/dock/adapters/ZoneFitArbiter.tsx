import {
  DockZoneFitArbiter,
  type DockZoneFitSnapshot,
  ZONE_DEFAULT_WIDTH,
} from "@ttyx/ui-kit";
import { useCallback } from "react";
import {
  activeSurfaceOfZone,
  closeZone,
  getSurfaceZonesState,
  isZoneOpen,
  type SurfaceZonesState,
  sizeOfHost,
  sizeOfSurface,
  toggleZone,
  useSurfaceZones,
} from "../controller/SurfaceZonesController";
import { isInstanceSurface } from "../surface/surfaceInstances";
import {
  type FloatedZones,
  isZoneFloating,
  useFloatingZones,
} from "./FloatingZones";

type Side = "left" | "right";

/** A side zone holds a docked seat: open, and not showing a floating card. */
const sideDocks = (
  state: SurfaceZonesState,
  side: Side,
  floated: FloatedZones,
): boolean =>
  isZoneOpen(state, side) &&
  !isZoneFloating(floated, side, activeSurfaceOfZone(state, side));

/** The width a side zone takes once its surface is on screen, by the store. */
const sideWidth = (
  state: SurfaceZonesState,
  side: Side,
  floated: FloatedZones,
): number => {
  if (!sideDocks(state, side, floated)) return 0;
  const active = activeSurfaceOfZone(state, side);
  if (active === null) return 0;
  if (isInstanceSurface(active)) {
    return sizeOfHost(state, side)?.width ?? ZONE_DEFAULT_WIDTH;
  }
  return sizeOfSurface(state, active)?.width ?? ZONE_DEFAULT_WIDTH;
};

/** The width a closed side zone would take when it comes back, by the store. */
const rememberedWidth = (
  state: SurfaceZonesState,
  side: Side,
  floated: FloatedZones,
): number => {
  const active = state.zones[side].activeSurface;
  if (active === null || isZoneFloating(floated, side, active)) return 0;
  if (isInstanceSurface(active)) {
    return sizeOfHost(state, side)?.width ?? ZONE_DEFAULT_WIDTH;
  }
  return sizeOfSurface(state, active)?.width ?? ZONE_DEFAULT_WIDTH;
};

const measureRowWidth = (): number | null => {
  const row = document.querySelector<HTMLElement>("[data-workspace-row]");
  const width = row?.clientWidth ?? 0;
  return width > 0 ? width : null;
};

export interface ZoneFitArbiterProps {
  sessionsOpen: boolean;
  /** The session sidebar's open width: what a fold gives back. */
  sessionsWidth: number;
  onFoldSessions: () => void;
  onUnfoldSessions: () => void;
}

/**
 * Fit-arbiter adapter (task 5.3): the zone store's open facts and the DOM row
 * width/observation become the kit's controlled `DockZoneFitArbiter` seams —
 * `measure` reads fresh widths at decision time, `observeRow` watches the row,
 * and fold/unfold/displace/restore intents leave through the kit's callbacks.
 * The arbitration memory (what it folded or displaced) is the kit's own.
 */
export function ZoneFitArbiter({
  sessionsOpen,
  sessionsWidth,
  onFoldSessions,
  onUnfoldSessions,
}: ZoneFitArbiterProps) {
  const floatingZones = useFloatingZones();
  // The two booleans (not the whole state) so size/tab commits never re-run
  // the arbiter; widths are read fresh at decision time via `measure`. A side
  // showing a floating card is not docked: it asks the row for no room.
  const leftOpen = useSurfaceZones((state) =>
    sideDocks(state, "left", floatingZones.floated),
  );
  const rightOpen = useSurfaceZones((state) =>
    sideDocks(state, "right", floatingZones.floated),
  );

  const measure = useCallback((): DockZoneFitSnapshot | null => {
    const rowWidth = measureRowWidth();
    if (rowWidth === null) return null;
    const state = getSurfaceZonesState();
    return {
      rowWidth,
      leftWidth: sideWidth(state, "left", floatingZones.floated),
      rightWidth: sideWidth(state, "right", floatingZones.floated),
      leftRememberedWidth: rememberedWidth(
        state,
        "left",
        floatingZones.floated,
      ),
      rightRememberedWidth: rememberedWidth(
        state,
        "right",
        floatingZones.floated,
      ),
      leftOpen: sideDocks(state, "left", floatingZones.floated),
      rightOpen: sideDocks(state, "right", floatingZones.floated),
    };
  }, [floatingZones.floated]);

  const observeRow = useCallback((onResize: () => void): (() => void) => {
    if (typeof ResizeObserver === "undefined") return () => {};
    const row = document.querySelector("[data-workspace-row]");
    if (!row) return () => {};
    const observer = new ResizeObserver(() => onResize());
    observer.observe(row);
    return () => observer.disconnect();
  }, []);

  return (
    <DockZoneFitArbiter
      leftOpen={leftOpen}
      rightOpen={rightOpen}
      sessionsOpen={sessionsOpen}
      sessionsWidth={sessionsWidth}
      measure={measure}
      observeRow={observeRow}
      onFoldSessions={onFoldSessions}
      onUnfoldSessions={onUnfoldSessions}
      onCloseZone={(side) => closeZone(side)}
      onToggleZone={(side) => toggleZone(side)}
    />
  );
}
