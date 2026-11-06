/**
 * FileStorage port + implementations (change add-agent-notebook-mvp, task 8.1).
 *
 * The persistence seam for notebook.md and runs/*.ndjson: everything above
 * this layer (docCodec, task 8.3 recovery, task 5 wiring) codes against the
 * port; tests use `InMemoryFileStorage`; the dev harness and app use
 * `createHttpFileStorage` bound to the REAL workspace file API of the ttyd
 * server (src/file_service/http.rs):
 *
 * - `GET  {base}/api/files/text?path=<rel>`   → `{path, content, encoding,
 *   size, mtime, etag}`; 404 `{error:"not_found"}` for missing files.
 * - `PUT  {base}/api/files/text?path=<rel>`   → body = RAW file bytes,
 *   `If-Match: <etag>` header REQUIRED (server compares against the current
 *   etag; mismatch → 409 `{error:"file_changed"}`); responds `FileMetadata`
 *   `{path, size, mtime, etag}`. Only updates EXISTING files.
 * - `POST {base}/api/files/upload?path=<rel>` → body = RAW bytes, creates or
 *   atomically overwrites; `If-None-Match: *` makes it create-only (exists →
 *   409 `{error:"conflict"}`). Responds `FileMetadata`.
 *
 * Version semantics of the port: `version` is the server etag. `writeText`
 * with `expected` uses the optimistic PUT path; without it, the unconditional
 * upload path; `expected === "*"` means create-only. Auth mirrors
 * runtime/transport.ts: `Authorization: Basic <token>` from the injected
 * provider (bind it with runtime's `fetchAuthToken` against
 * `GET {base}/token`, the main-app flow).
 */

/** Result of a successful read; `version` feeds writeText's `expected`. */
export interface FileReadResult {
  content: string;
  version?: string;
}

/**
 * Text-file persistence port. Paths are workspace-relative (the server's
 * file API resolves them under its --file-root and rejects escapes).
 */
export interface FileStorage {
  /** Read a text file; `null` when it does not exist. */
  readText(path: string): Promise<FileReadResult | null>;
  /**
   * Write text, returning the new version.
   * - `expected` omitted: unconditional create-or-overwrite.
   * - `expected` = a version from readText: fails with `file_changed` when
   *   the stored file moved on (optimistic concurrency).
   * - `expected` = `"*"`: create-only, fails with `conflict` when present.
   */
  writeText(path: string, content: string, expected?: string): Promise<string>;
  /**
   * Delete a regular file (change add-notebook-run-history, task 5.1).
   * Throws FileStorageError code `not_found` when the file does not exist.
   */
  deleteFile(path: string): Promise<void>;
  /**
   * Read up to `length` raw bytes starting at `offset` (change
   * add-notebook-run-history, task 4.1): the escape hatch for files beyond
   * the text API's size limit. Returns fewer bytes at EOF (zero at or past
   * the end). Throws FileStorageError code `not_found` for missing files.
   */
  readRange(path: string, offset: number, length: number): Promise<Uint8Array>;
}

/** Storage failure with the server's (or the in-memory store's) error code. */
export class FileStorageError extends Error {
  readonly code: string;
  readonly status?: number;
  readonly path?: string;

  constructor(
    code: string,
    message: string,
    init: { status?: number; path?: string; cause?: unknown } = {},
  ) {
    super(message, init.cause !== undefined ? { cause: init.cause } : undefined);
    this.name = "FileStorageError";
    this.code = code;
    this.status = init.status;
    this.path = init.path;
  }
}

// ---------------------------------------------------------------------------
// In-memory implementation (tests, stories, offline drafts)
// ---------------------------------------------------------------------------

export class InMemoryFileStorage implements FileStorage {
  #files = new Map<string, { content: string; version: number }>();

  /** Test/inspection hook: true when a path exists. */
  has(path: string): boolean {
    return this.#files.has(path);
  }

  async readText(path: string): Promise<FileReadResult | null> {
    const file = this.#files.get(path);
    if (!file) return null;
    return { content: file.content, version: String(file.version) };
  }

  async writeText(path: string, content: string, expected?: string): Promise<string> {
    const current = this.#files.get(path);
    if (expected !== undefined) {
      if (expected === "*") {
        if (current) {
          throw new FileStorageError("conflict", `The destination already exists: ${path}`, { path });
        }
      } else {
        if (!current) {
          throw new FileStorageError("not_found", `No such file: ${path}`, { path });
        }
        if (String(current.version) !== expected) {
          throw new FileStorageError("file_changed", `The file changed since it was read: ${path}`, {
            path,
          });
        }
      }
    }
    const version = (current?.version ?? 0) + 1;
    this.#files.set(path, { content, version });
    return String(version);
  }

  async deleteFile(path: string): Promise<void> {
    if (!this.#files.delete(path)) {
      throw new FileStorageError("not_found", `No such file: ${path}`, { path });
    }
  }

  async readRange(path: string, offset: number, length: number): Promise<Uint8Array> {
    const file = this.#files.get(path);
    if (!file) {
      throw new FileStorageError("not_found", `No such file: ${path}`, { path });
    }
    const bytes = new TextEncoder().encode(file.content);
    return bytes.slice(offset, offset + Math.max(0, length));
  }
}

// ---------------------------------------------------------------------------
// HTTP binding to the workspace file API
// ---------------------------------------------------------------------------

export interface HttpFileStorageOptions {
  /** Server origin (e.g. "http://127.0.0.1:7681"); default same-origin. */
  baseUrl?: string;
  /** Server `--base-path` prefix (e.g. "/mounted"); default "". */
  basePath?: string;
  /** Basic-auth token provider (same token the WS attach carries). */
  getToken?: () => string | undefined | Promise<string | undefined>;
  fetchImpl?: typeof globalThis.fetch;
}

interface ServerTextFile {
  path?: string;
  content?: string;
  encoding?: string;
  size?: number;
  mtime?: string;
  etag?: string;
}

interface ServerFileMetadata {
  path?: string;
  size?: number;
  mtime?: string;
  etag?: string;
}

interface ServerErrorBody {
  error?: string;
  message?: string;
  path?: string;
}

export function createHttpFileStorage(options: HttpFileStorageOptions = {}): FileStorage {
  const base = `${options.baseUrl ?? ""}${(options.basePath ?? "").replace(/\/+$/, "")}`;
  const doFetch = async (url: string, init: RequestInit): Promise<Response> => {
    const fetchImpl = options.fetchImpl ?? globalThis.fetch;
    const headers = new Headers(init.headers);
    const token = await options.getToken?.();
    if (token !== undefined) headers.set("authorization", `Basic ${token}`);
    try {
      return await fetchImpl(url, { ...init, headers });
    } catch (error) {
      throw new FileStorageError("transport", `fetch ${init.method ?? "GET"} ${url} failed`, {
        cause: error,
      });
    }
  };

  const errorFromBody = async (response: Response, path: string): Promise<FileStorageError> => {
    const body = (await tryParseJson(await response.text())) as ServerErrorBody | null;
    return new FileStorageError(
      body?.error ?? `http_${response.status}`,
      body?.message ?? response.statusText,
      { status: response.status, path: body?.path ?? path },
    );
  };

  const textUrl = (path: string): string =>
    `${base}/api/files/text?path=${encodeURIComponent(path)}`;
  // Uploads opt into the server's directory-ensure param (file-service
  // `mkdir=1`): first saves of notes/book.md and runs/<runId>.ndjson sidecars
  // create their parent directories inside the workspace root instead of
  // failing path_not_directory. Opt-in per request — other endpoints and
  // the default upload behavior are unchanged.
  const uploadUrl = (path: string): string =>
    `${base}/api/files/upload?path=${encodeURIComponent(path)}&mkdir=1`;
  const downloadUrl = (path: string): string =>
    `${base}/api/files/download?path=${encodeURIComponent(path)}`;

  return {
    async readText(path: string): Promise<FileReadResult | null> {
      const response = await doFetch(textUrl(path), { method: "GET" });
      if (response.status === 404) return null;
      if (!response.ok) throw await errorFromBody(response, path);
      const file = (await tryParseJson(await response.text())) as ServerTextFile | null;
      if (file === null || typeof file.content !== "string") {
        throw new FileStorageError("bad_response", `malformed text response for ${path}`, { path });
      }
      return { content: file.content, version: file.etag };
    },

    async writeText(path: string, content: string, expected?: string): Promise<string> {
      let response: Response;
      if (expected === undefined) {
        // Unconditional create-or-overwrite (the text PUT cannot create).
        response = await doFetch(uploadUrl(path), { method: "POST", body: content });
      } else if (expected === "*") {
        // Create-only upload.
        response = await doFetch(uploadUrl(path), {
          method: "POST",
          headers: { "if-none-match": "*" },
          body: content,
        });
      } else {
        // Optimistic-concurrency update of an existing file.
        response = await doFetch(textUrl(path), {
          method: "PUT",
          headers: { "if-match": expected },
          body: content,
        });
      }
      if (!response.ok) throw await errorFromBody(response, path);
      const metadata = (await tryParseJson(await response.text())) as ServerFileMetadata | null;
      if (metadata === null || typeof metadata.etag !== "string") {
        throw new FileStorageError("bad_response", `malformed write response for ${path}`, { path });
      }
      return metadata.etag;
    },

    async deleteFile(path: string): Promise<void> {
      // DELETE on the existing text route (change add-notebook-run-history
      // 5.1); the server's structured 404 body maps to `not_found` via
      // errorFromBody like any other failure.
      const response = await doFetch(textUrl(path), { method: "DELETE" });
      if (!response.ok) throw await errorFromBody(response, path);
    },

    async readRange(path: string, offset: number, length: number): Promise<Uint8Array> {
      if (length <= 0) return new Uint8Array(0);
      const response = await doFetch(downloadUrl(path), {
        method: "GET",
        headers: { range: `bytes=${offset}-${offset + length - 1}` },
      });
      if (response.status === 416) return new Uint8Array(0); // at/past EOF
      if (!response.ok) throw await errorFromBody(response, path);
      const buffer = await response.arrayBuffer();
      const bytes = new Uint8Array(buffer);
      // A range-ignoring server returns 200 with the FULL body: slice it.
      return response.status === 200 ? bytes.slice(offset, offset + length) : bytes;
    },
  };
}

function tryParseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}
