import { createStore, type StoreApi } from "zustand/vanilla";
import {
  resolveSidebarView,
  type PersistedShellLayout,
  type PersistedSidebarState,
} from "../sidebarPersistence";
import { SURFACE_ZONES, type SurfaceZone } from "../zone/zoneHosts";

/**
 * Model — the shell chrome layout around the workspace (design D1/D2/D3):
 * the session sidebar's open state and committed width, the right rail's
 * user composition (saved order + hidden set), the rail hover-preview user
 * setting, the floating zone's visibility, the narrow-viewport overlay (which
 * host it shows, and which host the user touched most recently), and the digit
 * chord's hold-to-reveal timing that drives the rail's order-number reveal.
 *
 * Plain class, no React import, no IO: the persisted profile is injected as
 * a `ShellLayoutDataSource` at the composition root
 * (`controller/ShellLayoutController`), so the model stays unit-testable
 * with a stub. Notification plumbing is a zustand vanilla store: every
 * mutation shallow-merges its patch into the state and zustand notifies
 * subscribers with a new state object, so the controller's `useStore` only
 * sees real changes.
 */

/** What the narrow-viewport overlay may host: the session sidebar or one zone. */
export type OverlayHost =
  { kind: "left" } | { kind: "zone"; zone: SurfaceZone };

export interface ShellLayoutSnapshot {
  /** The session sidebar (left column) is open, at this committed width. */
  sidebarOpen: boolean;
  sidebarWidth: number;
  /** The left-rail panel the sidebar hosts; null until one is chosen. */
  leftPanel: string | null;
  /** The right rail's user composition: saved order + hidden panel ids. */
  railOrder: string[];
  railHidden: string[];
  /** The rail's hover-preview user setting (persisted; on by default). */
  railPeekEnabled: boolean;
  /** The floating zone card's visibility (persisted; on by default). While
   * off, the card collapses and its tabs wait in the bottom bar. */
  floatZoneVisible: boolean;
  /** Viewport under 600px: the shell switches to hamburger + overlay. */
  isNarrow: boolean;
  /** The narrow overlay's visibility and the host it shows. */
  overlayOpen: boolean;
  overlayHost: OverlayHost | null;
}

/**
 * The model's injected data source: the persistence module owns localStorage
 * (with the legacy read-time migrations); the model itself never touches
 * storage, so it stays unit-testable with a stub.
 */
export interface ShellLayoutDataSource {
  /** Hydrate at construction: the saved profile, legacy fields included. */
  load(): PersistedSidebarState;
  /** Persist the stored slice after a mutation. */
  save(state: PersistedShellLayout): void;
}

export interface ShellLayoutInit extends ShellLayoutDataSource {
  /** The initial viewport fact (`window.innerWidth < 600`), read by the controller. */
  narrow: boolean;
}

export class ShellLayoutModel {
  /** The zustand vanilla store: the state plus its notification plumbing. */
  readonly store: StoreApi<ShellLayoutSnapshot>;

  readonly #source: ShellLayoutDataSource;

  // The host the user interacted with most recently (the sidebar toggle, a
  // rail icon, a chord): the narrow overlay's hamburger opens on it. An
  // event-time fact — read at click time, never rendered — so it stays out
  // of the snapshot and never costs a render.
  #lastTouchedHost: OverlayHost = { kind: "left" };

  constructor(init: ShellLayoutInit) {
    this.#source = init;
    // The sidebar's open state and width resolve from the persisted profile
    // (with the legacy `left`-id migration); the rail composition and the
    // hover-preview setting join the same stored key.
    const saved = init.load();
    const sidebar = resolveSidebarView(saved);
    this.store = createStore<ShellLayoutSnapshot>(() => ({
      sidebarOpen: sidebar.open,
      sidebarWidth: sidebar.width,
      leftPanel: saved.leftPanel ?? null,
      railOrder: [...(saved.rightOrder ?? [])],
      railHidden: [...(saved.rightHidden ?? [])],
      railPeekEnabled: saved.railPeek ?? true,
      floatZoneVisible: saved.floatVisible ?? true,
      isNarrow: init.narrow,
      overlayOpen: false,
      overlayHost: null,
    }));
  }

  // zustand's setState shallow-merges the patch and notifies subscribers
  // with the new state object — the exact semantics of the hand-rolled
  // #emit this replaces.
  #emit(patch: Partial<ShellLayoutSnapshot>): void {
    this.store.setState(patch);
  }

  // The stored slice writes back after a mutation — and only after a
  // mutation, never at construction: the zone store's one-way seed reads
  // the legacy `right` id from the same key, and this model is constructed
  // before that first read, so an eager write-back could erase the seed
  // before it is read. Every mutation path runs after it.
  #persist(): void {
    const state = this.store.getState();
    this.#source.save({
      leftOpen: state.sidebarOpen,
      leftWidth: state.sidebarWidth,
      leftPanel: state.leftPanel ?? undefined,
      rightOrder: state.railOrder,
      rightHidden: state.railHidden,
      railPeek: state.railPeekEnabled,
      floatVisible: state.floatZoneVisible,
    });
  }

  setSidebarOpen = (open: boolean): void => {
    if (this.store.getState().sidebarOpen === open) return; // no-op avoids a pointless render
    this.#emit({ sidebarOpen: open });
    this.#persist();
  };

  setSidebarWidth = (width: number): void => {
    if (this.store.getState().sidebarWidth === width) return;
    this.#emit({ sidebarWidth: width });
    this.#persist();
  };

  toggleSidebar = (): void => {
    this.#emit({ sidebarOpen: !this.store.getState().sidebarOpen });
    this.#persist();
  };

  /** The left rail's active panel (the switcher, a panel request). */
  setLeftPanel = (id: string): void => {
    if (this.store.getState().leftPanel === id) return;
    this.#emit({ leftPanel: id });
    this.#persist();
  };

  /** The rail's saved order (reorder drag, configure dialog). */
  setRailOrder = (order: string[]): void => {
    this.#emit({ railOrder: order });
    this.#persist();
  };

  /** The rail's hidden set (configure dialog); the fall-forward rule for a
   * zone that just lost its active surface is the controller's cross-model
   * job, not the model's. */
  setRailHidden = (hidden: string[]): void => {
    this.#emit({ railHidden: hidden });
    this.#persist();
  };

  setRailPeekEnabled = (enabled: boolean): void => {
    if (this.store.getState().railPeekEnabled === enabled) return;
    this.#emit({ railPeekEnabled: enabled });
    this.#persist();
  };

  setFloatZoneVisible = (visible: boolean): void => {
    if (this.store.getState().floatZoneVisible === visible) return;
    this.#emit({ floatZoneVisible: visible });
    this.#persist();
  };

  /** The viewport crossed the narrow breakpoint; going wide dismisses the overlay. */
  setNarrow = (narrow: boolean): void => {
    if (this.store.getState().isNarrow === narrow) return;
    this.#emit(
      narrow ? { isNarrow: true } : { isNarrow: false, overlayOpen: false },
    );
  };

  /** The narrow overlay opens on a resolved host. */
  openOverlay = (host: OverlayHost): void => {
    this.#emit({ overlayHost: host, overlayOpen: true });
  };

  closeOverlay = (): void => {
    if (!this.store.getState().overlayOpen) return;
    this.#emit({ overlayOpen: false });
  };

  /** Record a user interaction with a host (see #lastTouchedHost). */
  touchHost = (host: OverlayHost): void => {
    this.#lastTouchedHost = host;
  };

  /** The host the user touched most recently (event-time read). */
  lastTouchedHost = (): OverlayHost => this.#lastTouchedHost;

  /**
   * Which host the narrow overlay shows: the preferred one while it still
   * has something to show (the sidebar open, the zone holding an active
   * surface), else the session sidebar, else the first zone with an active
   * surface. The zone liveness read is handed in by the controller — the
   * zones live in the zone model, and reading across models is the
   * controller's composition job.
   */
  resolveOverlayHost = (
    preferred: OverlayHost,
    zoneActive: (zone: SurfaceZone) => string | null,
  ): OverlayHost | null => {
    const { sidebarOpen } = this.store.getState();
    if (
      preferred.kind === "left"
        ? sidebarOpen
        : zoneActive(preferred.zone) !== null
    ) {
      return preferred;
    }
    if (sidebarOpen) return { kind: "left" };
    for (const zone of SURFACE_ZONES) {
      if (zoneActive(zone) !== null) return { kind: "zone", zone };
    }
    return null;
  };
}
