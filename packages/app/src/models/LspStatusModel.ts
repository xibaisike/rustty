import {
  getSurfaceZonesState,
  subscribeSurfaceZones,
} from "../dock/controller/SurfaceZonesController";
import type { SurfaceZonesState } from "../dock/models/SurfaceZonesModel";
import { EDITOR_SURFACE_ID } from "../dock/surface/surfaceInstances";
import { PANE_HOSTS } from "../dock/zone/zoneHosts";
import { lspSessionManager } from "../lsp/lspSessionManager";
import type {
  LspSessionLogEntry,
  LspSessionPhase,
} from "../lsp/sessionManager";
import { subscribeLspEnablement } from "../settings/lspEnablement";
import type { LspInstallHint } from "../utils/lspApi";
import { lspCatalogModel } from "./LspCatalogModel";

/**
 * Model — the dock status bar's LSP item state (change add-dock-status-bar,
 * design D4/D9). Derived, never fetched: the followed editor tab, the catalog
 * lookup, and the session manager's view of that file's session compose into
 * one snapshot, and the stopped set is already folded into the session's phase.
 *
 * Imports nothing from React. Observation is lazy — the sources are subscribed
 * on the first listener and released with the last, so importing this module
 * stays side-effect free and an unmounted bar costs nothing.
 */

export type LspStatusState =
  /** No editor tab, or nothing in the catalog claims the file: render nothing. */
  | "none"
  | "not-installed"
  | "disabled"
  | "connecting"
  | "ready"
  | "dead"
  | "stopped";

export interface LspStatusSnapshot {
  state: LspStatusState;
  /** The followed editor tab's workspace-relative path; null when none. */
  path: string | null;
  /** The catalog entry the item names; null in the empty state. */
  presetId: string | null;
  serverName: string | null;
  /** The entry's install hint, carried only while its command is missing. */
  install: LspInstallHint | null;
  /** The session's workspace root — the address of restart, stop, and start. */
  root: string | null;
  /** Why a replacement could not start, when the manager reported one. */
  failure: string | null;
  log: readonly LspSessionLogEntry[];
}

const EMPTY: LspStatusSnapshot = {
  state: "none",
  path: null,
  presetId: null,
  serverName: null,
  install: null,
  root: null,
  failure: null,
  log: [],
};

/**
 * The editor tab the user activated most recently, across every pane host —
 * the same newest-stamp rule the active-session sync uses for terminals. A tab
 * whose pane a panel currently replaces keeps its stamp, and activating a
 * terminal, diff, or panel afterwards never moves the item.
 */
export function followedEditorOfZones(state: SurfaceZonesState): string | null {
  let newest: { id: string; lastActive: number } | null = null;
  for (const host of PANE_HOSTS) {
    for (const tab of state.tabs[host]) {
      if (tab.surfaceId !== EDITOR_SURFACE_ID) continue;
      if (newest === null || tab.lastActive > newest.lastActive) {
        newest = { id: tab.id, lastActive: tab.lastActive };
      }
    }
  }
  return newest?.id ?? null;
}

function stateOfPhase(phase: LspSessionPhase): LspStatusState {
  switch (phase) {
    case "ready":
      return "ready";
    case "dead":
      return "dead";
    case "stopped":
      return "stopped";
    default:
      // `connecting` and `initializing` are one state to the user: the server
      // is on its way up and the editor is not bound yet.
      return "connecting";
  }
}

function sameStatus(a: LspStatusSnapshot, b: LspStatusSnapshot): boolean {
  return (
    a.state === b.state &&
    a.path === b.path &&
    a.presetId === b.presetId &&
    a.serverName === b.serverName &&
    a.install === b.install &&
    a.root === b.root &&
    a.failure === b.failure &&
    a.log === b.log
  );
}

export class LspStatusModel {
  private readonly listeners = new Set<() => void>();
  private snapshot: LspStatusSnapshot = EMPTY;
  private unsubscribers: Array<() => void> | null = null;

  // Arrow class properties: bound, and identical across renders.
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    if (this.unsubscribers === null) this.observe();
    return () => {
      this.listeners.delete(listener);
      if (this.listeners.size === 0) this.unobserve();
    };
  };

  // Returns the cached reference — same object until the derived state changes.
  getSnapshot = (): LspStatusSnapshot => {
    // Before the first subscription there is nothing to keep the snapshot
    // fresh, so derive on read; with no listeners this notifies nobody.
    if (this.unsubscribers === null) this.refresh();
    return this.snapshot;
  };

  /** Test seam: drop the sources and return to the empty state. */
  dispose(): void {
    this.unobserve();
    this.listeners.clear();
    this.snapshot = EMPTY;
  }

  private observe(): void {
    this.unsubscribers = [
      subscribeSurfaceZones(() => this.refresh()),
      lspCatalogModel.subscribe(() => this.refresh()),
      subscribeLspEnablement(() => this.refresh()),
      lspSessionManager.subscribeSessions(() => this.refresh()),
    ];
    this.refresh();
  }

  private unobserve(): void {
    for (const unsubscribe of this.unsubscribers ?? []) unsubscribe();
    this.unsubscribers = null;
  }

  private refresh(): void {
    const next = this.derive();
    if (sameStatus(this.snapshot, next)) return;
    this.snapshot = next;
    for (const listener of [...this.listeners]) listener();
  }

  private derive(): LspStatusSnapshot {
    const path = followedEditorOfZones(getSurfaceZonesState());
    if (path === null) return EMPTY;
    // Exactly the editor's resolution: the first claimant that can serve. With
    // none, the first claimant still names the server so the item can say why
    // it is not running instead of disappearing.
    const serving = lspCatalogModel.lookup(path);
    const claim = serving ?? lspCatalogModel.claim(path);
    if (claim === null) return { ...EMPTY, path };
    const named = {
      path,
      presetId: claim.presetId,
      serverName: claim.server.name,
      install: null,
      root: null,
      failure: null,
      log: EMPTY.log,
    };
    if (serving === null) {
      return claim.server.detected === null
        ? {
            ...named,
            state: "not-installed",
            install: claim.server.install,
          }
        : { ...named, state: "disabled" };
    }
    const session = lspSessionManager.sessionForDocument(claim.presetId, path);
    // An eligible file with no session yet is attaching: the editor's acquire
    // effect runs after this render.
    if (session === null) return { ...named, state: "connecting" };
    return {
      ...named,
      state: stateOfPhase(session.phase),
      root: session.root,
      failure: session.failure,
      log: session.log,
    };
  }
}

/** The app-wide status model; the bar's controller subscribes it. */
export const lspStatusModel = new LspStatusModel();

/** Test seam: return the singleton to its unobserved empty state. */
export function __resetLspStatusForTests(): void {
  lspStatusModel.dispose();
}
