/**
 * The launcher's gallery routes: what the configured registry lists, what a
 * row can say about running it, the icons a row shows, and the install and
 * removal a row's action runs. A request never carries a URL — only a query,
 * an identifier or a registry-relative path — so the registry stays the
 * single place the launcher reaches out to.
 */
import type { IncomingMessage, ServerResponse } from "node:http";

import {
  downloadArchive,
  removeArchive,
  type DownloadedArchive,
} from "./download.js";
import {
  factsFromManifest,
  UNKNOWN_FACTS,
  type ExtensionFacts,
} from "./facts.js";
import {
  identifierOf,
  versionOf,
  withExtensionsChannel,
  type RuntimeAddress,
} from "./management.js";
import { planInstall, splitIdentifier } from "./plan.js";
import {
  GalleryError,
  Registry,
  type RegistryDetail,
  type RegistryRow,
} from "./registry.js";

export { GalleryError, Registry } from "./registry.js";
export type { RegistryDetail, RegistryRow, SearchPage } from "./registry.js";
export { engineCovers } from "./engine.js";
export { factsFromManifest, UNKNOWN_FACTS } from "./facts.js";
export type { ExtensionFacts } from "./facts.js";

export interface GalleryOptions {
  /** `null` when no registry is configured; every route then reports it. */
  readonly registry: Registry | null;
  /** The runtime version rows are checked against; `null` when unreadable. */
  readonly runtimeVersion: string | null;
  /** Where the runtime's management connection is, for install and removal. */
  readonly runtime: RuntimeAddress;
  /** Where an archive is downloaded before the runtime installs it. */
  readonly cacheDirectory: string;
}

export interface GalleryEntry extends ExtensionFacts {
  readonly id: string;
  readonly namespace: string;
  readonly name: string;
  readonly version: string | null;
  readonly displayName: string | null;
  readonly description: string | null;
  readonly publisher: string;
  readonly publisherDisplayName: string | null;
  readonly verified: boolean;
  readonly downloadCount: number | null;
  readonly averageRating: number | null;
  readonly timestamp: string | null;
  readonly iconPath: string | null;
  readonly deprecated: boolean;
  readonly license: string | null;
  readonly categories: readonly string[];
  readonly tags: readonly string[];
}

export interface GalleryOutcome {
  readonly id: string;
  readonly version: string | null;
  readonly ok: boolean;
  readonly error?: string;
}

/** A page reads one manifest per row; six at a time keeps a page responsive. */
const CONCURRENCY = 6;
const SORTS = new Set(["relevance", "downloadCount", "rating", "timestamp"]);
const MAX_BODY_BYTES = 64 * 1024;

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function reasonOf(error: unknown): string {
  return String((error as Error | null)?.message ?? error).slice(0, 300);
}

function entry(
  source: RegistryRow,
  facts: ExtensionFacts,
  detail?: RegistryDetail,
): GalleryEntry {
  return {
    id: source.id,
    namespace: source.namespace,
    name: source.name,
    version: source.version,
    displayName: source.displayName,
    description: source.description,
    publisher: source.publisher,
    publisherDisplayName: detail?.publisherDisplayName ?? source.publisherDisplayName,
    verified: source.verified,
    downloadCount: source.downloadCount,
    averageRating: source.averageRating,
    timestamp: source.timestamp,
    iconPath: source.iconPath,
    deprecated: source.deprecated,
    license: detail?.license ?? null,
    categories: detail?.categories ?? [],
    tags: detail?.tags ?? [],
    ...facts,
  };
}

async function mapWithConcurrency<T, R>(
  items: readonly T[],
  limit: number,
  run: (item: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const workers = Array.from(
    { length: Math.min(limit, items.length) },
    async () => {
      for (;;) {
        const index = next++;
        if (index >= items.length) return;
        results[index] = await run(items[index]);
      }
    },
  );
  await Promise.all(workers);
  return results;
}

function writeJson(res: ServerResponse, status: number, payload: unknown): void {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    "Content-Type": "application/json",
    "Cache-Control": "no-store",
    "Content-Length": Buffer.byteLength(body),
  });
  res.end(body);
}

function writeError(res: ServerResponse, error: unknown): void {
  const failure =
    error instanceof GalleryError
      ? error
      : new GalleryError(500, "gallery_failed", reasonOf(error));
  if (res.headersSent) {
    res.destroy();
    return;
  }
  writeJson(res, failure.status, {
    error: failure.code,
    message: failure.message,
  });
}

function refuseMethod(res: ServerResponse, allowed: string): void {
  res.writeHead(405, { Allow: allowed }).end();
}

function intParam(
  url: URL,
  name: string,
  fallback: number,
  min: number,
  max: number,
): number {
  const raw = url.searchParams.get(name);
  if (raw === null || raw === "") return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < min || value > max)
    throw new GalleryError(
      400,
      "gallery_bad_request",
      `${name} must be an integer between ${min} and ${max}`,
    );
  return value;
}

async function readJsonBody(
  req: IncomingMessage,
): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const bytes = chunk as Buffer;
    total += bytes.length;
    if (total > MAX_BODY_BYTES)
      throw new GalleryError(
        413,
        "gallery_body_too_large",
        `a gallery request body is at most ${MAX_BODY_BYTES} bytes`,
      );
    chunks.push(bytes);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown;
  } catch {
    throw new GalleryError(
      400,
      "gallery_bad_request",
      "a gallery request body must be JSON",
    );
  }
  const record = asRecord(parsed);
  if (!record)
    throw new GalleryError(
      400,
      "gallery_bad_request",
      "a gallery request body must be a JSON object",
    );
  return record;
}

async function answerSearch(
  res: ServerResponse,
  url: URL,
  options: GalleryOptions,
): Promise<void> {
  const registry = options.registry as Registry;
  const sortBy = url.searchParams.get("sortBy");
  if (sortBy !== null && sortBy !== "" && !SORTS.has(sortBy))
    throw new GalleryError(400, "gallery_bad_request", `unknown sort: ${sortBy}`);
  const page = await registry.search({
    query: (url.searchParams.get("query") ?? "").slice(0, 200),
    offset: intParam(url, "offset", 0, 0, 10000),
    size: intParam(url, "size", 25, 1, 50),
    sortBy: sortBy === null || sortBy === "" ? undefined : sortBy,
  });
  const extensions = await mapWithConcurrency(
    page.extensions,
    CONCURRENCY,
    async (row) => {
      try {
        const detail = await registry.detail(
          row.namespace,
          row.name,
          row.version ?? undefined,
        );
        const manifest = await registry.manifestOf(detail);
        return entry(
          detail,
          factsFromManifest(manifest, options.runtimeVersion),
          detail,
        );
      } catch {
        // A row whose detail cannot be read still lists; its facts are unknown.
        return entry(row, UNKNOWN_FACTS);
      }
    },
  );
  writeJson(res, 200, {
    registry: registry.label,
    offset: page.offset,
    totalSize: page.totalSize,
    extensions,
  });
}

async function answerDetail(
  res: ServerResponse,
  path: string,
  options: GalleryOptions,
): Promise<void> {
  const registry = options.registry as Registry;
  const segments = path.split("/").filter(Boolean);
  if (segments.length !== 4 && segments.length !== 5)
    throw new GalleryError(
      400,
      "gallery_bad_request",
      "an extension detail names a namespace, a name and an optional version",
    );
  const [namespace, name, version] = segments
    .slice(2)
    .map((segment) => decodeURIComponent(segment));
  const detail = await registry.detail(namespace, name, version);
  const manifest = await registry.manifestOf(detail);
  writeJson(res, 200, {
    registry: registry.label,
    extension: entry(
      detail,
      factsFromManifest(manifest, options.runtimeVersion),
      detail,
    ),
  });
}

async function answerIcon(
  res: ServerResponse,
  url: URL,
  options: GalleryOptions,
): Promise<void> {
  const registry = options.registry as Registry;
  const path = url.searchParams.get("path");
  if (path === null || path === "" || path.length > 2048)
    throw new GalleryError(400, "gallery_bad_request", "an icon needs a path");
  const { contentType, bytes } = await registry.icon(path);
  res.writeHead(200, {
    "Content-Type": contentType,
    "Cache-Control": "private, max-age=3600",
    "Content-Length": bytes.byteLength,
  });
  res.end(Buffer.from(bytes));
}

/**
 * Installs an extension and the dependencies it declares that the runtime
 * does not have, each from the configured registry and each reported. A step
 * that fails stops the install, so an extension is never reported installed
 * on top of a dependency that is missing.
 */
async function answerInstall(
  req: IncomingMessage,
  res: ServerResponse,
  options: GalleryOptions,
): Promise<void> {
  const registry = options.registry as Registry;
  const body = await readJsonBody(req);
  const id = typeof body.id === "string" ? body.id : "";
  const version =
    typeof body.version === "string" && body.version !== ""
      ? body.version
      : undefined;
  if (id === "")
    throw new GalleryError(
      400,
      "gallery_bad_request",
      "an install names an extension identifier",
    );
  splitIdentifier(id);
  const results = await withExtensionsChannel(options.runtime, async (channel) => {
    const installed = new Set(
      (await channel.installed())
        .map(identifierOf)
        .filter((value): value is string => value !== null),
    );
    const plan = await planInstall({ registry, root: { id, version }, installed });
    const outcomes: GalleryOutcome[] = [];
    for (const step of plan) {
      let archive: DownloadedArchive | null = null;
      try {
        archive = await downloadArchive({
          registry,
          detail: step.detail,
          directory: options.cacheDirectory,
        });
        await channel.install(archive.path);
        outcomes.push({ id: step.id, version: step.version, ok: true });
      } catch (error) {
        outcomes.push({
          id: step.id,
          version: step.version,
          ok: false,
          error: reasonOf(error),
        });
        break;
      } finally {
        if (archive) await removeArchive(archive.path);
      }
    }
    return outcomes;
  });
  writeJson(res, 200, { registry: registry.label, results });
}

/**
 * Removes an installed extension, keeping its stored data. A removal the
 * runtime refuses — another installed extension depends on the target — is
 * reported as that extension's outcome, not as a silent success.
 */
async function answerUninstall(
  req: IncomingMessage,
  res: ServerResponse,
  options: GalleryOptions,
): Promise<void> {
  const registry = options.registry as Registry;
  const body = await readJsonBody(req);
  const id = typeof body.id === "string" ? body.id : "";
  if (id === "")
    throw new GalleryError(
      400,
      "gallery_bad_request",
      "a removal names an extension identifier",
    );
  const results = await withExtensionsChannel(options.runtime, async (channel) => {
    const target = (await channel.installed()).find(
      (extension) => identifierOf(extension) === id,
    );
    if (!target)
      throw new GalleryError(404, "gallery_not_installed", `${id} is not installed`);
    const version = versionOf(target);
    try {
      await channel.uninstall(target);
      return [{ id, version, ok: true }];
    } catch (error) {
      return [{ id, version, ok: false, error: reasonOf(error) }];
    }
  });
  writeJson(res, 200, { registry: registry.label, results });
}

/** Answers a `/gallery/*` request; the caller has already checked readiness. */
export async function answerGallery(
  req: IncomingMessage,
  res: ServerResponse,
  options: GalleryOptions,
): Promise<void> {
  const url = new URL(req.url ?? "/", "http://gallery.invalid");
  const path = url.pathname;
  const method = req.method ?? "GET";
  try {
    if (!options.registry)
      throw new GalleryError(
        503,
        "gallery_not_configured",
        "no extension registry is configured",
      );
    if (path === "/gallery/search") {
      if (method !== "GET") return refuseMethod(res, "GET");
      await answerSearch(res, url, options);
      return;
    }
    if (path === "/gallery/icon") {
      if (method !== "GET") return refuseMethod(res, "GET");
      await answerIcon(res, url, options);
      return;
    }
    if (path.startsWith("/gallery/extensions/")) {
      if (method !== "GET") return refuseMethod(res, "GET");
      await answerDetail(res, path, options);
      return;
    }
    if (path === "/gallery/install") {
      if (method !== "POST") return refuseMethod(res, "POST");
      await answerInstall(req, res, options);
      return;
    }
    if (path === "/gallery/uninstall") {
      if (method !== "POST") return refuseMethod(res, "POST");
      await answerUninstall(req, res, options);
      return;
    }
    throw new GalleryError(404, "gallery_not_found", `no gallery route at ${path}`);
  } catch (error) {
    writeError(res, error);
  }
}
