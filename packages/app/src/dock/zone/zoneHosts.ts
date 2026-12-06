import { useSyncExternalStore } from "react";

/**
 * The elements the shell gives the keep-alive surfaces that live outside the
 * pane layer (port of the reference `zoneHosts`): the body of each zone frame
 * (`ContextPanel`), plus the workspace center. Surfaces with live state —
 * terminals, editors, diffs — are mounted once in `SurfacePanes` and portalled
 * into the body of the host their instance is homed in, so moving a surface
 * between hosts moves its DOM instead of remounting it.
 *
 * Module state in the codebase's external-store idiom, like the zone store.
 */

/** The three zones around the work area. */
export type SurfaceZone = "left" | "right" | "bottom";

export const SURFACE_ZONES: readonly SurfaceZone[] = [
  "left",
  "right",
  "bottom",
];

/**
 * Where a pane can live: one of the three zones, the center, or the floating
 * zone (a card over the workspace that hosts tabs dragged or opened there).
 */
export type PaneHost = SurfaceZone | "center" | "float";

export const PANE_HOSTS: readonly PaneHost[] = [
  "left",
  "right",
  "bottom",
  "center",
  "float",
];

type HostKey = "body" | "headerSlot";
type HostElements = Readonly<Record<PaneHost, HTMLElement | null>>;

const emptyHosts = (): HostElements => ({
  left: null,
  right: null,
  bottom: null,
  center: null,
  float: null,
});

let hosts: { body: HostElements; headerSlot: HostElements } = {
  body: emptyHosts(),
  headerSlot: emptyHosts(),
};
const listeners = new Set<() => void>();

const setElement = (
  key: HostKey,
  host: PaneHost,
  element: HTMLElement | null,
): void => {
  if (hosts[key][host] === element) return;
  hosts = { ...hosts, [key]: { ...hosts[key], [host]: element } };
  for (const listener of listeners) listener();
};

// ─── Writers (the frames and the center register from refs) ──────────────────

/** Where a host's surface content goes. */
export const setZoneBody = (
  host: PaneHost,
  element: HTMLElement | null,
): void => setElement("body", host, element);

/** The zone header's toolbar slot (replaces the per-frame header-slot state). */
export const setZoneHeaderSlot = (
  host: PaneHost,
  element: HTMLElement | null,
): void => setElement("headerSlot", host, element);

// ─── Reads ────────────────────────────────────────────────────────────────────

export const getZoneBody = (host: PaneHost): HTMLElement | null =>
  hosts.body[host];

/**
 * The pane host whose chrome contains `target`: a zone frame (docked or
 * floating), the floating `float` card, or the center's host or strip.
 * Event-time DOM read — the shell's digit chords target the host the user
 * last pointed at or focused. The card's `data-context-zone` names the host
 * whose tabs it lists, so a zone rendered as a floating card still reports
 * its zone.
 */
export function paneHostOfElement(target: EventTarget | null): PaneHost | null {
  if (!(target instanceof Element)) return null;
  const zone = target
    .closest("[data-context-zone]")
    ?.getAttribute("data-context-zone");
  if (zone === "float") return "float";
  if (zone === "left" || zone === "right" || zone === "bottom") return zone;
  if (
    target.closest("[data-center-host], [data-zone-tabs='center']") !== null
  ) {
    return "center";
  }
  return null;
}

export const getZoneHeaderSlot = (host: PaneHost): HTMLElement | null =>
  hosts.headerSlot[host];

const subscribe = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

/** React view of a host's body element. */
export function useZoneBody(host: PaneHost): HTMLElement | null {
  return useSyncExternalStore(
    subscribe,
    () => hosts.body[host],
    () => hosts.body[host],
  );
}

/** React view of a host's header toolbar slot. */
export function useZoneHeaderSlotElement(
  host: PaneHost,
): HTMLDivElement | null {
  const read = () => hosts.headerSlot[host] as HTMLDivElement | null;
  return useSyncExternalStore(subscribe, read, read);
}

/** Reset the registry (for testing). */
export function resetZoneHostsForTests(): void {
  hosts = { body: emptyHosts(), headerSlot: emptyHosts() };
  listeners.clear();
}
