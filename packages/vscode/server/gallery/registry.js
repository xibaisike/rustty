class GalleryError extends Error {
  status;
  code;
  constructor(status, code, message) {
    super(message);
    this.name = "GalleryError";
    this.status = status;
    this.code = code;
  }
}
const REDIRECTS = /* @__PURE__ */ new Set([301, 302, 303, 307, 308]);
const HASH_LIMIT = 4096;
const NAMESPACE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const VERSION = /^[A-Za-z0-9][A-Za-z0-9._+-]*$/;
function isSegment(value) {
  return NAMESPACE.test(value);
}
function asRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? value : null;
}
function text(value) {
  return typeof value === "string" && value !== "" ? value : null;
}
function count(value) {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}
function strings(value) {
  return Array.isArray(value) ? value.filter((entry) => typeof entry === "string") : [];
}
function messageOf(error) {
  return String(error?.message ?? error).slice(0, 300);
}
async function readCapped(response, cap) {
  const chunks = [];
  let total = 0;
  for await (const chunk of response.body ?? []) {
    total += chunk.byteLength;
    if (total > cap)
      throw new GalleryError(
        502,
        "gallery_too_large",
        `the registry answered more than ${cap} bytes`
      );
    chunks.push(Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}
function imageTypeOf(bytes) {
  const has = (at, ...signature) => signature.every((byte, index) => bytes[at + index] === byte);
  if (has(0, 137, 80, 78, 71, 13, 10, 26, 10))
    return "image/png";
  if (has(0, 255, 216, 255)) return "image/jpeg";
  if (has(0, 71, 73, 70, 56)) return "image/gif";
  if (has(0, 82, 73, 70, 70) && has(8, 87, 69, 66, 80))
    return "image/webp";
  if (has(0, 0, 0, 1, 0)) return "image/x-icon";
  return null;
}
class Registry {
  /** The configured base, always ending in a slash so paths append to it. */
  base;
  #fetch;
  #timeoutMs;
  #maxJsonBytes;
  #maxIconBytes;
  #maxRedirects;
  #cacheEntries;
  #basePath;
  #details = /* @__PURE__ */ new Map();
  #manifests = /* @__PURE__ */ new Map();
  #hashes = /* @__PURE__ */ new Map();
  constructor(options) {
    const base = new URL(options.base);
    if (base.protocol !== "http:" && base.protocol !== "https:")
      throw new GalleryError(
        400,
        "gallery_bad_registry",
        "the registry base must be an http(s) URL"
      );
    this.base = new URL(base.href.endsWith("/") ? base.href : `${base.href}/`);
    this.#basePath = this.base.pathname.replace(/\/+$/, "");
    this.#fetch = options.fetch ?? ((url, init) => fetch(url, init));
    this.#timeoutMs = options.timeoutMs ?? 15e3;
    this.#maxJsonBytes = options.maxJsonBytes ?? 4 * 1024 * 1024;
    this.#maxIconBytes = options.maxIconBytes ?? 2 * 1024 * 1024;
    this.#maxRedirects = options.maxRedirects ?? 5;
    this.#cacheEntries = options.cacheEntries ?? 500;
  }
  /** The base as a client shows it: no trailing slash, no query. */
  get label() {
    return `${this.base.origin}${this.#basePath}`;
  }
  async search(query = {}) {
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
        "the registry answered a search page this launcher cannot read"
      );
    const rows = Array.isArray(payload.extensions) ? payload.extensions : [];
    const extensions = rows.map((row) => this.#row(row)).filter((row) => row !== null);
    return {
      offset: count(payload.offset) ?? 0,
      totalSize: count(payload.totalSize) ?? extensions.length,
      extensions
    };
  }
  async detail(namespace, name, version) {
    const id = this.#identifier(namespace, name);
    const wanted = version ?? "latest";
    if (!VERSION.test(wanted))
      throw new GalleryError(
        400,
        "gallery_bad_version",
        `unusable version: ${wanted}`
      );
    return this.#cached(this.#details, `${id}@${wanted}`, async () => {
      const url = new URL(
        `api/${encodeURIComponent(namespace)}/${encodeURIComponent(name)}/${encodeURIComponent(wanted)}`,
        this.base
      );
      const payload = asRecord(await this.#json(url));
      const row = payload ? this.#row(payload) : null;
      if (!payload || !row)
        throw new GalleryError(
          502,
          "gallery_invalid",
          "the registry answered an extension detail this launcher cannot read"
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
        sha256: files ? this.#location(files.sha256) : null
      };
    });
  }
  /**
   * The extension's own manifest, or `null` when it cannot be read — a row
   * whose facts are unknown is better than a row that guesses them.
   */
  async manifestOf(detail) {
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
              "the registry answered a manifest this launcher cannot read"
            );
          return payload;
        }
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
  async hashOf(detail) {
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
              `the registry published an unreadable hash for ${detail.id}@${detail.version}`
            );
          return token.toLowerCase();
        }
      );
    } catch {
      return null;
    }
  }
  async icon(path) {
    const { contentType, bytes } = await this.#get(
      this.#pathLocation(path),
      this.#maxIconBytes
    );
    const type = contentType.split(";")[0].trim().toLowerCase();
    const image = type.startsWith("image/") ? type : imageTypeOf(bytes);
    if (!image)
      throw new GalleryError(
        502,
        "gallery_not_an_image",
        `the registry answered ${type} for an icon`
      );
    return { contentType: image, bytes };
  }
  /**
   * The archive's location, refused when the registry named none or named one
   * off the configured base — the download then never starts.
   */
  archiveLocation(detail) {
    if (!detail.download)
      throw new GalleryError(
        502,
        "gallery_location_refused",
        "the registry named no archive under the configured registry"
      );
    return detail.download;
  }
  /**
   * Streams a location under the base to `write`, capped, following the
   * registry's own redirects. An archive is written to disk as it arrives, so
   * a large one never has to fit in memory.
   */
  async stream(location, cap, write, timeoutMs = this.#timeoutMs) {
    if (!this.#onBase(location))
      throw new GalleryError(
        400,
        "gallery_location_refused",
        "a location must stay under the configured registry"
      );
    const response = await this.#respond(location, timeoutMs);
    const declared = Number(response.headers.get("content-length"));
    if (Number.isFinite(declared) && declared > cap)
      throw new GalleryError(
        502,
        "gallery_too_large",
        `the registry answered more than ${cap} bytes`
      );
    let total = 0;
    for await (const chunk of response.body ?? []) {
      total += chunk.byteLength;
      if (total > cap)
        throw new GalleryError(
          502,
          "gallery_too_large",
          `the registry answered more than ${cap} bytes`
        );
      await write(chunk);
    }
  }
  /**
   * A location the registry itself named. One that leaves the configured base
   * is dropped rather than fetched, so a row loses an icon or an archive
   * instead of the launcher reaching somewhere it was not pointed at.
   */
  #location(value) {
    if (typeof value !== "string" || value === "" || value.startsWith("//"))
      return null;
    let url;
    try {
      url = value.includes("://") ? new URL(value) : new URL(value, this.base.origin);
    } catch {
      return null;
    }
    return this.#onBase(url) ? url : null;
  }
  /** An absolute registry URL as the path a client may ask for again. */
  #path(value) {
    const url = this.#location(value);
    return url ? `${url.pathname}${url.search}` : null;
  }
  /** A caller-supplied path: registry-relative only, refused otherwise. */
  #pathLocation(value) {
    const refused = new GalleryError(
      400,
      "gallery_location_refused",
      "a gallery path must be relative to the configured registry"
    );
    if (!value.startsWith("/") || value.startsWith("//") || value.includes("://"))
      throw refused;
    let url;
    try {
      url = new URL(value, this.base.origin);
    } catch {
      throw refused;
    }
    if (!this.#onBase(url)) throw refused;
    return url;
  }
  #onBase(url) {
    return url.origin === this.base.origin && url.pathname.startsWith(this.#basePath);
  }
  #identifier(namespace, name) {
    if (!NAMESPACE.test(namespace) || !NAMESPACE.test(name))
      throw new GalleryError(
        400,
        "gallery_bad_identifier",
        "an extension identifier must be a namespace and a name"
      );
    return `${namespace}.${name}`;
  }
  #row(value) {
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
      deprecated: row.deprecated === true
    };
  }
  #cached(cache, key, load) {
    const held = cache.get(key);
    if (held) return held;
    const pending = load().catch((error) => {
      cache.delete(key);
      throw error;
    });
    cache.set(key, pending);
    while (cache.size > this.#cacheEntries) {
      const oldest = cache.keys().next().value;
      if (oldest === void 0) break;
      cache.delete(oldest);
    }
    return pending;
  }
  async #json(url) {
    const { bytes } = await this.#get(url, this.#maxJsonBytes);
    try {
      return JSON.parse(Buffer.from(bytes).toString("utf8"));
    } catch {
      throw new GalleryError(
        502,
        "gallery_invalid",
        "the registry answered something that is not JSON"
      );
    }
  }
  async #get(url, cap) {
    const response = await this.#respond(url);
    const declared = Number(response.headers.get("content-length"));
    if (Number.isFinite(declared) && declared > cap)
      throw new GalleryError(
        502,
        "gallery_too_large",
        `the registry answered more than ${cap} bytes`
      );
    return {
      contentType: response.headers.get("content-type") ?? "application/octet-stream",
      bytes: await readCapped(response, cap)
    };
  }
  /** The final response, after the registry's own redirects. */
  async #respond(url, timeoutMs = this.#timeoutMs) {
    let current = url;
    for (let hop = 0; hop <= this.#maxRedirects; hop++) {
      let response;
      try {
        response = await this.#fetch(current.href, {
          redirect: "manual",
          signal: AbortSignal.timeout(timeoutMs)
        });
      } catch (error) {
        throw new GalleryError(
          502,
          "gallery_unreachable",
          `the registry could not be reached: ${messageOf(error)}`
        );
      }
      if (REDIRECTS.has(response.status)) {
        const location = response.headers.get("location");
        if (!location)
          throw new GalleryError(
            502,
            "gallery_failed",
            "the registry redirected without a location"
          );
        const next = new URL(location, current);
        if (next.protocol !== "http:" && next.protocol !== "https:")
          throw new GalleryError(
            502,
            "gallery_failed",
            "the registry redirected to a scheme that is not http(s)"
          );
        current = next;
        continue;
      }
      if (response.status === 404)
        throw new GalleryError(
          404,
          "gallery_not_found",
          `the registry has no ${current.pathname}`
        );
      if (response.status < 200 || response.status >= 300)
        throw new GalleryError(
          502,
          "gallery_failed",
          `the registry answered ${response.status}`
        );
      return response;
    }
    throw new GalleryError(
      502,
      "gallery_failed",
      "the registry redirected too many times"
    );
  }
}
export {
  GalleryError,
  Registry,
  isSegment
};
