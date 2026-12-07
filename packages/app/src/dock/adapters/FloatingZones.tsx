// The dock's ad-hoc floating presentations: which surfaces the user popped out
// with the header's "Float panel" action, and the zone each came from. The
// statically floating surfaces (the editor) live in `floatingSurfaces`; this
// store covers the per-surface choice, shared by the zone frames, the fit
// arbiter, and the neighboring zones' reserved-width math.
//
// Keyed by surface, not by zone: several panels can float at once — even panels
// that share a zone — so the floating layer renders one card per popped-out
// surface instead of one per zone.
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import { isFloatingSurface } from "../surface/floatingSurfaces";
import {
  loadFloatedZones,
  saveFloatedZones,
} from "../zone/floatLayoutPersistence";
import type { SurfaceZone } from "../zone/zoneHosts";

/** surfaceId → the zone the user popped it out of. */
export type FloatedZones = Readonly<Record<string, SurfaceZone>>;

interface FloatingZonesApi {
  /** False outside a shell provider: no ad-hoc float action is offered. */
  available: boolean;
  floated: FloatedZones;
  /** Pop a surface out of `zone`, or (with null) drop every pop-out from it. */
  setFloated: (zone: SurfaceZone, surfaceId: string | null) => void;
  /** Dock one popped-out surface back, leaving any others floating. */
  dockSurface: (surfaceId: string) => void;
}

const EMPTY_FLOATED: FloatedZones = {};

const FloatingZonesContext = createContext<FloatingZonesApi>({
  available: false,
  floated: EMPTY_FLOATED,
  setFloated: () => {},
  dockSurface: () => {},
});

/** Per-shell state, persisted: a reload restores the user's pop-outs. */
export function FloatingZonesProvider({ children }: { children: ReactNode }) {
  const [floated, setFloatedState] = useState<FloatedZones>(loadFloatedZones);

  useEffect(() => {
    saveFloatedZones(floated);
  }, [floated]);

  const setFloated = useCallback(
    (zone: SurfaceZone, surfaceId: string | null) => {
      setFloatedState((current) => {
        if (surfaceId === null) {
          const next = Object.fromEntries(
            Object.entries(current).filter(([, origin]) => origin !== zone),
          );
          return Object.keys(next).length === Object.keys(current).length
            ? current
            : next;
        }
        if (current[surfaceId] === zone) return current;
        return { ...current, [surfaceId]: zone };
      });
    },
    [],
  );

  const dockSurface = useCallback((surfaceId: string) => {
    setFloatedState((current) => {
      if (current[surfaceId] === undefined) return current;
      const next = { ...current };
      delete next[surfaceId];
      return next;
    });
  }, []);

  const value = useMemo(
    () => ({ available: true, floated, setFloated, dockSurface }),
    [floated, setFloated, dockSurface],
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

/** Whether the zone's shown surface is floating (static or popped out). A
 * popped-out surface floats wherever it is shown, so the zone it came from does
 * not enter the decision. */
export function isZoneFloating(
  floated: FloatedZones,
  _zone: SurfaceZone,
  activeSurface: string | null,
): boolean {
  if (activeSurface === null) return false;
  return (
    isFloatingSurface(activeSurface) || floated[activeSurface] !== undefined
  );
}
