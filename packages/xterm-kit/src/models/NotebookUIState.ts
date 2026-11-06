/**
 * NotebookUIState — view-local notebook UI state shared across views.
 *
 * Why it is a separate store and NOT part of NotebookSnapshot:
 *  - tab selection / block collapse are disposable view state (UIUX.md
 *    §2.4: collapse "is view-local and never persisted"); putting them in
 *    the document snapshot would bump runHistoryVersion and force a save on
 *    every tab click (NotebookPersistence force-saves on history changes);
 *  - the outline rail and the tab strip must agree on "which run is open",
 *    so the state has to live outside a single component;
 *  - it still lives outside React, following the house MVC rule (one
 *    useSyncExternalStore bridge, cached snapshot identity).
 */
export interface NotebookUIStateSnapshot {
  version: number;
  /** Explicit user tab choice per chat cell (absent = follow the newest run). */
  selectedRunByCell: Record<string, string>;
  /** Collapsed output block per chat cell (UIUX.md §2.4 collapse). */
  collapsedByCell: Record<string, boolean>;
}

const EMPTY: NotebookUIStateSnapshot = {
  version: 0,
  selectedRunByCell: {},
  collapsedByCell: {},
};

export class NotebookUIState {
  #state: NotebookUIStateSnapshot = EMPTY;
  #listeners = new Set<() => void>();

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  };

  /** Cached reference; identity changes only on a real change. */
  getSnapshot = (): NotebookUIStateSnapshot => this.#state;

  #emit(patch: Partial<Omit<NotebookUIStateSnapshot, "version">>): void {
    const next: NotebookUIStateSnapshot = {
      ...this.#state,
      ...patch,
      version: this.#state.version + 1,
    };
    this.#state = next;
    for (const listener of [...this.#listeners]) listener();
  }

  /** Select a run tab explicitly; `undefined` restores "follow newest". */
  selectRun(cellId: string, runId: string | undefined): void {
    const current = this.#state.selectedRunByCell;
    if (runId === undefined) {
      if (current[cellId] === undefined) return;
      const next = { ...current };
      delete next[cellId];
      this.#emit({ selectedRunByCell: next });
      return;
    }
    if (current[cellId] === runId) return;
    this.#emit({ selectedRunByCell: { ...current, [cellId]: runId } });
  }

  /** Clear a deleted run's selection so the strip falls back to a neighbour. */
  forgetRun(cellId: string, runId: string): void {
    if (this.#state.selectedRunByCell[cellId] !== runId) return;
    this.selectRun(cellId, undefined);
  }

  setCollapsed(cellId: string, collapsed: boolean): void {
    const current = this.#state.collapsedByCell;
    if ((current[cellId] ?? false) === collapsed) return;
    const next = { ...current };
    if (collapsed) next[cellId] = true;
    else delete next[cellId];
    this.#emit({ collapsedByCell: next });
  }

  isCollapsed(cellId: string): boolean {
    return this.#state.collapsedByCell[cellId] === true;
  }

  /** Drop all UI state (document close/hydrate) — nothing here is durable. */
  reset(): void {
    if (this.#state.version === 0) return;
    this.#emit({ selectedRunByCell: {}, collapsedByCell: {} });
  }
}
