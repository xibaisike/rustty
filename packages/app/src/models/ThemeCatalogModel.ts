import {
  fetchThemeCatalogPayload,
  type IconThemeCatalog,
  type ThemeCatalog,
  type ThemeCatalogPayload,
} from "../utils/themeApi";

/**
 * Model — owns the server-provided built-in theme catalog (change
 * register-builtin-theme-catalog, design D8). The catalog is fetched once per
 * session from `main.tsx`; a failure degrades to `unavailable` (the app keeps
 * the kit's default appearance) and is retried only on demand — the Settings
 * retry control — never in a background loop.
 *
 * Imports nothing from React and hardcodes no URL (the loader is injected),
 * mirroring TreeModel.
 */

export type ThemeCatalogStatus = "idle" | "loading" | "ready" | "unavailable";

export interface ThemeCatalogSnapshot {
  status: ThemeCatalogStatus;
  /** The parsed `themes.json` payload; `null` until `ready`. */
  themes: ThemeCatalog | null;
  /** The parsed `icon-themes.json` payload; `null` until `ready`. */
  iconThemes: IconThemeCatalog | null;
  error: Error | null;
}

export type ThemeCatalogLoader = (opts?: {
  signal?: AbortSignal;
}) => Promise<ThemeCatalogPayload>;

const IDLE: ThemeCatalogSnapshot = {
  status: "idle",
  themes: null,
  iconThemes: null,
  error: null,
};

export class ThemeCatalogModel {
  private readonly listeners = new Set<() => void>();
  private snapshot: ThemeCatalogSnapshot = IDLE;
  private inflight: Promise<void> | null = null;

  constructor(
    private readonly loader: ThemeCatalogLoader = fetchThemeCatalogPayload,
  ) {}

  // Arrow class properties: bound, and identical across renders.
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  // Returns the cached reference — same object until state actually changes.
  getSnapshot = (): ThemeCatalogSnapshot => this.snapshot;

  /**
   * Loads the catalog once: a no-op while a load is in flight or the catalog
   * is already `ready` (the fetch-once-per-session contract).
   */
  load(): Promise<void> {
    if (this.snapshot.status === "ready") return Promise.resolve();
    if (this.inflight) return this.inflight;
    return this.run();
  }

  /**
   * Forces a reload — the on-demand retry after an `unavailable` outcome.
   * Shares an in-flight load rather than starting a second one.
   */
  retry(): Promise<void> {
    if (this.inflight) return this.inflight;
    return this.run();
  }

  private async run(): Promise<void> {
    const run = (async () => {
      this.publish({
        status: "loading",
        themes: null,
        iconThemes: null,
        error: null,
      });
      try {
        const { themes, iconThemes } = await this.loader();
        this.publish({ status: "ready", themes, iconThemes, error: null });
      } catch (error) {
        this.publish({
          status: "unavailable",
          themes: null,
          iconThemes: null,
          error:
            error instanceof Error
              ? error
              : new Error("Failed to load the theme catalog"),
        });
      }
    })();
    this.inflight = run;
    try {
      await run;
    } finally {
      this.inflight = null;
    }
  }

  /** Test seam: synchronously install a catalog (or clear back to idle). */
  __installForTests(payload: ThemeCatalogPayload | null): void {
    this.inflight = null;
    this.publish(
      payload === null
        ? IDLE
        : {
            status: "ready",
            themes: payload.themes,
            iconThemes: payload.iconThemes,
            error: null,
          },
    );
  }

  private publish(next: ThemeCatalogSnapshot): void {
    this.snapshot = next;
    for (const listener of this.listeners) listener();
  }
}

/** The app-wide catalog model; `main.tsx` kicks off its one load. */
export const themeCatalogModel = new ThemeCatalogModel();

/** Test seam: synchronously install a parsed catalog on the singleton. */
export function __installThemeCatalogForTests(
  payload: ThemeCatalogPayload,
): void {
  themeCatalogModel.__installForTests(payload);
}

/** Test seam: return the singleton to its pre-load idle state. */
export function __resetThemeCatalogForTests(): void {
  themeCatalogModel.__installForTests(null);
}
