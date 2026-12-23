import {
  getSurfaceZonesState,
  subscribeSurfaceZones,
} from "../dock/controller/SurfaceZonesController";
import { lspSessionManager } from "../lsp/lspSessionManager";
import type { LspTreeView } from "../lsp/sessionManager";
import { lspCatalogModel } from "./LspCatalogModel";
import { followedEditorOfZones } from "./LspStatusModel";

/**
 * Model — the tree views of the followed editor's session
 * (`vscode.window.createTreeView`). Derived like ExtStatusBarModel: the
 * catalog's serving preset names the session, and the session manager holds
 * the views its extensions registered. The views' items are not here — the
 * panel pulls them from the extension host through the manager.
 *
 * Imports nothing from React. Observation is lazy: the sources are subscribed
 * on the first listener and released with the last.
 */

export interface ExtTreeViewSnapshot {
  /** The serving preset and followed path — the address of every report. */
  presetId: string | null;
  path: string | null;
  views: readonly LspTreeView[];
}

const EMPTY: ExtTreeViewSnapshot = {
  presetId: null,
  path: null,
  views: [],
};

function sameViews(
  a: readonly LspTreeView[],
  b: readonly LspTreeView[],
): boolean {
  if (a.length !== b.length) return false;
  return a.every((view, index) => view === b[index]);
}

function sameSnapshot(a: ExtTreeViewSnapshot, b: ExtTreeViewSnapshot): boolean {
  return (
    a.presetId === b.presetId &&
    a.path === b.path &&
    sameViews(a.views, b.views)
  );
}

export class ExtTreeViewModel {
  private readonly listeners = new Set<() => void>();
  private snapshot: ExtTreeViewSnapshot = EMPTY;
  private unsubscribers: Array<() => void> | null = null;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    if (this.unsubscribers === null) this.observe();
    return () => {
      this.listeners.delete(listener);
      if (this.listeners.size === 0) this.unobserve();
    };
  };

  getSnapshot = (): ExtTreeViewSnapshot => {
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

  private derive(): ExtTreeViewSnapshot {
    const path = followedEditorOfZones(getSurfaceZonesState());
    if (path === null) return EMPTY;
    const serving = lspCatalogModel.lookup(path);
    if (serving === null) return EMPTY;
    const views = lspSessionManager.treeViewsFor(serving.presetId, path);
    if (views.length === 0) return EMPTY;
    return { presetId: serving.presetId, path, views };
  }
}

/** The app-wide extension tree view model; the panel's controller subscribes. */
export const extTreeViewModel = new ExtTreeViewModel();

/** Test seam: return the singleton to its unobserved empty state. */
export function __resetExtTreeViewsForTests(): void {
  extTreeViewModel.dispose();
}
