/**
 * Client for the server's extension gallery routes (change
 * add-extension-marketplace): what the configured registry lists, and the two
 * mutations that install and remove an extension by identifier.
 *
 * A gallery read is independent of the extension host — the registry answers
 * whether or not a session runs — while the mutations travel the supervisor's
 * channel on the server, so they answer one outcome per extension: a removal
 * another extension depends on is an outcome, not a failed request.
 *
 * Payloads are validated with the hand-written shape guards `vscodeApi.ts`
 * uses, and a refusal is the typed `VscodeApiError` that module already
 * throws, so a caller reads one error shape for the whole API.
 */

import { apiUrl } from "./apiUrl";
import { VscodeApiError } from "./vscodeApi";

export interface GalleryEntry {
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
  /** A path relative to the registry, or null when the row has no icon. */
  readonly iconPath: string | null;
  readonly deprecated: boolean;
  readonly license: string | null;
  readonly categories: readonly string[];
  readonly tags: readonly string[];
  /** Whether ttyx's host would run it; null when the manifest was unreadable. */
  readonly runnable: boolean | null;
  /** Whether its engine range covers the runtime; null when unknown. */
  readonly compatible: boolean | null;
  readonly engineRange: string | null;
  readonly dependencies: readonly string[];
}

export interface GalleryPage {
  readonly registry: string;
  readonly offset: number;
  readonly totalSize: number;
  readonly extensions: readonly GalleryEntry[];
}

export interface GalleryDetail {
  readonly registry: string;
  readonly extension: GalleryEntry;
}

export interface GalleryOutcome {
  readonly id: string;
  readonly version: string | null;
  readonly ok: boolean;
  readonly error: string | null;
}

export interface GalleryResults {
  readonly registry: string;
  readonly results: readonly GalleryOutcome[];
}

function object(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`${label} response is malformed.`);
  }
  return value as Record<string, unknown>;
}

function nullableString(value: unknown, label: string): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== "string") {
    throw new Error(`${label} response is malformed.`);
  }
  return value;
}

function string(value: unknown, label: string): string {
  const text = nullableString(value, label);
  if (text === null) throw new Error(`${label} response is malformed.`);
  return text;
}

function boolean(value: unknown, label: string): boolean {
  if (typeof value !== "boolean") {
    throw new Error(`${label} response is malformed.`);
  }
  return value;
}

function nullableBoolean(value: unknown, label: string): boolean | null {
  if (value === null || value === undefined) return null;
  return boolean(value, label);
}

function number(value: unknown, label: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new Error(`${label} response is malformed.`);
  }
  return value;
}

function nullableNumber(value: unknown, label: string): number | null {
  if (value === null || value === undefined) return null;
  return number(value, label);
}

function strings(value: unknown, label: string): string[] {
  if (!Array.isArray(value)) {
    throw new Error(`${label} response is malformed.`);
  }
  return value.map((entry) => string(entry, label));
}

export function parseGalleryEntry(value: unknown): GalleryEntry {
  const entry = object(value, "Gallery entry");
  return {
    id: string(entry.id, "Gallery entry"),
    namespace: string(entry.namespace, "Gallery entry"),
    name: string(entry.name, "Gallery entry"),
    version: nullableString(entry.version, "Gallery entry"),
    displayName: nullableString(entry.displayName, "Gallery entry"),
    description: nullableString(entry.description, "Gallery entry"),
    publisher: string(entry.publisher, "Gallery entry"),
    publisherDisplayName: nullableString(
      entry.publisherDisplayName,
      "Gallery entry",
    ),
    verified: boolean(entry.verified, "Gallery entry"),
    downloadCount: nullableNumber(entry.downloadCount, "Gallery entry"),
    averageRating: nullableNumber(entry.averageRating, "Gallery entry"),
    timestamp: nullableString(entry.timestamp, "Gallery entry"),
    iconPath: nullableString(entry.iconPath, "Gallery entry"),
    deprecated: boolean(entry.deprecated, "Gallery entry"),
    license: nullableString(entry.license, "Gallery entry"),
    categories: strings(entry.categories, "Gallery entry"),
    tags: strings(entry.tags, "Gallery entry"),
    runnable: nullableBoolean(entry.runnable, "Gallery entry"),
    compatible: nullableBoolean(entry.compatible, "Gallery entry"),
    engineRange: nullableString(entry.engineRange, "Gallery entry"),
    dependencies: strings(entry.dependencies, "Gallery entry"),
  };
}

export function parseGalleryPage(value: unknown): GalleryPage {
  const response = object(value, "Gallery search");
  if (!Array.isArray(response.extensions)) {
    throw new Error("Gallery search response is malformed.");
  }
  return {
    registry: string(response.registry, "Gallery search"),
    offset: number(response.offset, "Gallery search"),
    totalSize: number(response.totalSize, "Gallery search"),
    extensions: response.extensions.map(parseGalleryEntry),
  };
}

export function parseGalleryDetail(value: unknown): GalleryDetail {
  const response = object(value, "Gallery detail");
  return {
    registry: string(response.registry, "Gallery detail"),
    extension: parseGalleryEntry(response.extension),
  };
}

export function parseGalleryResults(value: unknown): GalleryResults {
  const response = object(value, "Gallery results");
  if (!Array.isArray(response.results)) {
    throw new Error("Gallery results response is malformed.");
  }
  return {
    registry: string(response.registry, "Gallery results"),
    results: response.results.map((result) => {
      const outcome = object(result, "Gallery results");
      return {
        id: string(outcome.id, "Gallery results"),
        version: nullableString(outcome.version, "Gallery results"),
        ok: boolean(outcome.ok, "Gallery results"),
        error: nullableString(outcome.error, "Gallery results"),
      };
    }),
  };
}

async function request<T>(
  path: string,
  init: RequestInit | undefined,
  parse: (value: unknown) => T,
): Promise<T> {
  const response = await fetch(apiUrl(`/api/vscode${path}`), init);
  if (!response.ok) {
    let body: { error?: string; message?: string } = {};
    try {
      body = (await response.json()) as { error?: string; message?: string };
    } catch {
      // Keep a typed error when a proxy returns a non-JSON response.
    }
    throw new VscodeApiError(response.status, body);
  }
  return parse(await response.json());
}

/** One page of what the registry lists for `query`. */
export function fetchGallerySearch(
  query: string,
  offset: number,
  size: number,
  signal?: AbortSignal,
): Promise<GalleryPage> {
  const params = new URLSearchParams({
    query,
    offset: String(offset),
    size: String(size),
  });
  return request(
    `/gallery/search?${params.toString()}`,
    { signal },
    parseGalleryPage,
  );
}

export function fetchGalleryDetail(
  namespace: string,
  name: string,
  version?: string,
  signal?: AbortSignal,
): Promise<GalleryDetail> {
  const base = `/gallery/extensions/${encodeURIComponent(namespace)}/${encodeURIComponent(name)}`;
  const path =
    version === undefined ? base : `${base}/${encodeURIComponent(version)}`;
  return request(path, { signal }, parseGalleryDetail);
}

/** The proxied URL an icon's registry-relative path is served from. */
export function galleryIconUrl(path: string): string {
  return apiUrl(`/api/vscode/gallery/icon?path=${encodeURIComponent(path)}`);
}

export function installExtension(
  id: string,
  version?: string,
): Promise<GalleryResults> {
  return request(
    "/extensions/install",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(version === undefined ? { id } : { id, version }),
    },
    parseGalleryResults,
  );
}

export function uninstallExtension(id: string): Promise<GalleryResults> {
  return request(
    "/extensions/uninstall",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id }),
    },
    parseGalleryResults,
  );
}
