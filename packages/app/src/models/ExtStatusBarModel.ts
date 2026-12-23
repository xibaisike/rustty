import type { StatusBarColor, StatusBarEntry } from "@ttyx/extension-host";
import {
  getSurfaceZonesState,
  subscribeSurfaceZones,
} from "../dock/controller/SurfaceZonesController";
import { appExtensionHosts } from "../extensionHost/appHosts";
import { lspSessionManager } from "../lsp/lspSessionManager";
import type {
  LspStatusBarCommand,
  LspStatusBarEntry,
  LspStatusBarTooltip,
} from "../lsp/sessionManager";
import { lspCatalogModel } from "./LspCatalogModel";
import { followedEditorOfZones } from "./LspStatusModel";

/**
 * Model — the dock status bar's extension items (vscode.window.createStatusBarItem).
 * Derived from two sources: the followed editor tab's language session, whose
 * catalog preset names the session and whose entries its extensions published,
 * and the app's own extension hosts, whose entries are global to the window.
 *
 * Imports nothing from React. Observation is lazy, like LspStatusModel: the
 * sources are subscribed on the first listener and released with the last.
 */

export interface ExtStatusBarEntry {
  /** Where activation runs and where the entry was published. */
  readonly source: "lsp" | "host";
  /** The entry's identity in the bar, unique across both sources. */
  readonly key: string;
  readonly entryId: number | string;
  readonly extensionId?: string;
  readonly name?: string;
  readonly text: string;
  readonly tooltip: LspStatusBarTooltip | null;
  readonly command: LspStatusBarCommand | null;
  readonly color?: string;
  readonly backgroundColor?: string;
  readonly alignment: "left" | "right";
  readonly priority: number;
}

export interface ExtStatusBarSnapshot {
  /** The serving preset and followed path — the address of LSP activation. */
  presetId: string | null;
  path: string | null;
  entries: readonly ExtStatusBarEntry[];
}

const EMPTY: ExtStatusBarSnapshot = {
  presetId: null,
  path: null,
  entries: [],
};

function sameEntries(
  a: readonly ExtStatusBarEntry[],
  b: readonly ExtStatusBarEntry[],
): boolean {
  if (a.length !== b.length) return false;
  return a.every((entry, index) => {
    const other = b[index];
    return (
      entry.key === other.key &&
      entry.source === other.source &&
      entry.entryId === other.entryId &&
      entry.extensionId === other.extensionId &&
      entry.name === other.name &&
      entry.text === other.text &&
      entry.tooltip === other.tooltip &&
      entry.command === other.command &&
      entry.color === other.color &&
      entry.backgroundColor === other.backgroundColor &&
      entry.alignment === other.alignment &&
      entry.priority === other.priority
    );
  });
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

const colorText = (color: StatusBarColor | null): string | undefined =>
  color === null ? undefined : color.kind === "theme" ? color.id : color.value;

function lspEntry(entry: LspStatusBarEntry): ExtStatusBarEntry {
  return {
    ...entry,
    source: "lsp",
    key: String(entry.entryId),
  };
}

function hostEntry(entry: StatusBarEntry): ExtStatusBarEntry {
  return {
    source: "host",
    key: `host:${entry.entryId}`,
    entryId: entry.entryId,
    extensionId: entry.extensionId ?? undefined,
    name: entry.name,
    text: entry.text,
    tooltip: entry.tooltip,
    command: entry.command,
    color: colorText(entry.color),
    backgroundColor: colorText(entry.backgroundColor),
    alignment: entry.alignLeft ? "left" : "right",
    priority: entry.priority ?? 0,
  };
}

function displayOrder(a: ExtStatusBarEntry, b: ExtStatusBarEntry): number {
  if (a.alignment !== b.alignment) return a.alignment === "left" ? -1 : 1;
  return b.priority - a.priority;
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
      appExtensionHosts().statusBar.subscribe(() => this.refresh()),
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
    const serving = path === null ? null : lspCatalogModel.lookup(path);
    const lsp =
      serving === null || path === null
        ? []
        : lspSessionManager
            .statusBarEntriesFor(serving.presetId, path)
            .map(lspEntry);
    const host = appExtensionHosts()
      .statusBar.getSnapshot()
      .entries.map(hostEntry);
    const entries = [...lsp, ...host].sort(displayOrder);
    if (entries.length === 0) return EMPTY;
    return {
      presetId: serving?.presetId ?? null,
      path,
      entries,
    };
  }
}

/** The app-wide extension status model; the bar's controller subscribes it. */
export const extStatusBarModel = new ExtStatusBarModel();

/** Test seam: return the singleton to its unobserved empty state. */
export function __resetExtStatusBarForTests(): void {
  extStatusBarModel.dispose();
}
