/**
 * Client for the server's VS Code extension host management API
 * (`/api/vscode`, change add-vscode-server-settings).
 *
 * `GET /status` is the only view of the supervisor's state; `GET /logs` carries
 * the server's own output, which no other route exposes. The two POST routes
 * park and resume the supervisor, so a stopped server stays stopped until a
 * start is requested.
 *
 * Payloads are validated with hand-written shape guards in `lspApi.ts`'s
 * style: anything malformed throws a plain `Error`, so a bad response degrades
 * to the same "unavailable" state as a missing one.
 */

import { apiUrl } from "./apiUrl";

export type VscodeState =
  | "not_configured"
  | "starting"
  | "running"
  | "stopped"
  | "failed";

export interface VscodeStatus {
  configured: boolean;
  state: VscodeState;
  pid: number | null;
  baseUrl: string | null;
  relayAddress: string | null;
  restarts: number;
  lastError: string | null;
  /**
   * The server's opt-in for ttyx's own browser extension host. Absent on a
   * payload that predates the flag, which reads as off.
   */
  browserExtensionHost?: boolean;
  /** The extensions directory the resource route serves, as an absolute path. */
  extensionsDir?: string;
  /**
   * The runtime package's built-in extensions directory, as an absolute path.
   * The resource route serves that root beside the extensions directory.
   */
  builtinExtensionsDir?: string;
}

export interface VscodeLogLine {
  id: number;
  /** `stdout`, `stderr` or `supervisor`. */
  stream: string;
  text: string;
}

interface VscodeApiErrorBody {
  error?: string;
  message?: string;
}

export class VscodeApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, body: VscodeApiErrorBody) {
    super(body.message ?? `VS Code server request failed: ${status}`);
    this.name = "VscodeApiError";
    this.status = status;
    this.code = body.error ?? "request_failed";
  }
}

const STATES: readonly VscodeState[] = [
  "not_configured",
  "starting",
  "running",
  "stopped",
  "failed",
];

function object(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`${label} response is malformed.`);
  }
  return value as Record<string, unknown>;
}

function boolean(value: unknown, label: string): boolean {
  if (typeof value !== "boolean") {
    throw new Error(`${label} response is malformed.`);
  }
  return value;
}

function optionalBoolean(value: unknown, label: string): boolean | undefined {
  if (value === undefined) return undefined;
  return boolean(value, label);
}

function optionalString(value: unknown, label: string): string | undefined {
  if (value === undefined) return undefined;
  const text = nullableString(value, label);
  if (text === null) throw new Error(`${label} response is malformed.`);
  return text;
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

export function parseVscodeStatus(value: unknown): VscodeStatus {
  const response = object(value, "VS Code status");
  const state = string(response.state, "VS Code status");
  if (!STATES.includes(state as VscodeState)) {
    throw new Error("VS Code status response is malformed.");
  }
  return {
    configured: boolean(response.configured, "VS Code status"),
    state: state as VscodeState,
    pid: nullableNumber(response.pid, "VS Code status"),
    baseUrl: nullableString(response.baseUrl, "VS Code status"),
    relayAddress: nullableString(response.relayAddress, "VS Code status"),
    restarts: number(response.restarts, "VS Code status"),
    lastError: nullableString(response.lastError, "VS Code status"),
    browserExtensionHost: optionalBoolean(
      response.browserExtensionHost,
      "VS Code status",
    ),
    extensionsDir: optionalString(response.extensionsDir, "VS Code status"),
    builtinExtensionsDir: optionalString(
      response.builtinExtensionsDir,
      "VS Code status",
    ),
  };
}

export function parseVscodeLogLines(value: unknown): VscodeLogLine[] {
  const response = object(value, "VS Code logs");
  if (!Array.isArray(response.lines)) {
    throw new Error("VS Code logs response is malformed.");
  }
  return response.lines.map((line) => {
    const entry = object(line, "VS Code logs");
    return {
      id: number(entry.id, "VS Code logs"),
      stream: string(entry.stream, "VS Code logs"),
      text: string(entry.text, "VS Code logs"),
    };
  });
}

async function request<T>(
  path: string,
  init: RequestInit | undefined,
  parse: (value: unknown) => T,
): Promise<T> {
  const response = await fetch(apiUrl(`/api/vscode${path}`), init);
  if (!response.ok) {
    let body: VscodeApiErrorBody = {};
    try {
      body = (await response.json()) as VscodeApiErrorBody;
    } catch {
      // Keep a typed error when a proxy returns a non-JSON response.
    }
    throw new VscodeApiError(response.status, body);
  }
  return parse(await response.json());
}

export function fetchVscodeStatus(signal?: AbortSignal): Promise<VscodeStatus> {
  return request("/status", { signal }, parseVscodeStatus);
}

/** Every retained line newer than `after`. */
export function fetchVscodeLogs(
  after: number,
  signal?: AbortSignal,
): Promise<VscodeLogLine[]> {
  return request(`/logs?after=${after}`, { signal }, parseVscodeLogLines);
}

export function startVscodeServer(): Promise<VscodeStatus> {
  return request("/start", { method: "POST" }, parseVscodeStatus);
}

export function stopVscodeServer(): Promise<VscodeStatus> {
  return request("/stop", { method: "POST" }, parseVscodeStatus);
}

/**
 * Turn ttyx's browser extension host on or off. The server stores the choice
 * and restarts a running VS Code server so the pipe listener follows it; the
 * answer is the status as it stands after the change.
 */
export function setBrowserExtensionHost(
  enabled: boolean,
): Promise<VscodeStatus> {
  return request(
    "/browser-extension-host",
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ enabled }),
    },
    parseVscodeStatus,
  );
}
