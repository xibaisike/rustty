import { wsUrl } from "../server/endpoint";
import { apiUrl } from "./apiUrl";

/**
 * Client for the server-owned language-server catalog (change
 * add-lsp-editor-integration, design D2/D10).
 *
 * `GET /api/lsp/servers` is the browser's only view of the registry — the
 * server owns preset definitions and the browser references presets by id.
 * The projection carries what the client needs (`id`, `name`, `languages`,
 * `initializationOptions`, `install`, `detected`); spawn-side `env` values and
 * memory budgets never leave the server (design D8).
 *
 * Payloads are validated with a hand-written shape guard in `themeApi.ts`'s
 * style: anything malformed throws a plain `Error`, so a bad catalog degrades
 * to the same "unavailable" state as a missing one rather than half-applying.
 */

/** The install hint a preset carries when its CLI is not on the PATH. */
export interface LspInstallHint {
  /** The command that installs the server, shown verbatim to the user. */
  command: string;
  /** Documentation URL for the server's installation instructions. */
  docsUrl: string;
}

/** One registry preset as the catalog endpoint projects it. */
export interface LspServer {
  id: string;
  name: string;
  /** File extension (no leading dot) → LSP languageId. */
  languages: Record<string, string>;
  /** The `initialize` options the server ships; `null` when absent. */
  initializationOptions: unknown;
  /** How to install the server; `null` when the preset states no hint. */
  install: LspInstallHint | null;
  /** Absolute path on the server when detected, else `null`. */
  detected: string | null;
}

/** Error body the catalog route answers with. */
export interface LspApiErrorBody {
  /** The server's error code (the wire's primary key). */
  error?: string;
  /** Alias accepted for symmetry with the appearance routes. */
  code?: string;
  message?: string;
}

export class LspApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, body: LspApiErrorBody) {
    super(body.message ?? `LSP catalog request failed: ${status}`);
    this.name = "LspApiError";
    this.status = status;
    this.code = body.error ?? body.code ?? "request_failed";
  }
}

// --- shape guards (themeApi.ts parse* style) -------------------------------

function object(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`${label} response is malformed.`);
  }
  return value as Record<string, unknown>;
}

function string(value: unknown, label: string): string {
  if (typeof value !== "string" || value.length === 0) {
    throw new Error(`${label} response is malformed.`);
  }
  return value;
}

function nullableString(value: unknown, label: string): string | null {
  if (value === null || value === undefined) return null;
  return string(value, label);
}

/**
 * A plain string→string map with non-empty keys and values (the extension →
 * languageId table). A preset with no map would never claim a file, so an
 * empty table is rejected as malformed rather than silently inert.
 */
function languageMap(value: unknown, label: string): Record<string, string> {
  const record = object(value, label);
  const entries = Object.entries(record);
  if (entries.length === 0) {
    throw new Error(`${label} response is malformed.`);
  }
  const result: Record<string, string> = {};
  for (const [extension, languageId] of entries) {
    if (extension.length === 0) {
      throw new Error(`${label} response is malformed.`);
    }
    result[extension] = string(languageId, label);
  }
  return result;
}

/**
 * `initializationOptions` is opaque JSON (`serde_json::Value` on the server):
 * any object, array, or scalar the operator wrote, or `null`/absent. It is
 * forwarded verbatim to `initialize`, never interpreted here.
 */
function initializationOptions(value: unknown): unknown {
  return value === undefined ? null : value;
}

function installHint(value: unknown, label: string): LspInstallHint | null {
  if (value === null || value === undefined) return null;
  const hint = object(value, label);
  return {
    command: string(hint.command, label),
    docsUrl: string(hint.docsUrl, label),
  };
}

function parseServer(value: unknown, label: string): LspServer {
  const server = object(value, label);
  return {
    id: string(server.id, label),
    name: string(server.name, label),
    languages: languageMap(server.languages, label),
    initializationOptions: initializationOptions(server.initializationOptions),
    install: installHint(server.install, label),
    detected: nullableString(server.detected, label),
  };
}

/** Validates the catalog payload; throws on any malformed entry. */
export function parseLspServers(value: unknown): LspServer[] {
  const label = "LSP catalog";
  const catalog = object(value, label);
  const list = catalog.servers;
  if (!Array.isArray(list)) {
    throw new Error(`${label} response is malformed.`);
  }
  return list.map((server) => parseServer(server, label));
}

// --- fetchers ---------------------------------------------------------------

async function parseErrorBody(response: Response): Promise<LspApiErrorBody> {
  try {
    return (await response.json()) as LspApiErrorBody;
  } catch {
    // Keep a typed error when a proxy returns a non-JSON response.
    return {};
  }
}

/** Fetches and validates the language-server catalog. */
export async function fetchLspServers(opts?: {
  signal?: AbortSignal;
}): Promise<LspServer[]> {
  const response = await fetch(apiUrl("/api/lsp/servers"), {
    signal: opts?.signal,
  });
  if (!response.ok) {
    throw new LspApiError(response.status, await parseErrorBody(response));
  }
  return parseLspServers(await response.json());
}

/**
 * Builds the WebSocket URL for one preset's session
 * (`/ws/lsp?preset=<id>&path=<workspace-relative file>`).
 *
 * `wsUrl` carries the endpoint's scheme and authority: a reverse-proxied mount
 * keeps the page's origin, while the desktop shell's remote server gets
 * `ws://127.0.0.1:<port>`.
 */
export function lspSocketUrl(presetId: string, path: string): string {
  const query = new URLSearchParams({ preset: presetId, path });
  return `${wsUrl("/ws/lsp")}?${query}`;
}
