/**
 * The word a finished zone resize sends to the terminals that have nothing to
 * observe (`terminal-workspace`: Terminal fit on settle).
 *
 * While a handle is down the frame suppresses every refit of the zone's body:
 * the live dock reflowing on each follow step is jank (design D3). The release
 * then relies on the zone animating to a size it did not already hold, so the
 * hosts' ResizeObservers fire once more and re-arm the fit. When the last
 * follow step already reached the release size there is no further size change
 * to observe — the suppressed refit is dropped and the terminal, and the PTY
 * behind it, keeps the pre-drag rows and columns.
 *
 * So the frame emits here on the frame after its release commit, by which time
 * the layout animation has begun and the final size is applied, and every
 * terminal takes the hint: one watching fit on a host that did not change size
 * costs a measurement and nothing else, since FitAddon resizes only when the
 * proposed columns or rows differ.
 *
 * Module state in the codebase's registry idiom, like `zoneHosts`.
 */

type Listener = () => void;

const listeners = new Set<Listener>();

/** Watch for a zone resize settling; returns the unsubscribe. */
export const onZoneResizeSettled = (listener: Listener): (() => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

/** Tell every watching terminal to fit once the layout settles. */
export const notifyZoneResizeSettled = (): void => {
  // The live set: a terminal disposed by an earlier watcher is skipped rather
  // than handed a fit it no longer owns (a Set iterator skips removed entries).
  for (const listener of listeners) listener();
};

/** Reset the watchers (for testing). */
export function resetZoneResizeSettledForTests(): void {
  listeners.clear();
}
