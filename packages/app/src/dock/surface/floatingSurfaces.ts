import { EDITOR_SURFACE_ID } from "./surfaceInstances";

/**
 * Surfaces the dock presents as floating cards rather than docked zones. The
 * editor opens in the kit's floating `DockZoneFrame` variant; every other
 * surface keeps its docked seat in the workspace row. Adding an id here is the
 * whole opt-in: the zone frame adapter and the fit arbiter both read it.
 */
export const FLOATING_SURFACE_IDS: ReadonlySet<string> = new Set([
  EDITOR_SURFACE_ID,
]);

export const isFloatingSurface = (
  surfaceId: string | null | undefined,
): boolean => surfaceId != null && FLOATING_SURFACE_IDS.has(surfaceId);
