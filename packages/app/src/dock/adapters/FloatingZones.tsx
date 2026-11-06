// The dock's ad-hoc floating presentations: which surface the user popped out
// of each zone with the header's "Float panel" action. The statically floating
// surfaces (the editor) live in `floatingSurfaces`; this store covers the
// per-zone choice, shared by the zone frames, the fit arbiter, and the
// neighboring zones' reserved-width math.
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useMemo,
  useState,
} from "react";
import { isFloatingSurface } from "../surface/floatingSurfaces";
import type { SurfaceZone } from "../zone/zoneHosts";

/** zone → the surface the user popped out of it. */
export type FloatedZones = Readonly<Partial<Record<SurfaceZone, string>>>;

interface FloatingZonesApi {
  /** False outside a shell provider: no ad-hoc float action is offered. */
  available: boolean;
  floated: FloatedZones;
  setFloated: (zone: SurfaceZone, surfaceId: string | null) => void;
}

const EMPTY_FLOATED: FloatedZones = {};

const FloatingZonesContext = createContext<FloatingZonesApi>({
  available: false,
  floated: EMPTY_FLOATED,
  setFloated: () => {},
});

/** Per-shell state: a remount drops the ad-hoc floats. */
export function FloatingZonesProvider({ children }: { children: ReactNode }) {
  const [floated, setFloatedState] = useState<FloatedZones>(EMPTY_FLOATED);

  const setFloated = useCallback(
    (zone: SurfaceZone, surfaceId: string | null) => {
      setFloatedState((current) => {
        const currentId = current[zone];
        if (surfaceId === null) {
          if (currentId === undefined) return current;
          const next = { ...current };
          delete next[zone];
          return next;
        }
        if (currentId === surfaceId) return current;
        return { ...current, [zone]: surfaceId };
      });
    },
    [],
  );

  const value = useMemo(
    () => ({ available: true, floated, setFloated }),
    [floated, setFloated],
  );

  return (
    <FloatingZonesContext.Provider value={value}>
      {children}
    </FloatingZonesContext.Provider>
  );
}

export function useFloatingZones(): FloatingZonesApi {
  return useContext(FloatingZonesContext);
}

/** Whether the zone's shown surface is floating (static or popped out). */
export function isZoneFloating(
  floated: FloatedZones,
  zone: SurfaceZone,
  activeSurface: string | null,
): boolean {
  if (activeSurface === null) return false;
  return isFloatingSurface(activeSurface) || floated[zone] === activeSurface;
}
