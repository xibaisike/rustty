import {
  fetchProcessSnapshot,
  type ProcessSnapshot as ProcessSnapshotData,
} from "../utils/processApi";

export interface ProcessSnapshotView {
  snapshot: ProcessSnapshotData | null;
  status: "idle" | "loading" | "ready" | "error";
  /** The latest refresh failed. Retained data may be stale. */
  stale: boolean;
}

type Listener = () => void;

const POLL_INTERVAL_MS = 3000;

/**
 * Model — owns the process snapshot state, polls on a timer, merges results.
 * Imports nothing from React.
 */
export class ProcessModel {
  #snapshot: ProcessSnapshotView = {
    snapshot: null,
    status: "idle",
    stale: false,
  };

  #listeners = new Set<Listener>();
  #timer: ReturnType<typeof setInterval> | null = null;
  #generation = 0;

  // Arrow class properties: bound, and identical across renders.
  subscribe = (listener: Listener): (() => void) => {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  };

  // Returns the cached reference — same object until state actually changes.
  getSnapshot = (): ProcessSnapshotView => this.#snapshot;

  #emit(patch: Partial<ProcessSnapshotView>): void {
    this.#snapshot = { ...this.#snapshot, ...patch };
    for (const listener of this.#listeners) listener();
  }

  /** Start polling. Idempotent. */
  startPolling(): void {
    if (this.#timer !== null) return;
    this.#emit({ status: "loading" });
    void this.#tick();
    this.#timer = setInterval(() => void this.#tick(), POLL_INTERVAL_MS);
  }

  /** Stop polling. */
  stopPolling(): void {
    this.#generation += 1;
    if (this.#timer !== null) {
      clearInterval(this.#timer);
      this.#timer = null;
    }
  }

  /** Force an immediate refresh. */
  refresh = async (): Promise<void> => {
    await this.#tick();
  };

  async #tick(): Promise<void> {
    const gen = ++this.#generation;
    try {
      const snapshot = await fetchProcessSnapshot();
      if (gen !== this.#generation) return; // stale response
      this.#emit({ snapshot, status: "ready", stale: false });
    } catch {
      if (gen !== this.#generation) return;
      // Retain the last successful data; flag it (possibly) stale. The
      // status turns "error" so a first load that failed has no data to
      // show and the view can offer the unavailable state instead of an
      // endless loading skeleton.
      this.#emit({ status: "error", stale: true });
    }
  }

  dispose(): void {
    this.stopPolling();
    this.#listeners.clear();
  }
}
