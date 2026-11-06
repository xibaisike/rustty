/**
 * Search-mode intent (add-workspace-content-search, design D7): a one-shot
 * handoff telling the workspace search panel which mode to run in from
 * another feature (the command palette's seeded "Find in Files" /
 * "Find Files by Name" commands). The requester stores a pending mode and
 * activates the search surface; the panel consumes the mode on mount and on
 * every later notification. Mirrors the searchScope seam's shape. No React
 * import — consumers subscribe from an effect.
 */
import { activateSidebarPanel } from "../dock/sidebarActions";

export type SearchPanelMode = "content" | "filename";

type SearchModeListener = () => void;

let pendingMode: SearchPanelMode | null = null;
const listeners = new Set<SearchModeListener>();

/** Store `mode` as the pending panel mode and surface the search panel. */
export function requestSearchMode(mode: SearchPanelMode): void {
  pendingMode = mode;
  for (const listener of listeners) listener();
  activateSidebarPanel("right", "search");
}

/** Return-and-clear the pending mode; `null` when none is pending. */
export function consumePendingSearchMode(): SearchPanelMode | null {
  const mode = pendingMode;
  pendingMode = null;
  return mode;
}

/** Listen for new pending modes; returns the unsubscribe function. */
export function subscribeSearchMode(listener: SearchModeListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Test seam: forget the pending mode and all listeners. */
export function __resetSearchModeForTests(): void {
  pendingMode = null;
  listeners.clear();
}
