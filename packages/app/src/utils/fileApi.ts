import { apiUrl } from "./apiUrl";

/**
 * The workspace file API — the client's half of the server's project-scoped
 * file endpoints.
 *
 * Every helper takes the project id as its FIRST argument, and it is
 * required: the server resolves a request against the root of the project
 * it names, so a call site that forgot the id would silently resolve
 * against the default project — wrong, but not broken. Making the
 * parameter required turns that omission into a compile error.
 */

export interface FileTreeEntry {
  name: string;
  path: string;
  type: "directory" | "file" | "other";
  size?: number;
  mtime: string;
}

export interface FileTreePage {
  path: string;
  entries: FileTreeEntry[];
  nextCursor?: string;
}

export interface FileSearchResult {
  files: FileTreeEntry[];
  complete: boolean;
  nextCursor?: string;
}

export interface TextFile {
  path: string;
  content: string;
  encoding: string;
  size: number;
  mtime: string;
  etag: string;
}

export interface FileMetadata {
  path: string;
  size: number;
  mtime: string;
  etag: string;
}

export type FileNavigationResult =
  | { state: "workspaceRoot"; path: string }
  | { state: "inWorkspace"; path: string }
  | { state: "outsideWorkspace" };

export interface FileApiErrorBody {
  error: string;
  message: string;
  path?: string;
}

export class FileApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly path?: string;

  constructor(status: number, body: FileApiErrorBody) {
    super(body.message);
    this.name = "FileApiError";
    this.status = status;
    this.code = body.error;
    this.path = body.path;
  }
}

export class FileConflictError extends FileApiError {
  constructor(status: number, body: FileApiErrorBody) {
    super(status, body);
    this.name = "FileConflictError";
  }
}

function parseFileNavigation(value: unknown): FileNavigationResult {
  if (!value || typeof value !== "object" || !("state" in value)) {
    throw new Error("File navigation response is malformed.");
  }
  const response = value as { state?: unknown; path?: unknown };
  if (response.state === "outsideWorkspace") return { state: response.state };
  if (
    (response.state === "workspaceRoot" || response.state === "inWorkspace") &&
    typeof response.path === "string"
  ) {
    return { state: response.state, path: response.path };
  }
  throw new Error("File navigation response is malformed.");
}

export interface WatchEvent {
  kind: "create" | "modify" | "delete" | "rename" | "resync-required" | "error";
  path: string;
  oldPath?: string;
  sessionId?: string;
  message?: string;
}

async function parseFileApiErrorBody(
  response: Response,
): Promise<Partial<FileApiErrorBody>> {
  try {
    return (await response.json()) as Partial<FileApiErrorBody>;
  } catch {
    // Keep a useful typed error when a proxy returns a non-JSON response.
    return {};
  }
}

async function throwFileApiError(response: Response): Promise<never> {
  const body = await parseFileApiErrorBody(response);
  throw new FileApiError(response.status, {
    error: body.error ?? "request_failed",
    message: body.message ?? `File request failed: ${response.status}`,
    path: body.path,
  });
}

/**
 * Error mapping for the mutation clients (mkdir/rename/delete): structured
 * body parsing like `throwFileApiError`, plus HTTP 409 → `FileConflictError`
 * the way `saveFileText` does, so callers can special-case "already exists".
 */
async function throwFileMutationError(
  response: Response,
  fallbackPath: string,
): Promise<never> {
  const body = await parseFileApiErrorBody(response);
  if (response.status === 409) {
    throw new FileConflictError(response.status, {
      error: body.error ?? "conflict",
      message: body.message ?? "The target path already exists.",
      path: body.path ?? fallbackPath,
    });
  }
  throw new FileApiError(response.status, {
    error: body.error ?? "request_failed",
    message: body.message ?? `File request failed: ${response.status}`,
    path: body.path,
  });
}

/**
 * Normalize a workspace-relative path for the file API.
 *
 * The client mirrors the server's `relative_path` contract: an absolute
 * path, a home shorthand, a platform prefix or a parent traversal is
 * rejected rather than rewritten. Stripping the leading slash instead would
 * silently re-point "/etc/passwd" at the relative "etc/passwd" and change
 * what the request means on its way to the server.
 */
export function normalizeFileApiPath(path: string): string {
  if (path === "") return "";

  const trimmed = path.trim();
  if (
    trimmed.startsWith("/") ||
    trimmed.startsWith("~") ||
    trimmed.includes("\\") ||
    trimmed.includes("\0")
  ) {
    throw new Error(`Invalid workspace path: ${path}`);
  }

  // A trailing slash is fine ("docs/"); the rest must be relative segments.
  const segments = trimmed.replace(/\/+$/, "").split("/");
  if (
    segments.some(
      (segment) => segment === "" || segment === "." || segment === "..",
    )
  ) {
    throw new Error(`Invalid workspace path: ${path}`);
  }

  if (/^[a-zA-Z]:/.test(trimmed)) {
    throw new Error(`Invalid workspace path: ${path}`);
  }

  return segments.join("/");
}

export function matchesFileNamePattern(name: string, pattern: string): boolean {
  if (pattern.length === 0) {
    return true;
  }

  if (!pattern.includes("*") && !pattern.includes("?")) {
    return name.includes(pattern);
  }

  const escaped = pattern
    .replace(/[|\\{}()[\]^$+./]/g, "\\$&")
    .replace(/\*/g, ".*")
    .replace(/\?/g, ".");

  const regex = new RegExp(`^${escaped}$`, "u");
  return regex.test(name);
}

export async function fetchFileTree(
  project: string,
  path = "",
  opts?: { limit?: number; cursor?: string; signal?: AbortSignal },
): Promise<FileTreePage> {
  const params = new URLSearchParams({ project });
  if (path) params.set("path", normalizeFileApiPath(path));
  if (opts?.limit) params.set("limit", String(opts.limit));
  if (opts?.cursor) params.set("cursor", opts.cursor);

  const response = await fetch(apiUrl(`/api/files/tree?${params.toString()}`), {
    signal: opts?.signal,
  });
  if (!response.ok) {
    await throwFileApiError(response);
  }
  return (await response.json()) as FileTreePage;
}

export async function resolveFileNavigation(
  project: string,
  cwd: string,
  opts?: { signal?: AbortSignal },
): Promise<FileNavigationResult> {
  const params = new URLSearchParams({ project, cwd });
  const response = await fetch(
    apiUrl(`/api/files/navigation?${params.toString()}`),
    {
      signal: opts?.signal,
    },
  );
  if (!response.ok) await throwFileApiError(response);
  return parseFileNavigation(await response.json());
}

export async function fetchFileText(
  project: string,
  path: string,
  opts?: { sessionId?: string; signal?: AbortSignal },
): Promise<TextFile> {
  const params = new URLSearchParams({
    project,
    path: normalizeFileApiPath(path),
  });
  if (opts?.sessionId) params.set("sessionId", opts.sessionId);
  const response = await fetch(apiUrl(`/api/files/text?${params.toString()}`), {
    signal: opts?.signal,
  });
  if (!response.ok) await throwFileApiError(response);
  return (await response.json()) as TextFile;
}

export async function saveFileText(
  project: string,
  path: string,
  content: string,
  etag: string,
  opts?: { sessionId?: string; signal?: AbortSignal },
): Promise<FileMetadata> {
  const params = new URLSearchParams({
    project,
    path: normalizeFileApiPath(path),
  });
  if (opts?.sessionId) params.set("sessionId", opts.sessionId);
  const response = await fetch(apiUrl(`/api/files/text?${params.toString()}`), {
    method: "PUT",
    headers: { "Content-Type": "text/plain; charset=utf-8", "If-Match": etag },
    body: content,
    signal: opts?.signal,
  });
  if (!response.ok) {
    if (response.status === 409) {
      let body: Partial<FileApiErrorBody> = {};
      try {
        body = (await response.json()) as Partial<FileApiErrorBody>;
      } catch {
        // Fall through to the typed conflict with a default message.
      }
      throw new FileConflictError(response.status, {
        error: body.error ?? "file_changed",
        message: body.message ?? "The file changed since it was read.",
        path: body.path ?? normalizeFileApiPath(path),
      });
    }
    await throwFileApiError(response);
  }
  return (await response.json()) as FileMetadata;
}

export function createFileDownloadUrl(
  project: string,
  path: string,
  sessionId?: string,
): string {
  const params = new URLSearchParams({
    project,
    path: normalizeFileApiPath(path),
  });
  if (sessionId) params.set("sessionId", sessionId);
  return apiUrl(`/api/files/download?${params.toString()}`);
}

export const buildFileDownloadUrl = createFileDownloadUrl;

export async function uploadWorkspaceFile(
  project: string,
  path: string,
  body: BodyInit,
  opts?: { sessionId?: string; createOnly?: boolean; signal?: AbortSignal },
): Promise<FileMetadata> {
  const params = new URLSearchParams({
    project,
    path: normalizeFileApiPath(path),
  });
  if (opts?.sessionId) params.set("sessionId", opts.sessionId);
  const headers: Record<string, string> = {};
  if (opts?.createOnly) headers["If-None-Match"] = "*";
  const response = await fetch(
    apiUrl(`/api/files/upload?${params.toString()}`),
    {
      method: "POST",
      headers,
      body,
      signal: opts?.signal,
    },
  );
  if (!response.ok) await throwFileApiError(response);
  return (await response.json()) as FileMetadata;
}

/** Response of the mutation endpoints: the affected workspace-relative path. */
export interface FilePathResult {
  path: string;
}

/**
 * POST /api/files/mkdir — create a directory (and any missing intermediates)
 * under the workspace root. An existing final component is a 409 conflict and
 * surfaces as `FileConflictError`.
 */
export async function createWorkspaceDirectory(
  project: string,
  path: string,
  opts?: { signal?: AbortSignal },
): Promise<FilePathResult> {
  const normalized = normalizeFileApiPath(path);
  const params = new URLSearchParams({ project, path: normalized });
  const response = await fetch(
    apiUrl(`/api/files/mkdir?${params.toString()}`),
    {
      method: "POST",
      signal: opts?.signal,
    },
  );
  if (!response.ok) await throwFileMutationError(response, normalized);
  return (await response.json()) as FilePathResult;
}

/**
 * POST /api/files/rename — move a file or directory (carrying its subtree)
 * to a new workspace-relative path. A missing source is a 404; an occupied
 * destination is a 409 conflict (`FileConflictError`).
 */
export async function renameWorkspacePath(
  project: string,
  path: string,
  newPath: string,
  opts?: { signal?: AbortSignal },
): Promise<FilePathResult> {
  const source = normalizeFileApiPath(path);
  const target = normalizeFileApiPath(newPath);
  const response = await fetch(apiUrl("/api/files/rename"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ project, path: source, newPath: target }),
    signal: opts?.signal,
  });
  if (!response.ok) await throwFileMutationError(response, source);
  return (await response.json()) as FilePathResult;
}

/**
 * DELETE /api/files/text — delete a file. With `recursive`, a directory and
 * everything beneath it is deleted (opt-in `recursive=1`, same flag pattern
 * as `mkdir=1` on upload); without it, directories are still rejected.
 */
export async function deleteWorkspacePath(
  project: string,
  path: string,
  opts?: { recursive?: boolean; signal?: AbortSignal },
): Promise<FilePathResult> {
  const normalized = normalizeFileApiPath(path);
  const params = new URLSearchParams({ project, path: normalized });
  if (opts?.recursive) params.set("recursive", "1");
  const response = await fetch(apiUrl(`/api/files/text?${params.toString()}`), {
    method: "DELETE",
    signal: opts?.signal,
  });
  if (!response.ok) await throwFileMutationError(response, normalized);
  return (await response.json()) as FilePathResult;
}

export const readFileText = fetchFileText;
export const writeFileText = saveFileText;
export const getFileDownloadUrl = createFileDownloadUrl;
export const uploadFile = uploadWorkspaceFile;

export async function searchWorkspaceFiles(
  project: string,
  name: string,
  path = "",
  opts?: { limit?: number; cursor?: string; signal?: AbortSignal },
): Promise<FileSearchResult> {
  const params = new URLSearchParams({ project, name });
  if (path) params.set("path", normalizeFileApiPath(path));
  if (opts?.limit) params.set("limit", String(opts.limit));
  if (opts?.cursor) params.set("cursor", opts.cursor);

  const response = await fetch(
    apiUrl(`/api/files/search?${params.toString()}`),
    {
      signal: opts?.signal,
    },
  );
  if (!response.ok) {
    await throwFileApiError(response);
  }
  return (await response.json()) as FileSearchResult;
}

// ─── Workspace content search and verified replace ──────────────────────────
// (add-workspace-content-search; see the change's design for the contract:
// line-oriented matches grouped by file, etags captured at search time,
// cursor continuation, and per-file replace outcomes.)

/** One line-oriented content match. `line` and `column` are 1-based; `start`
 * and `end` are absolute byte offsets in the file (end-exclusive), so the
 * matched bytes are `content[start:end]`. */
export interface ContentSearchMatch {
  line: number;
  column: number;
  match: string;
  lineText: string;
  start: number;
  end: number;
}

/** One file's group in a content search page. `matches` is capped server-side;
 * when capped, `truncated` is true and `totalMatches` holds the true count. */
export interface ContentSearchFile {
  path: string;
  etag: string;
  totalMatches: number;
  truncated: boolean;
  matches: ContentSearchMatch[];
}

export interface ContentSearchPage {
  files: ContentSearchFile[];
  complete: boolean;
  nextCursor?: string;
  /** Files skipped because they are not valid UTF-8. */
  skippedBinary: number;
  /** Files skipped because they exceed the server's text size limit. */
  skippedLarge: number;
}

export interface ContentSearchOptions {
  /** Limit the search to a workspace-relative directory. */
  path?: string;
  matchCase?: boolean;
  wholeWord?: boolean;
  regex?: boolean;
  /** Comma-separated patterns matched against workspace-relative paths. */
  include?: string;
  exclude?: string;
  limit?: number;
  cursor?: string;
  signal?: AbortSignal;
}

/** GET /api/files/content/search — grouped, bounded content matches. */
export async function searchWorkspaceContent(
  project: string,
  query: string,
  opts?: ContentSearchOptions,
): Promise<ContentSearchPage> {
  const params = new URLSearchParams({ project, query });
  if (opts?.path) params.set("path", normalizeFileApiPath(opts.path));
  if (opts?.matchCase) params.set("matchCase", "1");
  if (opts?.wholeWord) params.set("wholeWord", "1");
  if (opts?.regex) params.set("regex", "1");
  if (opts?.include) params.set("include", opts.include);
  if (opts?.exclude) params.set("exclude", opts.exclude);
  if (opts?.limit) params.set("limit", String(opts.limit));
  if (opts?.cursor) params.set("cursor", opts.cursor);

  const response = await fetch(apiUrl(`/api/files/content/search?${params}`), {
    signal: opts?.signal,
  });
  if (!response.ok) {
    await throwFileApiError(response);
  }
  return (await response.json()) as ContentSearchPage;
}

/** One verified edit: byte-offset range (end-exclusive) plus replacement
 * text. Ranges come from search matches; the server applies them in
 * descending offset order, expanding `$1`/`${name}` for regex searches. */
export interface ReplaceEdit {
  start: number;
  end: number;
  replacement: string;
}

export interface ReplaceFileRequest {
  path: string;
  etag: string;
  edits: ReplaceEdit[];
}

type ReplaceFileResultReplaced = {
  path: string;
  status: "replaced";
  etag: string;
};
type ReplaceFileResultConflict = { path: string; status: "conflict" };
type ReplaceFileResultError = {
  path: string;
  status: "error";
  code: string;
  message: string;
};

export type ReplaceFileResult =
  | ReplaceFileResultReplaced
  | ReplaceFileResultConflict
  | ReplaceFileResultError;

export interface ReplaceResult {
  results: ReplaceFileResult[];
}

export interface ReplaceOptions {
  /** Query context, required for `$` capture expansion on regex searches. */
  query?: string;
  matchCase?: boolean;
  wholeWord?: boolean;
  regex?: boolean;
  signal?: AbortSignal;
}

/**
 * POST /api/files/content/replace — apply reviewed edits with per-file etag
 * verification. Every file reports its own outcome (`replaced` with the new
 * etag, `conflict`, or `error`); a rejected file is never partially applied.
 */
export async function replaceWorkspaceContent(
  project: string,
  files: ReplaceFileRequest[],
  opts?: ReplaceOptions,
): Promise<ReplaceResult> {
  const body: Record<string, unknown> = {
    project,
    files: files.map((file) => ({
      ...file,
      path: normalizeFileApiPath(file.path),
    })),
  };
  if (opts?.query !== undefined) body.query = opts.query;
  if (opts?.matchCase) body.matchCase = true;
  if (opts?.wholeWord) body.wholeWord = true;
  if (opts?.regex) body.regex = true;
  const response = await fetch(apiUrl("/api/files/content/replace"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: opts?.signal,
  });
  if (!response.ok) {
    await throwFileApiError(response);
  }
  return (await response.json()) as ReplaceResult;
}

export function createWatchUrl(
  project: string,
  path: string,
  sessionId?: string,
): string {
  const params = new URLSearchParams({ project });
  if (path) params.set("path", normalizeFileApiPath(path));
  if (sessionId) params.set("sessionId", sessionId);
  return apiUrl(`/api/files/watch?${params.toString()}`);
}

export function parseWatchEvent(line: string): WatchEvent | null {
  if (!line.trim()) return null;
  try {
    const payload = JSON.parse(line) as Partial<WatchEvent>;
    if (!payload.kind || !payload.path) return null;
    return payload as WatchEvent;
  } catch {
    return null;
  }
}
