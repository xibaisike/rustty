// derived from: openchamber/packages/ui/src/lib/layoutAnimation.ts @ 2b94db847
// Dependency-free layout-animation coordinator. Upstream drives it from the
// side columns' width transitions; the kit keeps the same contract so any
// consumer that animates a width can defer measuring work the same way.
// Upstream's `useLayoutAnimationMs` settings hook is app-coupled and not
// ported: pass a duration to `beginLayoutAnimation` instead.

/**
 * Duration of the zone size animations, kept in sync. The zone frames pass
 * it to `beginLayoutAnimation`; reduced-motion readers get no animation at
 * all (the util settles on the next frame).
 */
export const LAYOUT_ANIMATION_MS = 120;
/** Their timing function: a plain ease-out. */
export const LAYOUT_ANIMATION_EASING = "ease-out";

const ROOT_ATTRIBUTE = "data-panel-animating";

let settleTimer: ReturnType<typeof setTimeout> | null = null;
let settleFrame: number | null = null;
const pending = new Set<() => void>();
const startListeners = new Set<() => void>();

export const isLayoutAnimating = (): boolean => settleTimer !== null || settleFrame !== null;

/** Readers who asked for reduced motion get no width animation at all. */
export const prefersReducedMotion = (): boolean =>
  globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true;

const settle = () => {
  settleTimer = null;
  settleFrame = null;
  globalThis.document?.documentElement.removeAttribute(ROOT_ATTRIBUTE);
  const tasks = [...pending];
  pending.clear();
  for (const task of tasks) task();
};

/**
 * Marks a width animation that starts now. It ends one frame after
 * `durationMs` (at once with reduced motion), when the transition has drawn
 * its last frame; a second call while one runs extends it.
 */
export const beginLayoutAnimation = (
  durationMs: number = LAYOUT_ANIMATION_MS,
): void => {
  if (!globalThis.document) return;
  const starting = !isLayoutAnimating();
  if (settleTimer !== null) clearTimeout(settleTimer);
  if (settleFrame !== null) cancelAnimationFrame(settleFrame);
  settleFrame = null;
  document.documentElement.setAttribute(ROOT_ATTRIBUTE, "");
  settleTimer = setTimeout(() => {
    settleTimer = null;
    settleFrame = requestAnimationFrame(settle);
  }, prefersReducedMotion() ? 0 : Math.max(0, durationMs));
  if (starting) startListeners.forEach((listener) => listener());
};

/**
 * Called when an animation starts while none runs, before a frame of it is
 * measured.
 */
export const onLayoutAnimationStart = (listener: () => void): (() => void) => {
  startListeners.add(listener);
  return () => startListeners.delete(listener);
};

/**
 * Runs once the running animation has ended, or immediately when none runs.
 * The same function queued several times during one animation runs once.
 */
export const runWhenLayoutSettled = (task: () => void): void => {
  if (!isLayoutAnimating()) {
    task();
    return;
  }
  pending.add(task);
};

/** Drops a queued task, for an owner that goes away before the animation ends. */
export const cancelWhenLayoutSettled = (task: () => void): void => {
  pending.delete(task);
};
