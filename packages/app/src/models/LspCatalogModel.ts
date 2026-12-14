import { isLspEnabled } from "../settings/lspEnablement";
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
 * extension → the claiming entries in catalog order (design D10), so resolving a
 * file path is a map hit, not a scan. `lookup` then returns the first claim
 * that can actually serve the file — detected and enabled — so an entry that
 * claims a file type but is switched off in Settings or has no detected
 * backend falls through to the next claimant (change add-vscode-language-facade,
 * task 6.1).
 *
 * Enablement is read from the settings store at lookup time rather than
 * cached: the store notifies its own subscribers, so a consumer that
 * subscribes to both re-resolves a path when the user toggles an entry.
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
  private claims: Map<string, LspPresetLookup[]> | null = null;
  private claimsSource: LspServer[] | null = null;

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
   * Resolves a workspace-relative path to the entry that serves it: the first
   * catalog entry, in server order, that claims one of the file's dot-suffixes
   * and is detected and enabled.
   *
   * An idle, empty, or failed catalog claims nothing, which is exactly the
   * syntax-only degradation the file-explorer spec requires. A refetch keeps
   * the last known servers, so files opened while the Settings section
   * refreshes still resolve. Matching is case-insensitive over the file's
   * dot-suffixes, longest first, so a multi-part extension (`spec.ts`, `d.ts`)
   * wins over its shorter suffix. A claim that cannot serve the file — not
   * detected, or disabled in Settings — is skipped, so the next claimant for
   * that suffix, and then the next shorter suffix, answers instead.
   */
  lookup(path: string): LspPresetLookup | null {
    for (const extension of this.suffixes(path)) {
      for (const claim of this.claimsFor().get(extension) ?? []) {
        if (claim.server.detected !== null && isLspEnabled(claim.presetId)) {
          return claim;
        }
      }
    }
    return null;
  }

  /**
   * The first entry claiming the path's extension, servable or not — what the
   * status item names when nothing can serve the file, so it can explain why
   * (command not detected, or switched off in Settings) instead of going blank.
   * Null exactly when `lookup` finds no claimant at all.
   */
  claim(path: string): LspPresetLookup | null {
    for (const extension of this.suffixes(path)) {
      const claims = this.claimsFor().get(extension);
      if (claims && claims.length > 0) return claims[0];
    }
    return null;
  }

  /** The path's normalized dot-suffixes, longest first; empty with no catalog. */
  private suffixes(path: string): string[] {
    if (this.snapshot.servers.length === 0) return [];
    const base = path.slice(path.lastIndexOf("/") + 1);
    // Every dot starts a candidate suffix: `a.b.c.ts` yields `b.c.ts`, `c.ts`,
    // `ts`, so a multi-part extension wins over its shorter suffix.
    const suffixes: string[] = [];
    for (
      let dot = base.indexOf(".");
      dot !== -1;
      dot = base.indexOf(".", dot + 1)
    ) {
      const extension = normalizeExtension(base.slice(dot + 1));
      if (extension.length > 0) suffixes.push(extension);
    }
    return suffixes.reverse();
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

  private claimsFor(): Map<string, LspPresetLookup[]> {
    if (this.claims && this.claimsSource === this.snapshot.servers) {
      return this.claims;
    }
    const claims = new Map<string, LspPresetLookup[]>();
    for (const server of this.snapshot.servers) {
      for (const [extension, lspLanguageId] of Object.entries(
        server.languages,
      )) {
        const key = normalizeExtension(extension);
        if (key.length === 0) continue;
        const claim = { presetId: server.id, lspLanguageId, server };
        const existing = claims.get(key);
        if (existing) existing.push(claim);
        else claims.set(key, [claim]);
      }
    }
    this.claims = claims;
    this.claimsSource = this.snapshot.servers;
    return claims;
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
    this.claims = null;
    this.claimsSource = null;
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
