import { activateSidebarPanel } from "../sidebarActions";
import {
  parkOnLeftRail,
  unparkFromLeftRail,
} from "../surface/leftRailMembership";
import {
  evictSurface,
  moveSurfaceToZone,
  type SurfaceZone,
} from "./SurfaceZonesController";

/**
 * Controller — the park and return flows between the zone layout and the left
 * rail (design D3). The two stores stay independent: the membership store
 * decides which rail a panel is on, the zone model decides where surfaces
 * live, and this sequences them so neither has to know about the other.
 */

/**
 * Moves a panel surface onto the left rail: it joins the rail's membership,
 * leaves the zone layout (a zone showing it closes), and the sidebar opens on
 * it. False when the rail cannot host it.
 */
export function parkSurfaceOnLeftRail(surfaceId: string): boolean {
  if (!parkOnLeftRail(surfaceId)) return false;
  evictSurface(surfaceId);
  activateSidebarPanel("left", surfaceId);
  return true;
}

/**
 * Returns a parked panel to the zone layout: it leaves the rail's membership
 * and the zone model places it in the chosen zone, which opens on it. False
 * when the panel was not parked.
 */
export function returnSurfaceToZone(
  surfaceId: string,
  zone: SurfaceZone,
): boolean {
  if (!unparkFromLeftRail(surfaceId)) return false;
  moveSurfaceToZone(surfaceId, zone);
  return true;
}
