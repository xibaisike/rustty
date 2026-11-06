import { fetchLspServers, type LspServer } from "../utils/lspApi";

/**
 * Model — owns the server-provided language-server catalog (change
 * add-lsp-editor-integration, design D7). The catalog is fetched once per
 * session from `main.tsx` because the editor attach path needs it without a
 * Settings visit; the LSP section refetches it on open so detection status is
 * fresh. A failure degrades to `unavailable` (editors stay syntax-only) and is
 * retried only on demand — never in a background loop.
 *
 * The catalog doubles as the editor attach path's extension lookup: every
 * preset's `languages` map (extension → LSP languageId) is inverted into
 * extension → `{presetId, lspLanguageId, server}` (design D10), so resolving a
 * file path is a map hit, not a scan.
 *
 * Imports nothing from React and hardcodes no URL (the loader is injected),
 * mirroring ThemeCatalogModel.
 */

export type LspCatalogStatus = "idle" | "loading" | "ready" | "unavailable";

export interface LspCatalogSnapshot {
  status: LspCatalogStatus;
  /** The served catalog; `[]` until `ready` and after a failure. */
  servers: LspServer[];
  error: Error | null;
}

/** What a file's extension resolves to: the preset and the LSP languageId. */
export interface LspPresetLookup {
  presetId: string;
  lspLanguageId: string;
  server: LspServer;
}

export type LspCatalogLoader = () => Promise<LspServer[]>;

const IDLE: LspCatalogSnapshot = {
  status: "idle",
  servers: [],
  error: null,
};

/**
 * Normalizes one extension key for lookup: no leading dot, lower-cased. The
 * server ships bare extensions (`ts`, `d.ts`); tolerating a stray dot keeps a
 * hand-written config document from silently failing to match.
 */
function normalizeExtension(extension: string): string {
  return extension.replace(/^\.+/, "").toLowerCase();
}

export class LspCatalogModel {
  private readonly listeners = new Set<() => void>();
  private snapshot: LspCatalogSnapshot = IDLE;
  private inflight: Promise<void> | null = null;
  /** Inverted `languages` maps for the snapshot's servers, built lazily. */
  private index: Map<string, LspPresetLookup> | null = null;
  private indexSource: LspServer[] | null = null;

  constructor(private readonly loader: LspCatalogLoader = fetchLspServers) {}

  // Arrow class properties: bound, and identical across renders.
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  // Returns the cached reference — same object until state actually changes.
  getSnapshot = (): LspCatalogSnapshot => this.snapshot;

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
   * Forces a refetch — the LSP section calls this on every open so detection
   * status is fresh (spec: "Status refreshes on open"). Shares an in-flight
   * load rather than starting a second one.
   */
  refresh(): Promise<void> {
    if (this.inflight) return this.inflight;
    return this.run();
  }

  /**
   * Resolves a workspace-relative path to the preset that claims it.
   *
   * An idle, empty, or failed catalog claims nothing, which is exactly the
   * syntax-only degradation the file-explorer spec requires. A refetch keeps
   * the last known servers, so files opened while the Settings section
   * refreshes still resolve. Matching is case-insensitive over the file's
   * dot-suffixes, longest first, so a multi-part extension (`spec.ts`, `d.ts`)
   * wins over its shorter suffix. When two presets claim the same extension
   * the first in catalog order wins (the server's document order is the
   * tie-break).
   */
  lookup(path: string): LspPresetLookup | null {
    if (this.snapshot.servers.length === 0) return null;
    const base = path.slice(path.lastIndexOf("/") + 1);
    // Every dot starts a candidate suffix; iterate shortest → longest and take
    // the longest match. `indexOf` skipping means `a.b.c.ts` yields
    // `b.c.ts`, `c.ts`, `ts`.
    const suffixes: string[] = [];
    for (
      let dot = base.indexOf(".");
      dot !== -1;
      dot = base.indexOf(".", dot + 1)
    ) {
      suffixes.push(base.slice(dot + 1));
    }
    for (let index = suffixes.length - 1; index >= 0; index -= 1) {
      const extension = normalizeExtension(suffixes[index]);
      if (extension.length === 0) continue;
      const hit = this.indexFor().get(extension);
      if (hit) return hit;
    }
    return null;
  }

  /** Test seam: synchronously install a catalog (or clear back to idle). */
  __installForTests(servers: LspServer[] | null): void {
    this.inflight = null;
    this.publish(
      servers === null
        ? IDLE
        : { status: "ready", servers: [...servers], error: null },
    );
  }

  private indexFor(): Map<string, LspPresetLookup> {
    if (this.index && this.indexSource === this.snapshot.servers) {
      return this.index;
    }
    const index = new Map<string, LspPresetLookup>();
    for (const server of this.snapshot.servers) {
      for (const [extension, lspLanguageId] of Object.entries(
        server.languages,
      )) {
        const key = normalizeExtension(extension);
        if (key.length === 0 || index.has(key)) continue;
        index.set(key, { presetId: server.id, lspLanguageId, server });
      }
    }
    this.index = index;
    this.indexSource = this.snapshot.servers;
    return index;
  }

  private async run(): Promise<void> {
    const run = (async () => {
      // Keep the last known servers while a refetch is in flight, so an
      // already-open editor keeps its lookup and the section does not flash
      // its empty state on every open.
      this.publish({
        ...this.snapshot,
        status: "loading",
        error: null,
      });
      try {
        const servers = await this.loader();
        this.publish({ status: "ready", servers, error: null });
      } catch (error) {
        this.publish({
          status: "unavailable",
          servers: [],
          error:
            error instanceof Error
              ? error
              : new Error("Failed to load the LSP catalog"),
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

  private publish(next: LspCatalogSnapshot): void {
    this.snapshot = next;
    this.index = null;
    this.indexSource = null;
    for (const listener of this.listeners) listener();
  }
}

/** The app-wide catalog model; `main.tsx` kicks off its one load. */
export const lspCatalogModel = new LspCatalogModel();

/** Test seam: synchronously install a served catalog on the singleton. */
export function __installLspCatalogForTests(servers: LspServer[]): void {
  lspCatalogModel.__installForTests(servers);
}

/** Test seam: return the singleton to its pre-load idle state. */
export function __resetLspCatalogForTests(): void {
  lspCatalogModel.__installForTests(null);
}
