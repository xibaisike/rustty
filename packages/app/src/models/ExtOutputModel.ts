import {
  getSurfaceZonesState,
  subscribeSurfaceZones,
} from "../dock/controller/SurfaceZonesController";
import { lspSessionManager } from "../lsp/lspSessionManager";
import type {
  LspOutputChannel,
  LspOutputClosed,
  LspOutputReveal,
} from "../lsp/sessionManager";
import { lspCatalogModel } from "./LspCatalogModel";
import { followedEditorOfZones } from "./LspStatusModel";

/**
 * Model — the output channels of the followed editor's session
 * (`vscode.window.createOutputChannel`). Derived like ExtStatusBarModel: the
 * catalog's serving preset names the session, and the session manager holds
 * what its extensions wrote.
 *
 * Imports nothing from React. Observation is lazy: the sources are subscribed
 * on the first listener and released with the last.
 */

export interface ExtOutputSnapshot {
  /** The serving preset and followed path — the address of a clear. */
  presetId: string | null;
  path: string | null;
  channels: readonly LspOutputChannel[];
  /** The channel an extension last asked to show, if any. */
  reveal: LspOutputReveal | null;
  /** The channel an extension last hid, if any. */
  closed: LspOutputClosed | null;
}

const EMPTY: ExtOutputSnapshot = {
  presetId: null,
  path: null,
  channels: [],
  reveal: null,
  closed: null,
};

function sameChannels(
  a: readonly LspOutputChannel[],
  b: readonly LspOutputChannel[],
): boolean {
  if (a.length !== b.length) return false;
  return a.every((channel, index) => channel === b[index]);
}

function sameSnapshot(a: ExtOutputSnapshot, b: ExtOutputSnapshot): boolean {
  return (
    a.presetId === b.presetId &&
    a.path === b.path &&
    a.reveal === b.reveal &&
    a.closed === b.closed &&
    sameChannels(a.channels, b.channels)
  );
}

export class ExtOutputModel {
  private readonly listeners = new Set<() => void>();
  private snapshot: ExtOutputSnapshot = EMPTY;
  private unsubscribers: Array<() => void> | null = null;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    if (this.unsubscribers === null) this.observe();
    return () => {
      this.listeners.delete(listener);
      if (this.listeners.size === 0) this.unobserve();
    };
  };

  getSnapshot = (): ExtOutputSnapshot => {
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

  private derive(): ExtOutputSnapshot {
    const path = followedEditorOfZones(getSurfaceZonesState());
    if (path === null) return EMPTY;
    const serving = lspCatalogModel.lookup(path);
    if (serving === null) return EMPTY;
    const channels = lspSessionManager.outputChannelsFor(
      serving.presetId,
      path,
    );
    if (channels.length === 0) return EMPTY;
    return {
      presetId: serving.presetId,
      path,
      channels,
      reveal: lspSessionManager.outputRevealFor(serving.presetId, path),
      closed: lspSessionManager.outputClosedFor(serving.presetId, path),
    };
  }
}

/** The app-wide extension output model; the panel's controller subscribes it. */
export const extOutputModel = new ExtOutputModel();

/** Test seam: return the singleton to its unobserved empty state. */
export function __resetExtOutputForTests(): void {
  extOutputModel.dispose();
}
