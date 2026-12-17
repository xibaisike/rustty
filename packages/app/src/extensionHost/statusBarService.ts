/**
 * The extension host's status-bar port over ttyx's status bar (change
 * add-browser-extension-host, task 6.5). Entries are held in the order the
 * dock shows them — left items first, then by descending priority — the order
 * the language session's items are published in.
 */

import type { StatusBarEntry, StatusBarPort } from "@ttyx/extension-host";

export interface ExtensionStatusBarSnapshot {
  readonly entries: readonly StatusBarEntry[];
}

export interface ExtensionStatusBarService {
  readonly port: StatusBarPort;
  subscribe(listener: () => void): () => void;
  getSnapshot(): ExtensionStatusBarSnapshot;
}

export function createExtensionStatusBarService(): ExtensionStatusBarService {
  const listeners = new Set<() => void>();
  const entries = new Map<string, StatusBarEntry>();
  let snapshot: ExtensionStatusBarSnapshot = { entries: [] };

  const publish = (): void => {
    snapshot = {
      entries: [...entries.values()].sort((a, b) => {
        if (a.alignLeft !== b.alignLeft) return a.alignLeft ? -1 : 1;
        return (b.priority ?? 0) - (a.priority ?? 0);
      }),
    };
    for (const listener of [...listeners]) listener();
  };

  return {
    port: {
      setEntry(entry) {
        entries.set(entry.entryId, entry);
        publish();
      },
      disposeEntry(entryId) {
        if (!entries.delete(entryId)) return;
        publish();
      },
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getSnapshot: () => snapshot,
  };
}
