import { createStore, type StoreApi } from "zustand/vanilla";
import {
  getSidebarPanels,
  isSurfacePanel,
  panelDefaultZone,
} from "../surface/SidebarRegistry";
import {
  defaultInstanceHome,
  type InstanceSurfaceId,
  isInstanceSurface,
} from "../surface/surfaceInstances";
import {
  type SurfaceZoneMetas,
  sanitizeSurfaceZonesState,
} from "../zone/surfaceZonesPersistence";
import {
  PANE_HOSTS,
  type PaneHost,
  SURFACE_ZONES,
  type SurfaceZone,
} from "../zone/zoneHosts";

export type { PaneHost, SurfaceZone };
export { SURFACE_ZONES };

/**
 * Model — zone layout state for the shell's surfaces (design D2/D3): where
 * each surface lives, what each of the two zones shows, the size each
 * surface and each host was resized to, and the live tabs of the
 * multi-instance surfaces (editor, diff, terminal) — one ordered list per
 * host (the two dock zones, the center, and the floating zone), mixing the
 * surfaces in a single user-controlled order, with the host's active tab as
 * a stored pointer.
 *
 * Plain class, no React import, no IO: localStorage persistence is injected
 * as a `SurfaceZonesDataSource` at the composition root
 * (`controller/SurfaceZonesController`). The state lives in a zustand
 * vanilla store (`store`); every action commits a whole re-settled next
 * state through it. Pure selectors over the state are module exports below;
 * the controller re-exports them for views.
 *
 * The controller instantiates this model as one lazily created, device-global
 * singleton — on purpose: panel content already follows the active session
 * (ActiveSessionModel), so multiplexer chrome must not flip around on every
 * terminal switch, and the layout must survive zone/panel unmounts.
 */

/** What one zone shows: open or not, expanded over the work area, and its surface. */
export interface ZoneView {
  isOpen: boolean;
  expanded: boolean;
  /**
   * The surface the zone shows: a single-instance panel (Info, Git, …), or
   * the surface of the active tab while the zone shows its tab strip. A
   * panel temporarily replaces the visible pane; the host's active tab is
   * retained either way (design D2).
   */
  activeSurface: string | null;
}

export const CLOSED_ZONE_VIEW: ZoneView = {
  isOpen: false,
  expanded: false,
  activeSurface: null,
};

/** The size a surface or a host was resized to, remembered for its next return. */
export interface SurfaceSize {
  width?: number;
  height?: number;
}

/** One tab: an instance of a multi-instance surface, homed in one host. */
export interface HostTab {
  surfaceId: InstanceSurfaceId;
  id: string;
  /**
   * Activity stamp. Only the rail's reopen rule reads it — "reopening
   * follows the surface's most recently active zoned instance" — order and
   * active-ness are stored facts here, not derived from it (design D2).
   */
  lastActive: number;
}

/** A tab's identity without its stamp. */
export type TabRef = Pick<HostTab, "surfaceId" | "id">;

/** The composite sortable/dnd key of a tab: ids can repeat across surfaces. */
export const tabKey = (tab: TabRef): string => `${tab.surfaceId}::${tab.id}`;

export const tabByKey = (key: string): TabRef | null => {
  const at = key.indexOf("::");
  if (at <= 0) return null;
  return {
    surfaceId: key.slice(0, at) as InstanceSurfaceId,
    id: key.slice(at + 2),
  };
};

const sameTab = (tab: TabRef, other: TabRef): boolean =>
  tab.surfaceId === other.surfaceId && tab.id === other.id;

export interface SurfaceZonesState {
  /**
   * surfaceId → zone, recorded only where it differs from the surface's
   * registered default zone (absent = default zone).
   */
  placement: Readonly<Record<string, SurfaceZone>>;
  zones: Readonly<{ right: ZoneView; bottom: ZoneView }>;
  sizes: Readonly<Record<string, SurfaceSize>>;
  /**
   * A host's remembered size while it shows its tab strip: switching tabs
   * never resizes the zone; a drag sizes the host itself (design D3).
   * Per-surface sizes keep serving the single-instance panels.
   */
  hostSizes: Readonly<Partial<Record<SurfaceZone, SurfaceSize>>>;
  /** Every live tab, one ordered list per host, mixed across surfaces. */
  tabs: Readonly<Record<PaneHost, readonly HostTab[]>>;
  /** The tab each host shows; retained while a panel replaces the pane. */
  activeTab: Readonly<Record<PaneHost, TabRef | null>>;
}

/** Registered surfaces as id → default zone, in registration order. */
const surfaceMetas = (): SurfaceZoneMetas => {
  const metas = new Map<string, SurfaceZone>();
  for (const panel of getSidebarPanels()) {
    if (isSurfacePanel(panel)) metas.set(panel.id, panelDefaultZone(panel));
  }
  return metas;
};

/** The workspace's default surface: the first registered surface (Info). */
const defaultSurfaceId = (metas: SurfaceZoneMetas): string | null => {
  for (const id of metas.keys()) return id;
  return null;
};

// ─── Selectors (pure; consult the registry for default zones) ─────────────────

/** Whether a surface id names a surface: a registered panel or an instance surface. */
export function isRegisteredSurface(surfaceId: string): boolean {
  if (isInstanceSurface(surfaceId)) return true;
  const panel = getSidebarPanels().find((p) => p.id === surfaceId);
  return panel !== undefined && isSurfacePanel(panel);
}

/**
 * The zone a surface lives in: its placement, else its registered default.
 * A multi-instance surface follows its tabs: the first zone holding one,
 * else its placement, else the default side.
 */
export function zoneOfSurface(
  state: SurfaceZonesState,
  surfaceId: string,
): SurfaceZone {
  const placed = state.placement[surfaceId];
  if (placed) return placed;
  if (isInstanceSurface(surfaceId)) {
    for (const zone of SURFACE_ZONES) {
      if (state.tabs[zone].some((tab) => tab.surfaceId === surfaceId)) {
        return zone;
      }
    }
    return "right";
  }
  const panel = getSidebarPanels().find((p) => p.id === surfaceId);
  return panel && isSurfacePanel(panel) ? panelDefaultZone(panel) : "right";
}

/** The host a tab lives in, if it is live. */
export function hostOfTab(
  state: SurfaceZonesState,
  ref: TabRef,
): PaneHost | null {
  for (const host of PANE_HOSTS) {
    if (state.tabs[host].some((tab) => sameTab(tab, ref))) return host;
  }
  return null;
}

/** A host's tabs, in order. */
export function hostTabs(
  state: SurfaceZonesState,
  host: PaneHost,
): readonly HostTab[] {
  return state.tabs[host];
}

/** The host's active tab, validated against its tab list. */
export function activeTabOf(
  state: SurfaceZonesState,
  host: PaneHost,
): HostTab | null {
  const ref = state.activeTab[host];
  if (ref === null) return null;
  return state.tabs[host].find((tab) => sameTab(tab, ref)) ?? null;
}

/** Whether the zone currently shows its tab strip rather than a panel. */
export function zoneShowsTabs(
  state: SurfaceZonesState,
  zone: SurfaceZone,
): boolean {
  const active = state.zones[zone].activeSurface;
  return active !== null && isInstanceSurface(active);
}

/**
 * The tab a host shows: the center always shows its active tab; a zone
 * shows its active tab while it shows the strip, and nothing while a panel
 * replaces the pane.
 */
export function visibleTab(
  state: SurfaceZonesState,
  host: PaneHost,
): HostTab | null {
  // The center and the floating zone are not docked zones: they always show
  // their active tab.
  if (host === "center" || host === "float") return activeTabOf(state, host);
  return zoneShowsTabs(state, host) ? activeTabOf(state, host) : null;
}

/** The tab an open zone shows, when its active surface is multi-instance. */
export function zoneActiveInstance(
  state: SurfaceZonesState,
  zone: SurfaceZone,
): HostTab | null {
  return visibleTab(state, zone);
}

/** The tab the center shows. */
export function centerActiveInstance(state: SurfaceZonesState): HostTab | null {
  return visibleTab(state, "center");
}

/** Every live tab of a surface, in host order (right, bottom, center, float). */
export function tabsOfSurface(
  state: SurfaceZonesState,
  surfaceId: InstanceSurfaceId,
): readonly HostTab[] {
  const tabs: HostTab[] = [];
  for (const host of PANE_HOSTS) {
    for (const tab of state.tabs[host]) {
      if (tab.surfaceId === surfaceId) tabs.push(tab);
    }
  }
  return tabs;
}

/** Whether any of the surface's tabs is homed in a zone (not the center). */
export function hasZonedTab(
  state: SurfaceZonesState,
  surfaceId: InstanceSurfaceId,
): boolean {
  return SURFACE_ZONES.some((zone) =>
    state.tabs[zone].some((tab) => tab.surfaceId === surfaceId),
  );
}

/** The most recently active tab of a list (the rail's reopen rule). */
export const mostRecentTab = (tabs: readonly HostTab[]): HostTab | null => {
  let best: HostTab | null = null;
  for (const tab of tabs) {
    if (best === null || tab.lastActive > best.lastActive) best = tab;
  }
  return best;
};

/**
 * The surface an open zone shows: its named active surface — a panel, or
 * the surface of the tab its strip shows. A closed zone shows nothing.
 */
export function activeSurfaceOfZone(
  state: SurfaceZonesState,
  zone: SurfaceZone,
): string | null {
  const view = state.zones[zone];
  const active = view.activeSurface;
  if (!view.isOpen || active === null) return null;
  if (!isRegisteredSurface(active)) return null;
  if (isInstanceSurface(active)) {
    const shown = visibleTab(state, zone);
    return shown !== null && shown.surfaceId === active ? active : null;
  }
  if (zoneOfSurface(state, active) !== zone) return null;
  return active;
}

/** The zone is on screen: open, with a surface of its own to show. */
export function isZoneOpen(
  state: SurfaceZonesState,
  zone: SurfaceZone,
): boolean {
  return activeSurfaceOfZone(state, zone) !== null;
}

/** The open zone floats over the work area at its full size (design D3). */
export function isZoneExpanded(
  state: SurfaceZonesState,
  zone: SurfaceZone,
): boolean {
  return state.zones[zone].expanded && isZoneOpen(state, zone);
}

/**
 * Every surface on screen right now, one per open zone — the rail lights
 * exactly these (one lit icon per open zone).
 */
export function litSurfaces(state: SurfaceZonesState): Set<string> {
  const lit = new Set<string>();
  for (const zone of SURFACE_ZONES) {
    const active = activeSurfaceOfZone(state, zone);
    if (active !== null) lit.add(active);
  }
  return lit;
}

/** Registered surfaces placed in a zone, in registration order. */
export function surfacesInZone(
  state: SurfaceZonesState,
  zone: SurfaceZone,
): string[] {
  const ids: string[] = [];
  for (const panel of getSidebarPanels()) {
    if (isSurfacePanel(panel) && zoneOfSurface(state, panel.id) === zone) {
      ids.push(panel.id);
    }
  }
  return ids;
}

/** The size a surface was resized to, if it has one. */
export function sizeOfSurface(
  state: SurfaceZonesState,
  surfaceId: string,
): SurfaceSize | undefined {
  return state.sizes[surfaceId];
}

/** The size a host was resized to while it shows tabs, if it has one. */
export function sizeOfHost(
  state: SurfaceZonesState,
  zone: SurfaceZone,
): SurfaceSize | undefined {
  return state.hostSizes[zone];
}

// ─── Model plumbing ───────────────────────────────────────────────────────────

/**
 * The model's injected data source: the persistence module owns localStorage
 * (with the legacy seed and its one-way migration); the model itself never
 * touches storage, so it stays unit-testable with a stub.
 */
export interface SurfaceZonesDataSource {
  /** Hydrate on first use: saved layout (with the legacy seed) against the registry. */
  load(options: {
    knownSurfaces: SurfaceZoneMetas;
    defaultSurfaceId: string | null;
  }): SurfaceZonesState;
  /** Persist a committed state. */
  save(state: SurfaceZonesState): void;
}

const withZone = (
  current: SurfaceZonesState,
  zone: SurfaceZone,
  patch: Partial<ZoneView>,
): SurfaceZonesState => ({
  ...current,
  zones: { ...current.zones, [zone]: { ...current.zones[zone], ...patch } },
});

const withTabs = (
  current: SurfaceZonesState,
  host: PaneHost,
  tabs: readonly HostTab[],
): SurfaceZonesState => ({
  ...current,
  tabs: { ...current.tabs, [host]: tabs },
});

const withActiveTab = (
  current: SurfaceZonesState,
  host: PaneHost,
  ref: TabRef | null,
): SurfaceZonesState => ({
  ...current,
  activeTab: { ...current.activeTab, [host]: ref },
});

/** The neighbor a fallen pointer lands on: the tab now at the old index, else the one before it. */
const fallToNeighbor = (
  tabs: readonly HostTab[],
  removedIndex: number,
): TabRef | null => {
  const next = tabs[removedIndex] ?? tabs[removedIndex - 1];
  return next === undefined ? null : { surfaceId: next.surfaceId, id: next.id };
};

/**
 * Re-resolves the state against the registry after every action: placement,
 * sizes and tabs forget unregistered surfaces, a zone never names a surface
 * placed elsewhere, a zone showing tabs keeps a valid active-tab pointer, an
 * empty zone falls forward to its next surface or closes, and expanded only
 * holds while open. Pure — the persistence module owns the rule so load and
 * actions agree.
 */
const settle = (current: SurfaceZonesState): SurfaceZonesState =>
  sanitizeSurfaceZonesState(current, surfaceMetas());

// ─── Model: subscription, commit, actions ────────────────────────────────────

export class SurfaceZonesModel {
  /** The zustand vanilla store: the layout state plus its notification plumbing. */
  readonly store: StoreApi<SurfaceZonesState>;
  readonly #source: SurfaceZonesDataSource;

  // Monotonic stamp for `lastActive`, rebased above anything restored so a
  // live activation always beats a persisted one.
  #activityClock = 0;

  constructor(source: SurfaceZonesDataSource) {
    this.#source = source;
    // Hydrate at construction through the injected data source: localStorage
    // (with the legacy seed) against the registry, rebasing the activity
    // clock above anything restored. Construction is lazy at the composition
    // root (the controller's singleton), so this runs on first access — the
    // hydration timing the previous `ensureState` had.
    const metas = surfaceMetas();
    const initial = source.load({
      knownSurfaces: metas,
      defaultSurfaceId: defaultSurfaceId(metas),
    });
    for (const host of PANE_HOSTS) {
      for (const tab of initial.tabs[host]) {
        if (tab.lastActive > this.#activityClock) {
          this.#activityClock = tab.lastActive;
        }
      }
    }
    this.store = createStore<SurfaceZonesState>(() => initial);
  }

  /**
   * The committed layout state — the same object reference until an action
   * commits a new one (zustand publishes a fresh object only on commit, so
   * `useStore` in the controller only sees real changes).
   */
  getSnapshot = (): SurfaceZonesState => this.store.getState();

  #nextActive = (): number => ++this.#activityClock;

  #commit = (next: SurfaceZonesState): void => {
    // Persist before publishing, as the pre-zustand commit did. `replace`,
    // not a shallow merge: an action builds the whole next state.
    this.#source.save(next);
    this.store.setState(next, true);
  };

  // ─── Actions: surfaces and zones ─────────────────────────────────────────

  /**
   * Opens a surface in its current zone and makes it the zone's active surface
   * (surface-zones: opening a surface activates it in its zone; one zone shows
   * exactly one active surface). A multi-instance surface activates its most
   * recently active tab.
   */
  activateSurface = (surfaceId: string): void => {
    const current = this.getSnapshot();
    if (!isRegisteredSurface(surfaceId)) return;
    if (isInstanceSurface(surfaceId)) {
      const target = mostRecentTab([...tabsOfSurface(current, surfaceId)]);
      if (target !== null) this.activateInstance(surfaceId, target.id);
      return;
    }
    const zone = zoneOfSurface(current, surfaceId);
    const view = current.zones[zone];
    if (view.isOpen && view.activeSurface === surfaceId) return;
    this.#commit(
      settle(
        withZone(current, zone, {
          isOpen: true,
          expanded: view.isOpen ? view.expanded : false,
          activeSurface: surfaceId,
        }),
      ),
    );
  };

  /** Closes a zone; the surface it showed stays placed there and is remembered. */
  closeZone = (zone: SurfaceZone): void => {
    const current = this.getSnapshot();
    const view = current.zones[zone];
    if (!view.isOpen) return;
    this.#commit(
      settle(withZone(current, zone, { isOpen: false, expanded: false })),
    );
  };

  /**
   * Reopens a closed zone — on its remembered panel, or on the most recently
   * active tab homed there (preferring the remembered surface's), falling
   * forward to its next surface placed there when neither survives — or closes
   * an open one. A zone with nothing of its own to show cannot open (never a
   * dead toggle).
   */
  toggleZone = (zone: SurfaceZone): void => {
    const current = this.getSnapshot();
    const view = current.zones[zone];
    if (view.isOpen && activeSurfaceOfZone(current, zone) !== null) {
      this.closeZone(zone);
      return;
    }
    const remembered = view.activeSurface;
    const rememberedPanel =
      remembered !== null &&
      isRegisteredSurface(remembered) &&
      !isInstanceSurface(remembered) &&
      zoneOfSurface(current, remembered) === zone
        ? remembered
        : null;
    if (rememberedPanel !== null) {
      this.#commit(
        settle(
          withZone(current, zone, {
            isOpen: true,
            expanded: false,
            activeSurface: rememberedPanel,
          }),
        ),
      );
      return;
    }
    const tabsHere = current.tabs[zone];
    if (tabsHere.length > 0) {
      const prefer =
        remembered !== null && isInstanceSurface(remembered)
          ? mostRecentTab(
              tabsHere.filter((tab) => tab.surfaceId === remembered),
            )
          : null;
      const target = prefer ?? mostRecentTab(tabsHere);
      if (target !== null) {
        let next = withActiveTab(current, zone, {
          surfaceId: target.surfaceId,
          id: target.id,
        });
        next = withZone(next, zone, {
          isOpen: true,
          expanded: false,
          activeSurface: target.surfaceId,
        });
        this.#commit(settle(next));
        return;
      }
    }
    const panel =
      surfacesInZone(current, zone).find((id) => !isInstanceSurface(id)) ??
      null;
    if (panel === null) return;
    this.#commit(
      settle(
        withZone(current, zone, {
          isOpen: true,
          expanded: false,
          activeSurface: panel,
        }),
      ),
    );
  };

  /**
   * What a rail icon click does: the surface's zone is open on it → the zone
   * closes; otherwise the surface activates in its zone, opening it. For a
   * multi-instance surface the icon toggles the zone that shows it (and its
   * digit order), reopening on the surface's most recently active zoned tab;
   * a surface living only in the center has no zone to toggle.
   */
  toggleSurface = (surfaceId: string): void => {
    const current = this.getSnapshot();
    if (isInstanceSurface(surfaceId)) {
      for (const zone of SURFACE_ZONES) {
        if (activeSurfaceOfZone(current, zone) === surfaceId) {
          this.closeZone(zone);
          return;
        }
      }
      const zoned = tabsOfSurface(current, surfaceId).filter((tab) => {
        const host = hostOfTab(current, tab);
        return host !== null && host !== "center" && host !== "float";
      });
      const target = mostRecentTab(zoned);
      if (target !== null) this.activateInstance(surfaceId, target.id);
      return;
    }
    const zone = zoneOfSurface(current, surfaceId);
    if (activeSurfaceOfZone(current, zone) === surfaceId) {
      this.closeZone(zone);
      return;
    }
    this.activateSurface(surfaceId);
  };

  /**
   * Moves a surface to another zone (drag drop, context menu): the placement
   * changes, the target zone opens on the surface — giving up whatever it
   * showed — and when the surface was what the source zone showed, the source
   * closes with it (surface-zones: moving the active surface out closes the
   * source zone) rather than jumping to a surface the user did not ask for.
   * Moving to the zone the surface already lives in just activates it there.
   * Multi-instance surfaces move per tab (`homeInstance`), never wholesale.
   */
  moveSurfaceToZone = (surfaceId: string, to: SurfaceZone): void => {
    const current = this.getSnapshot();
    if (!isRegisteredSurface(surfaceId) || isInstanceSurface(surfaceId)) return;
    const from = zoneOfSurface(current, surfaceId);
    if (from === to) {
      this.activateSurface(surfaceId);
      return;
    }
    const placement = { ...current.placement };
    const panel = getSidebarPanels().find((p) => p.id === surfaceId);
    const defaultZone = panel ? panelDefaultZone(panel) : to;
    if (to === defaultZone) delete placement[surfaceId];
    else placement[surfaceId] = to;

    let next: SurfaceZonesState = { ...current, placement };
    const fromView = next.zones[from];
    if (fromView.isOpen && fromView.activeSurface === surfaceId) {
      next = withZone(next, from, { isOpen: false, expanded: false });
    }
    const toView = next.zones[to];
    next = withZone(next, to, {
      isOpen: true,
      expanded: toView.isOpen ? toView.expanded : false,
      activeSurface: surfaceId,
    });
    this.#commit(settle(next));
  };

  /**
   * Drops a surface from the layout (design D3): its placement and every zone
   * view naming it go, and the settled state commits — a zone showing it
   * closes rather than falling forward to a surface the user did not ask for.
   * The caller has already made the id unknown to the registry (parking it on
   * the left rail), so the settle keeps it out of the zones; the model never
   * learns what a rail is. Its remembered size stays, so a returning panel
   * reopens at the width it had.
   */
  evictSurface = (surfaceId: string): void => {
    const current = this.getSnapshot();
    const placement = { ...current.placement };
    delete placement[surfaceId];
    let next: SurfaceZonesState = { ...current, placement };
    for (const zone of SURFACE_ZONES) {
      if (next.zones[zone].activeSurface !== surfaceId) continue;
      next = withZone(next, zone, { ...CLOSED_ZONE_VIEW });
    }
    this.#commit(settle(next));
  };

  // ─── Tab actions (design D1: order and active-ness are stored facts) ───────────

  /**
   * Opens an instance of a multi-instance surface — a file, a diff, a terminal
   * session — in a home (the surface default when none is given), appending
   * it to that host's tab order and making it the host's active tab. Reopening
   * an existing instance focuses it rather than duplicating it (file-explorer:
   * "Reopening focuses existing tab").
   */
  openSurface = (
    surfaceId: InstanceSurfaceId,
    instanceId: string,
    options?: { home?: PaneHost },
  ): void => {
    const current = this.getSnapshot();
    if (hostOfTab(current, { surfaceId, id: instanceId }) !== null) {
      this.activateInstance(surfaceId, instanceId);
      return;
    }
    const home =
      options?.home ?? defaultInstanceHome(current.placement[surfaceId]);
    const tab: HostTab = {
      surfaceId,
      id: instanceId,
      lastActive: this.#nextActive(),
    };
    let next = withTabs(current, home, [...current.tabs[home], tab]);
    next = withActiveTab(next, home, { surfaceId, id: instanceId });
    if (home !== "center" && home !== "float") {
      const view = current.zones[home];
      next = withZone(next, home, {
        isOpen: true,
        expanded: view.isOpen ? view.expanded : false,
        activeSurface: surfaceId,
      });
    }
    this.#commit(settle(next));
  };

  /**
   * Shows a tab in its home: touches its activity stamp (so the rail's reopen
   * rule follows it), makes it the host's active tab, and opens the home zone
   * on its surface when the tab lives in a zone.
   */
  activateInstance = (
    surfaceId: InstanceSurfaceId,
    instanceId: string,
  ): void => {
    const current = this.getSnapshot();
    const host = hostOfTab(current, { surfaceId, id: instanceId });
    if (host === null) return;
    let next = withTabs(
      current,
      host,
      current.tabs[host].map((tab) =>
        sameTab(tab, { surfaceId, id: instanceId })
          ? { ...tab, lastActive: this.#nextActive() }
          : tab,
      ),
    );
    next = withActiveTab(next, host, { surfaceId, id: instanceId });
    if (host !== "center" && host !== "float") {
      const view = current.zones[host];
      next = withZone(next, host, {
        isOpen: true,
        expanded: view.isOpen ? view.expanded : false,
        activeSurface: surfaceId,
      });
    }
    this.#commit(settle(next));
  };

  /**
   * Moves a tab to another host (strip drag-out, tab context menu): it leaves
   * its list, joins the target's order at the end, and the target shows it.
   * The source keeps showing a tab — its pointer falls to a neighbor — and a
   * zone left with no tabs falls forward or closes like a moved panel surface.
   */
  homeInstance = (
    surfaceId: InstanceSurfaceId,
    instanceId: string,
    to: PaneHost,
  ): void => {
    const current = this.getSnapshot();
    const ref: TabRef = { surfaceId, id: instanceId };
    const from = hostOfTab(current, ref);
    if (from === null) return;
    if (from === to) {
      this.activateInstance(surfaceId, instanceId);
      return;
    }
    const list = current.tabs[from];
    const index = list.findIndex((tab) => sameTab(tab, ref));
    const remaining = list.filter((tab) => !sameTab(tab, ref));
    let next = withTabs(current, from, remaining);
    if (
      current.activeTab[from] !== null &&
      sameTab(current.activeTab[from]!, ref)
    ) {
      next = withActiveTab(next, from, fallToNeighbor(remaining, index));
    }
    next = withTabs(next, to, [
      ...next.tabs[to],
      { ...list[index], lastActive: this.#nextActive() },
    ]);
    next = withActiveTab(next, to, ref);
    if (to !== "center" && to !== "float") {
      const view = current.zones[to];
      next = withZone(next, to, {
        isOpen: true,
        expanded: view.isOpen ? view.expanded : false,
        activeSurface: surfaceId,
      });
    }
    this.#commit(settle(next));
  };

  /**
   * Closes a tab: it leaves its host's list, and the host falls to a neighbor
   * tab — or, with none left, the zone falls forward or closes (the settle
   * rule) and the center simply empties.
   */
  closeInstance = (surfaceId: InstanceSurfaceId, instanceId: string): void => {
    const current = this.getSnapshot();
    const ref: TabRef = { surfaceId, id: instanceId };
    const host = hostOfTab(current, ref);
    if (host === null) return;
    const list = current.tabs[host];
    const index = list.findIndex((tab) => sameTab(tab, ref));
    const remaining = list.filter((tab) => !sameTab(tab, ref));
    let next = withTabs(current, host, remaining);
    if (
      current.activeTab[host] !== null &&
      sameTab(current.activeTab[host]!, ref)
    ) {
      next = withActiveTab(next, host, fallToNeighbor(remaining, index));
    }
    this.#commit(settle(next));
  };

  /**
   * The rail-icon and context-menu form of moving a multi-instance surface:
   * the surface's most recently active tab homes in the target zone. A zone
   * already showing that surface keeps one visible, the rest as tabs.
   */
  moveInstanceSurfaceToZone = (
    surfaceId: InstanceSurfaceId,
    to: SurfaceZone,
  ): void => {
    const current = this.getSnapshot();
    const target = mostRecentTab([...tabsOfSurface(current, surfaceId)]);
    if (target === null) return;
    this.homeInstance(surfaceId, target.id, to);
  };

  /** Reorders a host's tab strip (drag a tab to a new position), across surfaces. */
  reorderTabs = (host: PaneHost, activeId: string, overId: string): void => {
    const current = this.getSnapshot();
    const list = [...current.tabs[host]];
    const from = list.findIndex((tab) => tabKey(tab) === activeId);
    const to = list.findIndex((tab) => tabKey(tab) === overId);
    if (from < 0 || to < 0 || from === to) return;
    const [moved] = list.splice(from, 1);
    list.splice(to, 0, moved);
    this.#commit(settle(withTabs(current, host, list)));
  };

  /** Remembers a surface's size, restoring when that surface returns. */
  setSurfaceSize = (surfaceId: string, size: SurfaceSize): void => {
    const current = this.getSnapshot();
    if (!isRegisteredSurface(surfaceId)) return;
    const next: SurfaceSize = { ...current.sizes[surfaceId] };
    for (const axis of ["width", "height"] as const) {
      const value = size[axis];
      if (typeof value === "number" && Number.isFinite(value) && value > 0) {
        next[axis] = Math.round(value);
      }
    }
    if (next.width === undefined && next.height === undefined) return;
    this.#commit(
      settle({ ...current, sizes: { ...current.sizes, [surfaceId]: next } }),
    );
  };

  /** Remembers a host's size while it shows tabs; switching tabs never resizes. */
  setHostSize = (zone: SurfaceZone, size: SurfaceSize): void => {
    const current = this.getSnapshot();
    const next: SurfaceSize = { ...current.hostSizes[zone] };
    for (const axis of ["width", "height"] as const) {
      const value = size[axis];
      if (typeof value === "number" && Number.isFinite(value) && value > 0) {
        next[axis] = Math.round(value);
      }
    }
    if (next.width === undefined && next.height === undefined) return;
    this.#commit(
      settle({
        ...current,
        hostSizes: { ...current.hostSizes, [zone]: next },
      }),
    );
  };

  /**
   * Expands a zone over the work area (its layout seat stays held by a spacer)
   * or returns it to the layout. Only an open zone can expand.
   */
  toggleZoneExpanded = (zone: SurfaceZone): void => {
    const current = this.getSnapshot();
    const view = current.zones[zone];
    if (!isZoneOpen(current, zone)) return;
    this.#commit(settle(withZone(current, zone, { expanded: !view.expanded })));
  };
}
