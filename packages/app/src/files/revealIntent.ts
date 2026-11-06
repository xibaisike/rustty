/**
 * Editor reveal intent (add-workspace-content-search, design D5): a one-shot
 * handoff carrying a position target from a file opener (the search panel's
 * match activation is the first caller) to the mounted Monaco editor. The
 * requester stores a pending position keyed by path and opens the file; the
 * editor consumes the pending entry on load and subscribes for later
 * requests against the same open file. Alternate editors ignore the seam, so
 * a reveal never disturbs their plain open-file behavior. No React import —
 * consumers subscribe from an effect.
 */

export interface RevealPosition {
  /** 1-based line number. */
  line: number;
  /** 1-based character column. */
  column: number;
}

type RevealListener = () => void;

const pending = new Map<string, RevealPosition>();
const listeners = new Map<string, Set<RevealListener>>();

function notify(path: string): void {
  const set = listeners.get(path);
  if (!set) return;
  for (const listener of set) listener();
}

/**
 * Store `position` as the pending reveal for `path` and notify subscribers.
 * An editor already showing the file picks this up through its subscription;
 * an editor still loading picks it up via consumePendingReveal on load.
 */
export function requestReveal(path: string, position: RevealPosition): void {
  pending.set(path, { ...position });
  notify(path);
}

/** Return-and-clear the pending reveal for `path`; `null` when none. */
export function consumePendingReveal(path: string): RevealPosition | null {
  const position = pending.get(path);
  pending.delete(path);
  return position ?? null;
}

/**
 * Listen for reveal requests for `path`; returns the unsubscribe function.
 * The listener fires after the request is stored, so it can consume it.
 */
export function subscribeReveal(
  path: string,
  listener: RevealListener,
): () => void {
  let set = listeners.get(path);
  if (!set) {
    set = new Set();
    listeners.set(path, set);
  }
  set.add(listener);
  return () => {
    set.delete(listener);
    if (set.size === 0) listeners.delete(path);
  };
}

/** Test seam: forget all pending reveals and listeners. */
export function __resetRevealIntentForTests(): void {
  pending.clear();
  listeners.clear();
}
