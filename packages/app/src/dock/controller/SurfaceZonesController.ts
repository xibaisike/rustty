import { useStore } from "zustand";
import type {
  SurfaceSize,
  SurfaceZonesState,
} from "../models/SurfaceZonesModel";
import { SurfaceZonesModel } from "../models/SurfaceZonesModel";
import type { InstanceSurfaceId } from "../surface/surfaceInstances";
import {
  loadSurfaceZones,
  saveSurfaceZones,
} from "../zone/surfaceZonesPersistence";
import type { PaneHost, SurfaceZone } from "../zone/zoneHosts";

/**
 * Controller — the only place the SurfaceZonesModel is instantiated and the
 * only module importing both the model and React. It owns the ownership
 * shape, subscribes views, and hands out bound actions.
 *
 * Ownership: one lazily created, app-wide singleton. The zone layout is
 * genuinely shared state — the rail, the three zone frames, the center strip,
 * the keep-alive pane layer, and external panels (Git, FileExplorer,
 * FileSearch) all act on the same layout, and it must survive unmounts
 * (panes stay mounted detached while a zone is closed). It is created lazily,
 * not at module load, so importing this module stays side-effect free for
 * tests and SSR. One workspace layout exists at a time, so no per-entity
 * keying is needed.
 */

let sharedModel: SurfaceZonesModel | undefined;

export function getSharedSurfaceZonesModel(): SurfaceZonesModel {
  sharedModel ??= new SurfaceZonesModel({
    // The endpoint (here: the localStorage persistence module) lives outside
    // the model; the controller wires it in at the composition root.
    load: loadSurfaceZones,
    save: saveSurfaceZones,
  });
  return sharedModel;
}

/**
 * React subscription to the zone state. Without a selector: the whole
 * snapshot — derive with the selectors below. With a selector: subscribes to
 * the selected slice only, re-rendering just when that slice changes by
 * `Object.is`; wrap object/array slices in `useShallow` (re-exported below)
 * so an inline selector returning a fresh object does not re-render on every
 * commit.
 */
export function useSurfaceZones(): SurfaceZonesState;
export function useSurfaceZones<TSlice>(
  selector: (state: SurfaceZonesState) => TSlice,
): TSlice;
export function useSurfaceZones<TSlice>(
  selector: (state: SurfaceZonesState) => TSlice = (state) => state as TSlice,
): TSlice {
  return useStore(getSharedSurfaceZonesModel().store, selector);
}

/** Imperative read for non-hook call sites (event handlers, gestures, seams). */
export const getSurfaceZonesState = (): SurfaceZonesState =>
  getSharedSurfaceZonesModel().store.getState();

export const subscribeSurfaceZones = (listener: () => void): (() => void) =>
  getSharedSurfaceZonesModel().store.subscribe(listener);

/** Drop the singleton (for testing): the next access re-creates and re-hydrates it. */
export function resetSurfaceZonesStoreForTests(): void {
  sharedModel = undefined;
}

// ─── Bound actions (stable identities; the singleton is resolved lazily) ────

export const activateSurface = (surfaceId: string): void =>
  getSharedSurfaceZonesModel().activateSurface(surfaceId);

export const closeZone = (zone: SurfaceZone): void =>
  getSharedSurfaceZonesModel().closeZone(zone);

export const toggleZone = (zone: SurfaceZone): void =>
  getSharedSurfaceZonesModel().toggleZone(zone);

export const toggleSurface = (surfaceId: string): void =>
  getSharedSurfaceZonesModel().toggleSurface(surfaceId);

export const moveSurfaceToZone = (surfaceId: string, to: SurfaceZone): void =>
  getSharedSurfaceZonesModel().moveSurfaceToZone(surfaceId, to);

export const evictSurface = (surfaceId: string): void =>
  getSharedSurfaceZonesModel().evictSurface(surfaceId);

export const openSurface = (
  surfaceId: InstanceSurfaceId,
  instanceId: string,
  options?: { home?: PaneHost },
): void =>
  getSharedSurfaceZonesModel().openSurface(surfaceId, instanceId, options);

export const activateInstance = (
  surfaceId: InstanceSurfaceId,
  instanceId: string,
): void => getSharedSurfaceZonesModel().activateInstance(surfaceId, instanceId);

export const homeInstance = (
  surfaceId: InstanceSurfaceId,
  instanceId: string,
  to: PaneHost,
): void => getSharedSurfaceZonesModel().homeInstance(surfaceId, instanceId, to);

export const closeInstance = (
  surfaceId: InstanceSurfaceId,
  instanceId: string,
): void => getSharedSurfaceZonesModel().closeInstance(surfaceId, instanceId);

export const moveInstanceSurfaceToZone = (
  surfaceId: InstanceSurfaceId,
  to: SurfaceZone,
): void =>
  getSharedSurfaceZonesModel().moveInstanceSurfaceToZone(surfaceId, to);

export const reorderTabs = (
  host: PaneHost,
  activeId: string,
  overId: string,
): void => getSharedSurfaceZonesModel().reorderTabs(host, activeId, overId);

export const setSurfaceSize = (surfaceId: string, size: SurfaceSize): void =>
  getSharedSurfaceZonesModel().setSurfaceSize(surfaceId, size);

export const setHostSize = (zone: SurfaceZone, size: SurfaceSize): void =>
  getSharedSurfaceZonesModel().setHostSize(zone, size);

export const toggleZoneExpanded = (zone: SurfaceZone): void =>
  getSharedSurfaceZonesModel().toggleZoneExpanded(zone);

// ─── Re-exports: pure selectors, constants and types (views import from here,
// never from the model module) ────────────────────────────────────────────────

// Shallow-comparing selector wrapper for object/array slices (see useSurfaceZones).
export { useShallow } from "zustand/react/shallow";
export type {
  HostTab,
  PaneHost,
  SurfaceSize,
  SurfaceZone,
  SurfaceZonesState,
  TabRef,
  ZoneView,
} from "../models/SurfaceZonesModel";
export {
  activeSurfaceOfZone,
  activeTabOf,
  CLOSED_ZONE_VIEW,
  centerActiveInstance,
  hasZonedTab,
  hostOfTab,
  hostTabs,
  isRegisteredSurface,
  isZoneExpanded,
  isZoneOpen,
  litSurfaces,
  mostRecentTab,
  SURFACE_ZONES,
  sizeOfHost,
  sizeOfSurface,
  surfacesInZone,
  tabByKey,
  tabKey,
  tabsOfSurface,
  visibleTab,
  zoneActiveInstance,
  zoneOfSurface,
  zoneShowsTabs,
} from "../models/SurfaceZonesModel";
