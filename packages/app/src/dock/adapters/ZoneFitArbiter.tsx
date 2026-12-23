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

/** The side zone holds a docked seat: open, and not showing a floating card. */
const sideDocks = (state: SurfaceZonesState, floated: FloatedZones): boolean =>
  isZoneOpen(state, "right") &&
  !isZoneFloating(floated, "right", activeSurfaceOfZone(state, "right"));

/** The width the side zone takes once its surface is on screen, by the store. */
const sideWidth = (state: SurfaceZonesState, floated: FloatedZones): number => {
  if (!sideDocks(state, floated)) return 0;
  const active = activeSurfaceOfZone(state, "right");
  if (active === null) return 0;
  if (isInstanceSurface(active)) {
    return sizeOfHost(state, "right")?.width ?? ZONE_DEFAULT_WIDTH;
  }
  return sizeOfSurface(state, active)?.width ?? ZONE_DEFAULT_WIDTH;
};

/** The width the closed side zone would take when it comes back, by the store. */
const rememberedWidth = (
  state: SurfaceZonesState,
  floated: FloatedZones,
): number => {
  const active = state.zones.right.activeSurface;
  if (active === null || isZoneFloating(floated, "right", active)) return 0;
  if (isInstanceSurface(active)) {
    return sizeOfHost(state, "right")?.width ?? ZONE_DEFAULT_WIDTH;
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
  // The boolean (not the whole state) so size/tab commits never re-run the
  // arbiter; widths are read fresh at decision time via `measure`. A side
  // showing a floating card is not docked: it asks the row for no room.
  const rightOpen = useSurfaceZones((state) =>
    sideDocks(state, floatingZones.floated),
  );

  const measure = useCallback((): DockZoneFitSnapshot | null => {
    const rowWidth = measureRowWidth();
    if (rowWidth === null) return null;
    const state = getSurfaceZonesState();
    return {
      rowWidth,
      rightWidth: sideWidth(state, floatingZones.floated),
      rightRememberedWidth: rememberedWidth(state, floatingZones.floated),
      rightOpen: sideDocks(state, floatingZones.floated),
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
      rightOpen={rightOpen}
      sessionsOpen={sessionsOpen}
      sessionsWidth={sessionsWidth}
      measure={measure}
      observeRow={observeRow}
      onFoldSessions={onFoldSessions}
      onUnfoldSessions={onUnfoldSessions}
      onCloseZone={() => closeZone("right")}
      onToggleZone={() => toggleZone("right")}
    />
  );
}
