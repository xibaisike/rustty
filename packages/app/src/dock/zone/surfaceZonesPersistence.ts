import type {
  HostTab,
  SurfaceSize,
  SurfaceZone,
  SurfaceZonesState,
  TabRef,
  ZoneView,
} from "../models/SurfaceZonesModel";
import { loadActivePanels } from "../sidebarPersistence";
import {
  INSTANCE_SURFACES,
  isInstanceSurface,
  type SurfaceInstance,
  sanitizeSurfaceInstances,
} from "../surface/surfaceInstances";
import type { PaneHost } from "./zoneHosts";

/**
 * Persistence for the zone layout store (design D2/D7): the
 * `ttyd-surface-zones` localStorage key — version 2 carries the per-host
 * tab lists and active-tab pointers; a payload without the version marker
 * is the legacy per-instance shape, derived once into tab lists on load —
 * plus the one-way migration seed from the legacy right-side panel id, and
 * the hygiene rule for stale surface ids — the same rule the store runs
 * after every action, so a reload and a live registry change agree.
 */

const STORAGE_KEY = "ttyd-surface-zones";
const STATE_VERSION = 2;

/** Registered surfaces as id → default zone, in registration order. */
export type SurfaceZoneMetas = ReadonlyMap<string, SurfaceZone>;

const isZone = (value: unknown): value is SurfaceZone =>
  value === "left" || value === "right" || value === "bottom";

const isPaneHost = (value: unknown): value is PaneHost =>
  value === "left" ||
  value === "right" ||
  value === "bottom" ||
  value === "center";

const isFinitePositive = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value) && value > 0;

const SURFACE_ZONE_ORDER: readonly SurfaceZone[] = ["left", "right", "bottom"];

const emptyTabs = (): Record<PaneHost, HostTab[]> => ({
  left: [],
  right: [],
  bottom: [],
  center: [],
  float: [],
});

const emptyActiveTab = (): Record<PaneHost, TabRef | null> => ({
  left: null,
  right: null,
  bottom: null,
  center: null,
  float: null,
});

/** The most recently stamped tab of a list (the pointer's repair rule). */
const mostRecent = (tabs: readonly HostTab[]): HostTab | null => {
  let best: HostTab | null = null;
  for (const tab of tabs) {
    if (best === null || tab.lastActive > best.lastActive) best = tab;
  }
  return best;
};

const sameTab = (tab: TabRef, other: TabRef): boolean =>
  tab.surfaceId === other.surfaceId && tab.id === other.id;

export function saveSurfaceZones(state: SurfaceZonesState): void {
  try {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        version: STATE_VERSION,
        placement: state.placement,
        zones: state.zones,
        sizes: state.sizes,
        hostSizes: state.hostSizes,
        tabs: state.tabs,
        activeTab: state.activeTab,
      }),
    );
  } catch {
    // localStorage unavailable (private browsing, quota exceeded)
  }
}

const CLOSED_VIEW: ZoneView = {
  isOpen: false,
  expanded: false,
  activeSurface: null,
};

/** One zone's stored view; anything missing or malformed loads closed. */
const parseZoneView = (value: unknown): ZoneView => {
  if (typeof value !== "object" || value === null) return { ...CLOSED_VIEW };
  const record = value as Record<string, unknown>;
  return {
    isOpen: record.isOpen === true,
    expanded: record.expanded === true,
    activeSurface:
      typeof record.activeSurface === "string" ? record.activeSurface : null,
  };
};

const parseSize = (value: unknown): SurfaceSize | null => {
  if (typeof value !== "object" || value === null) return null;
  const record = value as Record<string, unknown>;
  const size: SurfaceSize = {};
  if (isFinitePositive(record.width)) size.width = Math.round(record.width);
  if (isFinitePositive(record.height)) size.height = Math.round(record.height);
  return size.width !== undefined || size.height !== undefined ? size : null;
};

const parsePlacement = (value: unknown): Record<string, SurfaceZone> => {
  const placement: Record<string, SurfaceZone> = {};
  if (typeof value === "object" && value !== null) {
    for (const [id, zone] of Object.entries(value as Record<string, unknown>)) {
      if (isZone(zone)) placement[id] = zone;
    }
  }
  return placement;
};

const parseSizes = (value: unknown): Record<string, SurfaceSize> => {
  const sizes: Record<string, SurfaceSize> = {};
  if (typeof value === "object" && value !== null) {
    for (const [id, size] of Object.entries(value as Record<string, unknown>)) {
      const parsedSize = parseSize(size);
      if (parsedSize !== null) sizes[id] = parsedSize;
    }
  }
  return sizes;
};

const parseHostSizes = (
  value: unknown,
): Partial<Record<SurfaceZone, SurfaceSize>> => {
  const hostSizes: Partial<Record<SurfaceZone, SurfaceSize>> = {};
  if (typeof value === "object" && value !== null) {
    for (const zone of SURFACE_ZONE_ORDER) {
      const parsedSize = parseSize((value as Record<string, unknown>)[zone]);
      if (parsedSize !== null) hostSizes[zone] = parsedSize;
    }
  }
  return hostSizes;
};

const parseTabs = (value: unknown): Record<PaneHost, HostTab[]> => {
  const tabs = emptyTabs();
  if (typeof value === "object" && value !== null) {
    for (const host of Object.keys(tabs) as PaneHost[]) {
      const list = (value as Record<string, unknown>)[host];
      if (!Array.isArray(list)) continue;
      for (const entry of list) {
        if (typeof entry !== "object" || entry === null) continue;
        const record = entry as Record<string, unknown>;
        const surfaceId = record.surfaceId;
        const id = record.id;
        if (
          typeof surfaceId !== "string" ||
          !isInstanceSurface(surfaceId) ||
          typeof id !== "string" ||
          id === ""
        ) {
          continue;
        }
        const lastActive =
          typeof record.lastActive === "number" &&
          Number.isFinite(record.lastActive)
            ? record.lastActive
            : 0;
        tabs[host].push({ surfaceId, id, lastActive });
      }
    }
  }
  return tabs;
};

const parseActiveTab = (
  value: unknown,
  tabs: Record<PaneHost, HostTab[]>,
): Record<PaneHost, TabRef | null> => {
  const activeTab = emptyActiveTab();
  if (typeof value === "object" && value !== null) {
    const record = value as Record<string, unknown>;
    for (const host of Object.keys(activeTab) as PaneHost[]) {
      const ref = record[host];
      if (typeof ref !== "object" || ref === null) continue;
      const parsed = ref as Record<string, unknown>;
      if (
        typeof parsed.surfaceId !== "string" ||
        !isInstanceSurface(parsed.surfaceId) ||
        typeof parsed.id !== "string"
      ) {
        continue;
      }
      const candidate: TabRef = { surfaceId: parsed.surfaceId, id: parsed.id };
      if (tabs[host].some((tab) => sameTab(tab, candidate))) {
        activeTab[host] = candidate;
      }
    }
  }
  return activeTab;
};

/**
 * Derives the v2 tab lists from a legacy (version-less) payload: each host's
 * list concatenates editor, diff, then terminal instances homed there, in
 * their legacy per-surface order; each host's active tab is the legacy
 * visible instance of the zone's remembered surface, else the host's most
 * recently active tab; a zone showing tabs seeds its host size from the
 * remembered surface's per-surface size. Every legacy instance survives as
 * a tab in its former home (design D6).
 */
const deriveLegacyTabs = (
  instances: Record<string, SurfaceInstance[]>,
  zones: Record<SurfaceZone, ZoneView>,
): {
  tabs: Record<PaneHost, HostTab[]>;
  activeTab: Record<PaneHost, TabRef | null>;
} => {
  const tabs = emptyTabs();
  for (const host of Object.keys(tabs) as PaneHost[]) {
    const list: HostTab[] = [];
    for (const surfaceId of INSTANCE_SURFACES) {
      for (const instance of instances[surfaceId] ?? []) {
        if (instance.home === host) {
          list.push({
            surfaceId,
            id: instance.id,
            lastActive: instance.lastActive,
          });
        }
      }
    }
    tabs[host] = list;
  }
  const activeTab = emptyActiveTab();
  for (const host of Object.keys(activeTab) as PaneHost[]) {
    const remembered =
      host === "center" || host === "float" ? null : zones[host].activeSurface;
    let pick: HostTab | null = null;
    if (remembered !== null && isInstanceSurface(remembered)) {
      pick = mostRecent(
        tabs[host].filter((tab) => tab.surfaceId === remembered),
      );
    }
    if (pick === null) pick = mostRecent(tabs[host]);
    activeTab[host] =
      pick === null ? null : { surfaceId: pick.surfaceId, id: pick.id };
  }
  return { tabs, activeTab };
};

const parseStored = (
  raw: string,
): { state: SurfaceZonesState; legacy: boolean } | null => {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof parsed !== "object" || parsed === null) return null;
  const record = parsed as Record<string, unknown>;

  const placement = parsePlacement(record.placement);
  const zonesValue =
    typeof record.zones === "object" && record.zones !== null
      ? (record.zones as Record<string, unknown>)
      : {};
  const zones = {
    left: parseZoneView(zonesValue.left),
    right: parseZoneView(zonesValue.right),
    bottom: parseZoneView(zonesValue.bottom),
  };
  const sizes = parseSizes(record.sizes);

  if (record.version === STATE_VERSION) {
    const tabs = parseTabs(record.tabs);
    return {
      state: {
        placement,
        zones,
        sizes,
        hostSizes: parseHostSizes(record.hostSizes),
        tabs,
        activeTab: parseActiveTab(record.activeTab, tabs),
      },
      legacy: false,
    };
  }

  // A payload without the version marker is the legacy per-instance shape.
  const { tabs, activeTab } = deriveLegacyTabs(
    sanitizeSurfaceInstances(record.instances),
    zones,
  );
  const hostSizes: Partial<Record<SurfaceZone, SurfaceSize>> = {};
  for (const zone of SURFACE_ZONE_ORDER) {
    const remembered = zones[zone].activeSurface;
    if (
      remembered !== null &&
      isInstanceSurface(remembered) &&
      sizes[remembered]
    ) {
      hostSizes[zone] = sizes[remembered];
    }
  }
  return {
    state: { placement, zones, sizes, hostSizes, tabs, activeTab },
    legacy: true,
  };
};

/**
 * The shared hygiene rule (surface-zones: persisted zone state): placement
 * and sizes forget surfaces that no longer register, tab lists drop unknown
 * surfaces and duplicate tabs, an active-tab pointer never dangles, a zone
 * showing tabs keeps a valid pointer (repairing from its most recent tab),
 * a zone whose tabs and panels are gone falls forward to its next surface
 * or closes, and expanded only holds while open. A closed zone keeps its
 * remembered surface (its restore falls forward) but drops an
 * unrememberable one. Pure — the store runs it after every action, so a
 * reload and a live action agree.
 */
export function sanitizeSurfaceZonesState(
  state: SurfaceZonesState,
  known: SurfaceZoneMetas,
): SurfaceZonesState {
  const zoneOf = (id: string): SurfaceZone =>
    state.placement[id] ?? known.get(id) ?? "right";

  const placement: Record<string, SurfaceZone> = {};
  for (const [id, zone] of Object.entries(state.placement)) {
    if (isInstanceSurface(id)) {
      // An instance surface's placement is the default home for its next
      // instance; there is no registered default to collapse against.
      placement[id] = zone;
      continue;
    }
    const defaultZone = known.get(id);
    if (defaultZone === undefined) continue; // unregistered: dropped
    if (defaultZone === zone) continue; // the default zone is never stored
    placement[id] = zone;
  }

  const sizes: Record<string, SurfaceSize> = {};
  for (const [id, size] of Object.entries(state.sizes)) {
    if (known.has(id) || isInstanceSurface(id)) sizes[id] = size;
  }

  const hostSizes: Partial<Record<SurfaceZone, SurfaceSize>> = {};
  for (const zone of SURFACE_ZONE_ORDER) {
    const size = state.hostSizes[zone];
    if (size !== undefined) hostSizes[zone] = size;
  }

  // One tab per instance: the first host that holds it wins.
  const tabs = emptyTabs();
  const seen = new Set<string>();
  for (const host of Object.keys(tabs) as PaneHost[]) {
    for (const entry of state.tabs[host]) {
      if (
        !isInstanceSurface(entry.surfaceId) ||
        typeof entry.id !== "string" ||
        entry.id === ""
      ) {
        continue;
      }
      const key = `${entry.surfaceId}::${entry.id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      tabs[host].push({
        surfaceId: entry.surfaceId,
        id: entry.id,
        lastActive: Number.isFinite(entry.lastActive) ? entry.lastActive : 0,
      });
    }
  }

  const activeTab = emptyActiveTab();
  for (const host of Object.keys(activeTab) as PaneHost[]) {
    const ref = state.activeTab[host];
    if (
      ref !== null &&
      isInstanceSurface(ref.surfaceId) &&
      tabs[host].some((tab) => sameTab(tab, ref))
    ) {
      activeTab[host] = { surfaceId: ref.surfaceId, id: ref.id };
    }
  }

  /** The zone's next surface: the first registered one still placed there —
   * a panel, or an instance surface with a live tab homed here (with it). */
  const nextInZone = (
    zone: SurfaceZone,
  ): { surface: string; tab: HostTab | null } | null => {
    for (const id of known.keys()) {
      if ((placement[id] ?? known.get(id)!) !== zone) continue;
      if (!isInstanceSurface(id)) return { surface: id, tab: null };
      const tab = mostRecent(
        tabs[zone].filter((entry) => entry.surfaceId === id),
      );
      if (tab !== null) return { surface: id, tab };
    }
    return null;
  };

  const zones = { ...state.zones };
  for (const zone of SURFACE_ZONE_ORDER) {
    const view = zones[zone];
    const active = view.activeSurface;
    let next: ZoneView = view;
    let pointer = activeTab[zone];
    if (active !== null) {
      if (isInstanceSurface(active)) {
        const tabsHere = tabs[zone];
        if (tabsHere.length === 0) {
          // No tab is homed here: the zone falls forward or closes like a
          // moved panel surface; a closed zone drops the dead memory.
          const fallback = nextInZone(zone);
          next = view.isOpen
            ? {
                ...view,
                activeSurface: fallback === null ? null : fallback.surface,
              }
            : { ...view, activeSurface: null };
          if (fallback !== null && fallback.tab !== null) {
            pointer = {
              surfaceId: fallback.tab.surfaceId,
              id: fallback.tab.id,
            };
          }
        } else {
          // Tabs are homed: the pointer is the stronger fact. Repair a
          // dangling or missing one from the host's most recent tab.
          let shown =
            pointer === null
              ? null
              : (tabsHere.find((tab) => sameTab(tab, pointer!)) ?? null);
          if (shown === null) {
            const repair = mostRecent(tabsHere);
            if (repair !== null) {
              shown = repair;
              pointer = { surfaceId: repair.surfaceId, id: repair.id };
            }
          }
          if (shown !== null && shown.surfaceId !== active) {
            next = { ...view, activeSurface: shown.surfaceId };
          }
        }
      } else {
        const registered = known.has(active);
        const stillHere = registered && zoneOf(active) === zone;
        if (!stillHere) {
          if (!registered) {
            // A stale id is dropped, with the zone falling back or closing.
            const fallback = nextInZone(zone);
            next = view.isOpen
              ? {
                  ...view,
                  activeSurface: fallback === null ? null : fallback.surface,
                }
              : { ...view, activeSurface: null };
            if (fallback !== null && fallback.tab !== null) {
              pointer = {
                surfaceId: fallback.tab.surfaceId,
                id: fallback.tab.id,
              };
            }
          } else if (view.isOpen) {
            // Registered but placed elsewhere: the zone closes or falls
            // forward rather than showing another zone's surface.
            const fallback = nextInZone(zone);
            next =
              fallback !== null
                ? { ...view, activeSurface: fallback.surface }
                : { ...view, isOpen: false, expanded: false };
            if (fallback !== null && fallback.tab !== null) {
              pointer = {
                surfaceId: fallback.tab.surfaceId,
                id: fallback.tab.id,
              };
            }
          }
          // Closed and merely moved: the memory stays for restore.
        }
      }
    }
    if (next.isOpen && next.activeSurface === null) {
      next = { ...next, isOpen: false, expanded: false };
    }
    if (next.expanded && !next.isOpen) {
      next = { ...next, expanded: false };
    }
    // A zone showing tabs names its active tab's surface; the pointer rides.
    if (
      next.activeSurface !== null &&
      isInstanceSurface(next.activeSurface) &&
      pointer === null
    ) {
      const repair = mostRecent(tabs[zone]);
      if (repair !== null) {
        pointer = { surfaceId: repair.surfaceId, id: repair.id };
      }
    }
    zones[zone] = next;
    activeTab[zone] = pointer;
  }

  return { placement, zones, sizes, hostSizes, tabs, activeTab };
}

/**
 * Reads the zone state. With the key present it restores (with hygiene,
 * deriving a legacy payload into tab lists). With the key absent it seeds
 * once from the legacy `ttyd-sidebar-active` right-side id — the panel
 * that used to occupy the right outlet opens in the right zone — and
 * otherwise opens the fresh-profile default arrangement: the right zone on
 * the workspace's default surface. The seed is one-way and idempotent: it
 * fires only while the new key is absent, and the legacy field is left in
 * place for any older build to re-read.
 */
export function loadSurfaceZones(options: {
  knownSurfaces: SurfaceZoneMetas;
  defaultSurfaceId: string | null;
}): SurfaceZonesState {
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(STORAGE_KEY);
  } catch {
    raw = null;
  }
  if (raw !== null) {
    const stored = parseStored(raw);
    if (stored !== null) {
      const sanitized = sanitizeSurfaceZonesState(
        stored.state,
        options.knownSurfaces,
      );
      // Write the cleaned arrangement back: a stale id is dropped from the
      // stored state too, not merely ignored until the next change — and a
      // legacy payload migrates to the versioned shape at once, so the old
      // form is never written again.
      if (
        stored.legacy ||
        JSON.stringify(sanitized) !== JSON.stringify(stored.state)
      ) {
        saveSurfaceZones(sanitized);
      }
      return sanitized;
    }
    // An unreadable payload falls through to the fresh arrangement below.
  }

  // Fresh profile (or an unreadable payload): the legacy seed, else the
  // default arrangement. `right: null` was a persisted collapse — the zone
  // seeds closed; an absent field means the side was never configured and
  // the default arrangement applies.
  const legacy = loadActivePanels().right;
  const seeded =
    legacy === undefined
      ? options.defaultSurfaceId
      : legacy === null
        ? null
        : legacy;
  const zones = {
    left: { ...CLOSED_VIEW },
    right: { ...CLOSED_VIEW },
    bottom: { ...CLOSED_VIEW },
  };
  if (seeded !== null) {
    zones.right = { isOpen: true, expanded: false, activeSurface: seeded };
  }
  const seededState = sanitizeSurfaceZonesState(
    {
      placement: {},
      zones,
      sizes: {},
      hostSizes: {},
      tabs: emptyTabs(),
      activeTab: emptyActiveTab(),
    },
    options.knownSurfaces,
  );
  // The seed writes through at once: the shell stops persisting the legacy
  // right field, so the seeded arrangement must not depend on the legacy
  // key surviving until the user's first zone interaction.
  saveSurfaceZones(seededState);
  return seededState;
}
