import {
  getSurfaceZonesState,
  subscribeSurfaceZones,
} from "../dock/controller/SurfaceZonesController";
import { lspSessionManager } from "../lsp/lspSessionManager";
import type { LspStatusBarEntry } from "../lsp/sessionManager";
import { lspCatalogModel } from "./LspCatalogModel";
import { followedEditorOfZones } from "./LspStatusModel";

/**
 * Model — the dock status bar's extension items (vscode.window.createStatusBarItem).
 * Derived from the followed editor tab: the catalog's serving preset names the
 * session, and the session manager holds the items its extensions published.
 *
 * Imports nothing from React. Observation is lazy, like LspStatusModel: the
 * sources are subscribed on the first listener and released with the last.
 */

export interface ExtStatusBarSnapshot {
  /** The serving preset and followed path — the address of item activation. */
  presetId: string | null;
  path: string | null;
  entries: readonly LspStatusBarEntry[];
}

const EMPTY: ExtStatusBarSnapshot = {
  presetId: null,
  path: null,
  entries: [],
};

function sameEntries(
  a: readonly LspStatusBarEntry[],
  b: readonly LspStatusBarEntry[],
): boolean {
  if (a.length !== b.length) return false;
  return a.every((entry, index) => entry === b[index]);
}

function sameSnapshot(
  a: ExtStatusBarSnapshot,
  b: ExtStatusBarSnapshot,
): boolean {
  return (
    a.presetId === b.presetId &&
    a.path === b.path &&
    sameEntries(a.entries, b.entries)
  );
}

export class ExtStatusBarModel {
  private readonly listeners = new Set<() => void>();
  private snapshot: ExtStatusBarSnapshot = EMPTY;
  private unsubscribers: Array<() => void> | null = null;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    if (this.unsubscribers === null) this.observe();
    return () => {
      this.listeners.delete(listener);
      if (this.listeners.size === 0) this.unobserve();
    };
  };

  getSnapshot = (): ExtStatusBarSnapshot => {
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
    if (sameSnapshot(this.snapshot, next)) return;
    this.snapshot = next;
    for (const listener of [...this.listeners]) listener();
  }

  private derive(): ExtStatusBarSnapshot {
    const path = followedEditorOfZones(getSurfaceZonesState());
    if (path === null) return EMPTY;
    const serving = lspCatalogModel.lookup(path);
    if (serving === null) return EMPTY;
    const entries = lspSessionManager.statusBarEntriesFor(
      serving.presetId,
      path,
    );
    if (entries.length === 0) return EMPTY;
    return { presetId: serving.presetId, path, entries };
  }
}

/** The app-wide extension status model; the bar's controller subscribes it. */
export const extStatusBarModel = new ExtStatusBarModel();

/** Test seam: return the singleton to its unobserved empty state. */
export function __resetExtStatusBarForTests(): void {
  extStatusBarModel.dispose();
}
