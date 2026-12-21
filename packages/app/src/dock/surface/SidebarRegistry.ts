import type { ComponentType } from "react";
import type { SurfaceZone } from "../zone/zoneHosts";
import {
  getLeftRailMembers,
  isLeftRailMember,
  resetLeftRailMembers,
} from "./leftRailMembership";

export type SidebarSide = "left" | "right";

export interface SidebarPanelDef {
  id: string;
  icon: React.ReactNode;
  label: string;
  /**
   * One-line description of what the panel shows; the context rail renders it
   * under the label in the icon tooltip.
   */
  description?: string;
  content: ComponentType;
  /**
   * `"left"` marks the session sidebar's panel: the shell hosts it in the
   * left column rather than the zone layout. Every other registration is a
   * surface the zone layout can place in any of the three zones.
   */
  position?: SidebarSide;
  /**
   * Default zone of a surface — the zone it opens in when the zone store
   * holds no placement for it. Omitted means "right", the zone the right
   * panel outlet used to occupy.
   */
  defaultZone?: SurfaceZone;
  /**
   * The panel takes no seat on the right rail: no icon, no narrow pill, no
   * entry in the configure dialog, and no digit position. It opens through
   * a hotkey or a programmatic panel request.
   */
  hiddenFromRail?: boolean;
}

/** Left-rail panels host in the sessions outlet; every other panel is a surface. */
export function isLeftRailPanel(panel: SidebarPanelDef): boolean {
  return panel.position === "left";
}

/** Whether the panel registers as a surface the zone layout can place. */
export function isSurfacePanel(panel: SidebarPanelDef): boolean {
  return !isLeftRailPanel(panel) && !isLeftRailMember(panel.id);
}

/**
 * The zone a surface opens in when the zone store has no placement for it
 * (surface-zones: placement absent = default zone; registered without a
 * default zone = right).
 */
export function panelDefaultZone(panel: SidebarPanelDef): SurfaceZone {
  return panel.defaultZone ?? "right";
}

const panels: SidebarPanelDef[] = [];
const listeners = new Set<() => void>();
let version = 0;

function publish(): void {
  version += 1;
  for (const listener of [...listeners]) listener();
}

export function registerSidebarPanel(panel: SidebarPanelDef): void {
  if (panels.some((p) => p.id === panel.id)) {
    console.warn(
      `[SidebarRegistry] Duplicate panel id "${panel.id}" — ignoring.`,
    );
    return;
  }
  panels.push(panel);
  publish();
}

/** Replaces a registered panel in place, keeping its position. */
export function updateSidebarPanel(panel: SidebarPanelDef): void {
  const index = panels.findIndex((p) => p.id === panel.id);
  if (index < 0) return;
  panels[index] = panel;
  publish();
}

export function unregisterSidebarPanel(id: string): void {
  const index = panels.findIndex((p) => p.id === id);
  if (index < 0) return;
  panels.splice(index, 1);
  publish();
}

/** Notified whenever a panel is registered, updated or unregistered. */
export function subscribeSidebarPanels(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Bumped on every registry change — the snapshot `useSyncExternalStore` reads. */
export function getSidebarPanelsVersion(): number {
  return version;
}

export function getSidebarPanels(): ReadonlyArray<SidebarPanelDef> {
  return panels;
}

/** The left rail's panels: the registered ones, then the parked ones. */
export function getLeftRailPanels(): ReadonlyArray<SidebarPanelDef> {
  const parked: SidebarPanelDef[] = [];
  for (const id of getLeftRailMembers()) {
    const panel = panels.find((p) => p.id === id);
    if (panel !== undefined && !isLeftRailPanel(panel)) parked.push(panel);
  }
  return [...panels.filter(isLeftRailPanel), ...parked];
}

/** Every registered surface, in registration order. */
export function getSurfacePanels(): ReadonlyArray<SidebarPanelDef> {
  return panels.filter(isSurfacePanel);
}

/**
 * One side's panels: the session sidebar's panels for `"left"`, the surface
 * set for `"right"` (the context rail lists every surface wherever the zone
 * layout places it).
 */
export function getPanelsBySide(
  side: SidebarSide,
): ReadonlyArray<SidebarPanelDef> {
  return side === "left" ? getLeftRailPanels() : getSurfacePanels();
}

/** The user-controlled composition of the right rail, as persisted by
 * `sidebarPersistence` (absent fields read as "never configured"). */
export interface RightRailComposition {
  rightOrder?: readonly string[];
  rightHidden?: readonly string[];
}

/**
 * Apply a persisted user reorder on top of the registration order (port of
 * openchamber's `sortContextSurfaces` hygiene): unknown ids are dropped,
 * duplicates dropped, panels missing from the saved order are appended in
 * registration order — a registry change never strands the rail.
 */
export function sortRightPanels(
  registry: ReadonlyArray<SidebarPanelDef>,
  savedOrder: readonly string[] | undefined,
): SidebarPanelDef[] {
  const byId = new Map(registry.map((p) => [p.id, p]));
  const ordered: SidebarPanelDef[] = [];
  const seen = new Set<string>();

  for (const id of savedOrder ?? []) {
    const panel = byId.get(id);
    if (!panel || seen.has(id)) continue;
    seen.add(id);
    ordered.push(panel);
  }
  for (const panel of registry) {
    if (!seen.has(panel.id)) ordered.push(panel);
  }
  return ordered;
}

/**
 * The right rail's visible, user-ordered panels. Shared by the rail render,
 * the digit shortcuts, and the configure dialog, so the rail and the digits
 * agree on which panel each digit maps to by construction. Hidden panels
 * leave both the rail and the digit positions; panels the user never
 * configured (e.g. registered in a later release) default to visible because
 * visibility persists as the *hidden set*.
 */
export function visibleRightPanels(
  registry: ReadonlyArray<SidebarPanelDef>,
  persisted: RightRailComposition,
): SidebarPanelDef[] {
  const hidden = new Set(persisted.rightHidden ?? []);
  return sortRightPanels(registry, persisted.rightOrder).filter(
    (panel) => !hidden.has(panel.id),
  );
}

export function getPanelById(id: string): SidebarPanelDef | undefined {
  return panels.find((p) => p.id === id);
}

/** Reset the registry (for testing). */
export function resetSidebarRegistry(): void {
  panels.length = 0;
  resetLeftRailMembers();
  publish();
}
