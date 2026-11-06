/**
 * Folder-search intent (add-file-explorer-folder-menu-and-icon-themes, D7):
 * a one-shot handoff from any "Find in Folder..." caller to the filename
 * search panel. The requester stores a pending scope and activates the
 * search surface; the panel consumes the scope on mount and on notification
 * to pre-fill its Folder field. No React import — consumers subscribe from
 * an effect.
 */
import { activateSidebarPanel } from "../dock/sidebarActions";

type SearchScopeListener = () => void;

let pendingScope: string | null = null;
const listeners = new Set<SearchScopeListener>();

/** Store `path` as the pending search scope and surface the search panel. */
export function requestFolderSearch(path: string): void {
  pendingScope = path;
  for (const listener of listeners) listener();
  activateSidebarPanel("right", "search");
}

/** Return-and-clear the pending scope; `null` when none is pending. */
export function consumePendingSearchScope(): string | null {
  const scope = pendingScope;
  pendingScope = null;
  return scope;
}

/** Listen for new pending scopes; returns the unsubscribe function. */
export function subscribeSearchScope(
  listener: SearchScopeListener,
): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Test seam: forget the pending scope and all listeners. */
export function __resetSearchScopeForTests(): void {
  pendingScope = null;
  listeners.clear();
}
