/**
 * Flush-policy utilities (change add-agent-notebook-mvp, task 8.2).
 *
 * The sidecar's bounded debounce already caps how long the oldest unflushed
 * byte may wait (design risk "Sidecar flush lag widens the replay window
 * after reload": bounded debounce — the replay cost is linear, client-side,
 * and idempotent by the exactly-once rule). This module adds the FORCED
 * flush points on top:
 *
 * - `PagehideFlushPolicy` tracks live RawByteSidecars and force-flushes all
 *   of them when the window fires `pagehide` (tab close, reload, bfcache
 *   eviction) — the unload hook named by task 8.2. Flushes are async and
 *   best-effort by nature: whatever does not reach the sink before the page
 *   dies is simply re-sent by the server on the next attach (the resume
 *   point is the persisted length, design D5), so the replay window after
 *   an unload stays bounded by the debounce interval instead of growing
 *   with the unpersisted tail.
 * - run-end forcing is the caller's (controller's) explicit `flush()` per
 *   task 8.2's wiring; nothing extra is needed here because RunByteSink's
 *   onExit hook already gives the controller the moment.
 *
 * jsdom-testable: the policy attaches to any target with add/removeEventListener
 * (defaults to `window` when present), and tests dispatch
 * `new Event("pagehide")` or call `flushAll()` directly.
 */
import type { RawByteSidecar } from "./sidecar";

/** The slice of Window the policy needs (jsdom, workers-with-window, tests). */
export interface PagehideEventTarget {
  addEventListener(type: "pagehide", listener: (event: Event) => void): void;
  removeEventListener(type: "pagehide", listener: (event: Event) => void): void;
}

export class PagehideFlushPolicy {
  readonly #sidecars = new Set<RawByteSidecar>();
  readonly #target: PagehideEventTarget | null;
  #listener: ((event: Event) => void) | null = null;

  /**
   * @param target the window to watch; defaults to the global `window` when
   * one exists, otherwise the policy is manual-only (`flushAll()`).
   */
  constructor(target?: PagehideEventTarget | null) {
    const resolved =
      target === undefined
        ? typeof globalThis.window !== "undefined"
          ? (globalThis.window as unknown as PagehideEventTarget)
          : null
        : target;
    this.#target = resolved;
    if (resolved) {
      this.#listener = () => {
        // Fire-and-forget: pagehide handlers cannot await, but sink writes
        // usually complete within the unload grace period, and any remainder
        // is re-sent by the server on the next attach (see module docs).
        void this.flushAll();
      };
      resolved.addEventListener("pagehide", this.#listener);
    }
  }

  /** Number of sidecars currently tracked. */
  get trackedCount(): number {
    return this.#sidecars.size;
  }

  /**
   * Track a sidecar for pagehide flushing. Returns the untrack function
   * (idempotent); tracking the same sidecar twice is a no-op.
   */
  track(sidecar: RawByteSidecar): () => void {
    this.#sidecars.add(sidecar);
    let active = true;
    return () => {
      if (!active) return;
      active = false;
      this.#sidecars.delete(sidecar);
    };
  }

  /**
   * Force-flush every tracked sidecar now. Resolves when all flushes have
   * settled; individual sink failures never reject this call (a pagehide
   * must never blow up). The failed sidecar re-queues its bytes — persisted
   * output stays a contiguous prefix — and the error surfaces through the
   * sidecar's next direct flush(); the un-persisted tail is simply re-sent
   * by the server on the next attach (design D5).
   */
  async flushAll(): Promise<void> {
    const sidecars = [...this.#sidecars];
    await Promise.allSettled(
      sidecars.map(async (sidecar) => {
        try {
          await sidecar.flush();
        } catch {
          // Swallowed by design: sidecar.lastError carries the detail and the
          // un-acked bytes stay queued for the next flush.
        }
      }),
    );
  }

  /** Untrack everything and detach the window listener. */
  dispose(): void {
    this.#sidecars.clear();
    if (this.#target && this.#listener) {
      this.#target.removeEventListener("pagehide", this.#listener);
    }
    this.#listener = null;
  }
}
