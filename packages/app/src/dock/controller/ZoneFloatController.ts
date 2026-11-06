import {
  type InstanceSurfaceId,
  isInstanceSurface,
} from "../surface/surfaceInstances";
import { SURFACE_ZONES, type SurfaceZone } from "../zone/zoneHosts";
import {
  getSurfaceZonesState,
  homeInstance,
  mostRecentTab,
  moveSurfaceToZone,
  tabsOfSurface,
  zoneOfSurface,
} from "./SurfaceZonesController";

/**
 * Controller — the drop action behind the float target. Instance tabs (files,
 * terminals, diffs, notebooks) home in the dedicated `float` pane host, the
 * card `FloatZone` renders. Single-instance panels have no tab list of their
 * own, so they keep the existing gesture: their zone pops out as a floating
 * card (`FloatingZones`).
 */

/** The state writer the shell's `FloatingZones` provider exposes. */
export type SetZoneFloated = (
  zone: SurfaceZone,
  surfaceId: string | null,
) => void;

/** The zone a single-instance panel should float in (its own zone). */
export function floatZoneOf(surfaceId: string): SurfaceZone {
  const state = getSurfaceZonesState();
  if (!isInstanceSurface(surfaceId)) return zoneOfSurface(state, surfaceId);

  let pick: { zone: SurfaceZone; lastActive: number } | null = null;
  for (const zone of SURFACE_ZONES) {
    for (const tab of state.tabs[zone]) {
      if (tab.surfaceId !== surfaceId) continue;
      if (pick === null || tab.lastActive > pick.lastActive) {
        pick = { zone, lastActive: tab.lastActive };
      }
    }
  }
  return pick?.zone ?? zoneOfSurface(state, surfaceId);
}

/** Drops a rail surface on the float target. */
export function floatSurface(
  surfaceId: string,
  setFloated: SetZoneFloated,
): void {
  if (isInstanceSurface(surfaceId)) {
    // The surface's most recently active instance becomes the float's tab.
    const tab = mostRecentTab([
      ...tabsOfSurface(getSurfaceZonesState(), surfaceId),
    ]);
    if (tab !== null) homeInstance(surfaceId, tab.id, "float");
    return;
  }
  // A panel has no tab list: float its zone's card instead.
  const zone = floatZoneOf(surfaceId);
  moveSurfaceToZone(surfaceId, zone);
  setFloated(zone, surfaceId);
}

/** Drops a tab on the float target: the tab homes in the floating zone. */
export function floatTab(
  surfaceId: InstanceSurfaceId,
  instanceId: string,
): void {
  homeInstance(surfaceId, instanceId, "float");
}
