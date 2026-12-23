export interface Session {
  name: string;
  state: "running" | "paused";
  connections: number;
  created_at: number;
  /** The project that owns the session, or null when none does. */
  project?: string | null;
}

export interface SessionSnapshot {
  sessions: Session[];
  status: "idle" | "loading" | "ready" | "error";
  error: string | null;
}

type Listener = () => void;

const POLL_INTERVAL_MS = 5000;

/**
 * Model — owns the session list state, polls on a timer, merges results.
 * Imports nothing from React. The fetcher is injected at the composition root.
 */
export class SessionModel {
  #snapshot: SessionSnapshot = {
    sessions: [],
    status: "idle",
    error: null,
  };

  #listeners = new Set<Listener>();
  #timer: ReturnType<typeof setInterval> | null = null;
  #fetcher: (() => Promise<Session[]>) | null = null;

  // Arrow class properties: bound, and identical across renders.
  subscribe = (listener: Listener): (() => void) => {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  };

  // Returns the cached reference — same object until state actually changes.
  getSnapshot = (): SessionSnapshot => this.#snapshot;

  #emit(patch: Partial<SessionSnapshot>): void {
    this.#snapshot = { ...this.#snapshot, ...patch };
    for (const listener of this.#listeners) listener();
  }

  /**
   * Start polling with the given fetcher. Idempotent — calling again with
   * the same fetcher is a no-op; calling with a different fetcher restarts.
   */
  startPolling(fetcher: () => Promise<Session[]>): void {
    if (this.#timer !== null) return;
    this.#fetcher = fetcher;
    void this.#tick();
    this.#timer = setInterval(() => void this.#tick(), POLL_INTERVAL_MS);
  }

  /** Stop polling and reset state. */
  stopPolling(): void {
    if (this.#timer !== null) {
      clearInterval(this.#timer);
      this.#timer = null;
    }
    this.#fetcher = null;
  }

  /** Force an immediate refresh. */
  refresh = async (): Promise<void> => {
    if (!this.#fetcher) return;
    await this.#tick();
  };

  async #tick(): Promise<void> {
    if (!this.#fetcher) return;
    this.#emit({ status: "loading" });
    try {
      const sessions = await this.#fetcher();
      this.#emit({ sessions, status: "ready", error: null });
    } catch (error) {
      this.#emit({
        status: "error",
        error:
          error instanceof Error ? error.message : "Failed to fetch sessions",
      });
    }
  }

  /** Create a new session via the injected fetcher pattern. */
  createSession = async (
    name: string,
    creator: (name: string) => Promise<void>,
  ): Promise<void> => {
    await creator(name);
    await this.refresh();
  };

  /** Delete a session via the injected fetcher pattern. */
  deleteSession = async (
    name: string,
    deleter: (name: string) => Promise<void>,
  ): Promise<void> => {
    await deleter(name);
    await this.refresh();
  };
}
