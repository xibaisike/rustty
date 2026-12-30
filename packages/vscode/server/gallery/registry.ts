/**
 * The registry client behind the launcher's gallery routes: search, detail,
 * manifest and icon reads against one configured base URL. Every request
 * starts from a location under that base — a caller supplies identifiers and
 * registry-relative paths, never URLs — and only the registry's own redirects
 * are followed, within a bounded hop count.
 */

export class GalleryError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "GalleryError";
    this.status = status;
    this.code = code;
  }
}

/** The response surface this client needs, so a test can supply its own. */
export interface RegistryResponse {
  readonly status: number;
  readonly headers: { get(name: string): string | null };
  readonly body: AsyncIterable<Uint8Array> | null;
}

export type RegistryFetch = (
  url: string,
  init: { redirect: "manual"; signal: AbortSignal },
) => Promise<RegistryResponse>;

export interface RegistryOptions {
  /** The registry's base URL; a subpath is honoured. */
  readonly base: string | URL;
  readonly fetch?: RegistryFetch;
  readonly timeoutMs?: number;
  readonly maxJsonBytes?: number;
  readonly maxIconBytes?: number;
  readonly maxRedirects?: number;
  readonly cacheEntries?: number;
}

export interface SearchQuery {
  readonly query?: string;
  readonly offset?: number;
  readonly size?: number;
  readonly sortBy?: string;
}

export interface RegistryRow {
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
}

export interface RegistryDetail extends RegistryRow {
  readonly license: string | null;
  readonly categories: readonly string[];
  readonly tags: readonly string[];
  readonly targetPlatform: string | null;
  readonly preview: boolean;
  readonly manifestPath: string | null;
  /** The archive's location, or `null` when the registry named one off-base. */
  readonly download: URL | null;
  /**
   * Where the registry publishes this version's hash — a `.sha256` file, not
   * the digest itself — or `null` when it publishes none.
   */
  readonly sha256: URL | null;
}

export interface SearchPage {
  readonly offset: number;
  readonly totalSize: number;
  readonly extensions: readonly RegistryRow[];
}

const REDIRECTS = new Set([301, 302, 303, 307, 308]);
/** A published hash is a line of text; anything larger is not one. */
const HASH_LIMIT = 4096;
const NAMESPACE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const VERSION = /^[A-Za-z0-9][A-Za-z0-9._+-]*$/;

/** Whether a namespace or an extension name is one the registry can be asked for. */
export function isSegment(value: string): boolean {
  return NAMESPACE.test(value);
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function text(value: unknown): string | null {
  return typeof value === "string" && value !== "" ? value : null;
}

function count(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function strings(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((entry): entry is string => typeof entry === "string")
    : [];
}

function messageOf(error: unknown): string {
  return String((error as Error | null)?.message ?? error).slice(0, 300);
}

async function readCapped(
  response: RegistryResponse,
  cap: number,
): Promise<Uint8Array> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of response.body ?? []) {
    total += chunk.byteLength;
    if (total > cap)
      throw new GalleryError(
        502,
        "gallery_too_large",
        `the registry answered more than ${cap} bytes`,
      );
    chunks.push(Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

/**
 * What an icon's bytes are, for a registry whose CDN labels a file without
 * saying what it is: Open VSX answers `application/octet-stream` for a PNG.
 * Only a signature the bytes carry is trusted; text is never guessed at.
 */
function imageTypeOf(bytes: Uint8Array): string | null {
  const has = (at: number, ...signature: number[]) =>
    signature.every((byte, index) => bytes[at + index] === byte);
  if (has(0, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a))
    return "image/png";
  if (has(0, 0xff, 0xd8, 0xff)) return "image/jpeg";
  if (has(0, 0x47, 0x49, 0x46, 0x38)) return "image/gif";
  if (has(0, 0x52, 0x49, 0x46, 0x46) && has(8, 0x57, 0x45, 0x42, 0x50))
    return "image/webp";
  if (has(0, 0x00, 0x00, 0x01, 0x00)) return "image/x-icon";
  return null;
}

export class Registry {
  /** The configured base, always ending in a slash so paths append to it. */
  readonly base: URL;
  readonly #fetch: RegistryFetch;
  readonly #timeoutMs: number;
  readonly #maxJsonBytes: number;
  readonly #maxIconBytes: number;
  readonly #maxRedirects: number;
  readonly #cacheEntries: number;
  readonly #basePath: string;
  readonly #details = new Map<string, Promise<RegistryDetail>>();
  readonly #manifests = new Map<string, Promise<Record<string, unknown>>>();
  readonly #hashes = new Map<string, Promise<string>>();

  constructor(options: RegistryOptions) {
    const base = new URL(options.base);
    if (base.protocol !== "http:" && base.protocol !== "https:")
      throw new GalleryError(
        400,
        "gallery_bad_registry",
        "the registry base must be an http(s) URL",
      );
    this.base = new URL(base.href.endsWith("/") ? base.href : `${base.href}/`);
    this.#basePath = this.base.pathname.replace(/\/+$/, "");
    this.#fetch =
      options.fetch ??
      ((url, init) => fetch(url, init) as unknown as Promise<RegistryResponse>);
    this.#timeoutMs = options.timeoutMs ?? 15000;
    this.#maxJsonBytes = options.maxJsonBytes ?? 4 * 1024 * 1024;
    this.#maxIconBytes = options.maxIconBytes ?? 2 * 1024 * 1024;
    this.#maxRedirects = options.maxRedirects ?? 5;
    this.#cacheEntries = options.cacheEntries ?? 500;
  }

  /** The base as a client shows it: no trailing slash, no query. */
  get label(): string {
    return `${this.base.origin}${this.#basePath}`;
  }

  async search(query: SearchQuery = {}): Promise<SearchPage> {
    const url = new URL("api/-/search", this.base);
    url.searchParams.set("query", query.query ?? "");
    url.searchParams.set("offset", String(query.offset ?? 0));
    url.searchParams.set("size", String(query.size ?? 25));
    if (query.sortBy) url.searchParams.set("sortBy", query.sortBy);
    const payload = asRecord(await this.#json(url));
    if (!payload)
      throw new GalleryError(
        502,
        "gallery_invalid",
        "the registry answered a search page this launcher cannot read",
      );
    const rows = Array.isArray(payload.extensions) ? payload.extensions : [];
    const extensions = rows
      .map((row) => this.#row(row))
      .filter((row): row is RegistryRow => row !== null);
    return {
      offset: count(payload.offset) ?? 0,
      totalSize: count(payload.totalSize) ?? extensions.length,
      extensions,
    };
  }

  async detail(
    namespace: string,
    name: string,
    version?: string,
  ): Promise<RegistryDetail> {
    const id = this.#identifier(namespace, name);
    const wanted = version ?? "latest";
    if (!VERSION.test(wanted))
      throw new GalleryError(
        400,
        "gallery_bad_version",
        `unusable version: ${wanted}`,
      );
    return this.#cached(this.#details, `${id}@${wanted}`, async () => {
      const url = new URL(
        `api/${encodeURIComponent(namespace)}/${encodeURIComponent(name)}/${encodeURIComponent(wanted)}`,
        this.base,
      );
      const payload = asRecord(await this.#json(url));
      const row = payload ? this.#row(payload) : null;
      if (!payload || !row)
        throw new GalleryError(
          502,
          "gallery_invalid",
          "the registry answered an extension detail this launcher cannot read",
        );
      const files = asRecord(payload.files);
      return {
        ...row,
        license: text(payload.license),
        categories: strings(payload.categories),
        tags: strings(payload.tags),
        targetPlatform: text(payload.targetPlatform),
        preview: payload.preview === true,
        manifestPath: files ? this.#path(files.manifest) : null,
        download: files ? this.#location(files.download) : null,
        sha256: files ? this.#location(files.sha256) : null,
      };
    });
  }

  /**
   * The extension's own manifest, or `null` when it cannot be read — an
   * install that cannot read the dependencies an extension declares is
   * refused rather than guessed at.
   */
  async manifestOf(
    detail: RegistryDetail,
  ): Promise<Record<string, unknown> | null> {
    const manifestPath = detail.manifestPath;
    if (!manifestPath || !detail.version) return null;
    try {
      return await this.#cached(
        this.#manifests,
        `${detail.id}@${detail.version}`,
        async () => {
          const payload = asRecord(await this.#json(this.#pathLocation(manifestPath)));
          if (!payload)
            throw new GalleryError(
              502,
              "gallery_invalid",
              "the registry answered a manifest this launcher cannot read",
            );
          return payload;
        },
      );
    } catch {
      return null;
    }
  }

  /**
   * The hash the registry publishes for a version, read from the file its
   * detail names. `null` when the registry publishes none, or when that file
   * cannot be read — a version whose archive cannot be checked is not
   * installed, which is the point of asking.
   */
  async hashOf(detail: RegistryDetail): Promise<string | null> {
    const location = detail.sha256;
    if (!location) return null;
    try {
      return await this.#cached(
        this.#hashes,
        `${detail.id}@${detail.version}`,
        async () => {
          const { bytes } = await this.#get(location, HASH_LIMIT);
          const token = Buffer.from(bytes).toString("utf8").trim().split(/\s+/)[0];
          if (!/^[0-9a-fA-F]{64}$/.test(token))
            throw new GalleryError(
              502,
              "gallery_invalid",
              `the registry published an unreadable hash for ${detail.id}@${detail.version}`,
            );
          return token.toLowerCase();
        },
      );
    } catch {
      return null;
    }
  }

  async icon(path: string): Promise<{ contentType: string; bytes: Uint8Array }> {
    const { contentType, bytes } = await this.#get(
      this.#pathLocation(path),
      this.#maxIconBytes,
    );
    const type = contentType.split(";")[0].trim().toLowerCase();
    const image = type.startsWith("image/") ? type : imageTypeOf(bytes);
    if (!image)
      throw new GalleryError(
        502,
        "gallery_not_an_image",
        `the registry answered ${type} for an icon`,
      );
    return { contentType: image, bytes };
  }

  /**
   * The archive's location, refused when the registry named none or named one
   * off the configured base — the download then never starts.
   */
  archiveLocation(detail: RegistryDetail): URL {
    if (!detail.download)
      throw new GalleryError(
        502,
        "gallery_location_refused",
        "the registry named no archive under the configured registry",
      );
    return detail.download;
  }

  /**
   * Streams a location under the base to `write`, capped, following the
   * registry's own redirects. An archive is written to disk as it arrives, so
   * a large one never has to fit in memory.
   */
  async stream(
    location: URL,
    cap: number,
    write: (chunk: Uint8Array) => void | Promise<void>,
    timeoutMs = this.#timeoutMs,
  ): Promise<void> {
    if (!this.#onBase(location))
      throw new GalleryError(
        400,
        "gallery_location_refused",
        "a location must stay under the configured registry",
      );
    const response = await this.#respond(location, timeoutMs);
    const declared = Number(response.headers.get("content-length"));
    if (Number.isFinite(declared) && declared > cap)
      throw new GalleryError(
        502,
        "gallery_too_large",
        `the registry answered more than ${cap} bytes`,
      );
    let total = 0;
    for await (const chunk of response.body ?? []) {
      total += chunk.byteLength;
      if (total > cap)
        throw new GalleryError(
          502,
          "gallery_too_large",
          `the registry answered more than ${cap} bytes`,
        );
      await write(chunk);
    }
  }

  /**
   * A location the registry itself named. One that leaves the configured base
   * is dropped rather than fetched, so a row loses an icon or an archive
   * instead of the launcher reaching somewhere it was not pointed at.
   */
  #location(value: unknown): URL | null {
    if (typeof value !== "string" || value === "" || value.startsWith("//"))
      return null;
    let url: URL;
    try {
      url = value.includes("://") ? new URL(value) : new URL(value, this.base.origin);
    } catch {
      return null;
    }
    return this.#onBase(url) ? url : null;
  }

  /** An absolute registry URL as the path a client may ask for again. */
  #path(value: unknown): string | null {
    const url = this.#location(value);
    return url ? `${url.pathname}${url.search}` : null;
  }

  /** A caller-supplied path: registry-relative only, refused otherwise. */
  #pathLocation(value: string): URL {
    const refused = new GalleryError(
      400,
      "gallery_location_refused",
      "a gallery path must be relative to the configured registry",
    );
    if (!value.startsWith("/") || value.startsWith("//") || value.includes("://"))
      throw refused;
    let url: URL;
    try {
      url = new URL(value, this.base.origin);
    } catch {
      throw refused;
    }
    if (!this.#onBase(url)) throw refused;
    return url;
  }

  #onBase(url: URL): boolean {
    return (
      url.origin === this.base.origin && url.pathname.startsWith(this.#basePath)
    );
  }

  #identifier(namespace: string, name: string): string {
    if (!NAMESPACE.test(namespace) || !NAMESPACE.test(name))
      throw new GalleryError(
        400,
        "gallery_bad_identifier",
        "an extension identifier must be a namespace and a name",
      );
    return `${namespace}.${name}`;
  }

  #row(value: unknown): RegistryRow | null {
    const row = asRecord(value);
    if (!row) return null;
    const namespace = text(row.namespace);
    const name = text(row.name);
    if (!namespace || !name) return null;
    const files = asRecord(row.files);
    return {
      id: `${namespace}.${name}`,
      namespace,
      name,
      version: text(row.version),
      displayName: text(row.displayName),
      description: text(row.description),
      publisher: namespace,
      publisherDisplayName: text(row.namespaceDisplayName),
      verified: row.verified === true,
      downloadCount: count(row.downloadCount),
      averageRating: count(row.averageRating),
      timestamp: text(row.timestamp),
      iconPath: files ? this.#path(files.icon) : null,
      deprecated: row.deprecated === true,
    };
  }

  #cached<T>(
    cache: Map<string, Promise<T>>,
    key: string,
    load: () => Promise<T>,
  ): Promise<T> {
    const held = cache.get(key);
    if (held) return held;
    const pending = load().catch((error: unknown) => {
      cache.delete(key);
      throw error;
    });
    cache.set(key, pending);
    while (cache.size > this.#cacheEntries) {
      const oldest = cache.keys().next().value;
      if (oldest === undefined) break;
      cache.delete(oldest);
    }
    return pending;
  }

  async #json(url: URL): Promise<unknown> {
    const { bytes } = await this.#get(url, this.#maxJsonBytes);
    try {
      return JSON.parse(Buffer.from(bytes).toString("utf8")) as unknown;
    } catch {
      throw new GalleryError(
        502,
        "gallery_invalid",
        "the registry answered something that is not JSON",
      );
    }
  }

  async #get(
    url: URL,
    cap: number,
  ): Promise<{ contentType: string; bytes: Uint8Array }> {
    const response = await this.#respond(url);
    const declared = Number(response.headers.get("content-length"));
    if (Number.isFinite(declared) && declared > cap)
      throw new GalleryError(
        502,
        "gallery_too_large",
        `the registry answered more than ${cap} bytes`,
      );
    return {
      contentType: response.headers.get("content-type") ?? "application/octet-stream",
      bytes: await readCapped(response, cap),
    };
  }

  /** The final response, after the registry's own redirects. */
  async #respond(url: URL, timeoutMs = this.#timeoutMs): Promise<RegistryResponse> {
    let current = url;
    for (let hop = 0; hop <= this.#maxRedirects; hop++) {
      let response: RegistryResponse;
      try {
        response = await this.#fetch(current.href, {
          redirect: "manual",
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch (error) {
        throw new GalleryError(
          502,
          "gallery_unreachable",
          `the registry could not be reached: ${messageOf(error)}`,
        );
      }
      if (REDIRECTS.has(response.status)) {
        const location = response.headers.get("location");
        if (!location)
          throw new GalleryError(
            502,
            "gallery_failed",
            "the registry redirected without a location",
          );
        const next = new URL(location, current);
        if (next.protocol !== "http:" && next.protocol !== "https:")
          throw new GalleryError(
            502,
            "gallery_failed",
            "the registry redirected to a scheme that is not http(s)",
          );
        current = next;
        continue;
      }
      if (response.status === 404)
        throw new GalleryError(
          404,
          "gallery_not_found",
          `the registry has no ${current.pathname}`,
        );
      if (response.status < 200 || response.status >= 300)
        throw new GalleryError(
          502,
          "gallery_failed",
          `the registry answered ${response.status}`,
        );
      return response;
    }
    throw new GalleryError(
      502,
      "gallery_failed",
      "the registry redirected too many times",
    );
  }
}
