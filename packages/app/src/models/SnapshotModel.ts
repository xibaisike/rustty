import {
  fetchSnapshots,
  type SnapshotListResponse,
} from "../utils/snapshotApi";

export interface SnapshotSnapshot {
  data: SnapshotListResponse | null;
  status: "idle" | "loading" | "ready" | "error";
  /** The latest refresh failed. Retained data may be stale. */
  stale: boolean;
}

type Listener = () => void;

const POLL_INTERVAL_MS = 3000;

/**
 * Model — owns the snapshot list state, polls on a timer, merges results.
 * Imports nothing from React. The session id is set externally.
 */
export class SnapshotModel {
  #snapshot: SnapshotSnapshot = {
    data: null,
    status: "idle",
    stale: false,
  };

  #listeners = new Set<Listener>();
  #timer: ReturnType<typeof setInterval> | null = null;
  #session: string | null = null;
  #generation = 0;

  // Arrow class properties: bound, and identical across renders.
  subscribe = (listener: Listener): (() => void) => {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  };

  // Returns the cached reference — same object until state actually changes.
  getSnapshot = (): SnapshotSnapshot => this.#snapshot;

  #emit(patch: Partial<SnapshotSnapshot>): void {
    this.#snapshot = { ...this.#snapshot, ...patch };
    for (const listener of this.#listeners) listener();
  }

  /** Set the active session. Stops polling if null, starts if non-null. */
  setSession(session: string | null): void {
    if (session === this.#session) return;
    this.#stopPolling();
    this.#session = session;
    this.#generation += 1;
    if (session === null) {
      this.#emit({ data: null, status: "idle", stale: false });
      return;
    }
    this.#emit({ status: "loading" });
    this.#startPolling();
  }

  /** Force an immediate refresh. */
  refresh = async (): Promise<void> => {
    await this.#tick();
  };

  #startPolling(): void {
    this.#stopPolling();
    void this.#tick();
    this.#timer = setInterval(() => void this.#tick(), POLL_INTERVAL_MS);
  }

  #stopPolling(): void {
    this.#generation += 1;
    if (this.#timer !== null) {
      clearInterval(this.#timer);
      this.#timer = null;
    }
  }

  async #tick(): Promise<void> {
    const session = this.#session;
    if (session === null) return;
    const gen = ++this.#generation;
    try {
      const data = await fetchSnapshots(session);
      if (gen !== this.#generation) return; // stale response
      this.#emit({ data, status: "ready", stale: false });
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
    this.#stopPolling();
    this.#session = null;
    this.#listeners.clear();
  }
}
