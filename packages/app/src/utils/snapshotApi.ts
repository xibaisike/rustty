import { apiUrl } from "./apiUrl";

export type SnapshotKind = "full" | "deep";

export interface SnapshotEntry {
  name: string;
  type: SnapshotKind;
  /** Size in kibibytes (server-rounded). */
  size: number;
  /** File mtime, seconds since the UNIX epoch. */
  createdAt: number;
}

export interface SnapshotDeepEligibility {
  eligible: boolean;
  /** Detected foreground app basename; null when the PTY is not started. */
  app: string | null;
}

export interface SnapshotListResponse {
  snapshots: SnapshotEntry[];
  deep: SnapshotDeepEligibility;
}

/** Typed failure for snapshot API calls, carrying the HTTP status so the UI
 * can distinguish eligibility (409), validation (422) and busy (503). */
export class SnapshotApiError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "SnapshotApiError";
    this.status = status;
  }
}

function object(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`${label} response is malformed.`);
  }
  return value as Record<string, unknown>;
}

function string(value: unknown, label: string): string {
  if (typeof value !== "string")
    throw new Error(`${label} response is malformed.`);
  return value;
}

function number(value: unknown, label: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new Error(`${label} response is malformed.`);
  }
  return value;
}

function optionalString(value: unknown, label: string): string | null {
  if (value === undefined || value === null) return null;
  return string(value, label);
}

function array<T>(
  value: unknown,
  parse: (item: unknown) => T,
  label: string,
): T[] {
  if (!Array.isArray(value)) throw new Error(`${label} response is malformed.`);
  return value.map(parse);
}

function enumValue<T extends string>(
  value: unknown,
  values: readonly T[],
  label: string,
): T {
  if (typeof value !== "string" || !values.includes(value as T)) {
    throw new Error(`${label} response is malformed.`);
  }
  return value as T;
}

export function parseSnapshotEntry(value: unknown): SnapshotEntry {
  const entry = object(value, "Snapshot");
  return {
    name: string(entry.name, "Snapshot"),
    type: enumValue(entry.type, ["full", "deep"] as const, "Snapshot"),
    size: number(entry.size, "Snapshot"),
    createdAt: number(entry.createdAt, "Snapshot"),
  };
}

export function parseSnapshotListResponse(value: unknown): SnapshotListResponse {
  const body = object(value, "Snapshot list");
  const deep = object(body.deep, "Snapshot eligibility");
  return {
    snapshots: array(body.snapshots, parseSnapshotEntry, "Snapshot list"),
    deep: {
      eligible:
        typeof deep.eligible === "boolean"
          ? deep.eligible
          : (() => {
              throw new Error("Snapshot eligibility response is malformed.");
            })(),
      app: optionalString(deep.app, "Snapshot eligibility"),
    },
  };
}

/** Read the server's `{error}` body when present so the message is useful. */
async function errorFrom(response: Response): Promise<SnapshotApiError> {
  let message = `Snapshot request failed (${response.status}).`;
  try {
    const body: unknown = await response.json();
    const error = object(body, "Snapshot error").error;
    if (typeof error === "string" && error.length > 0) {
      message = `${message} ${error}`;
    }
  } catch {
    // Non-JSON body: keep the status-derived message.
  }
  return new SnapshotApiError(response.status, message);
}

async function fetchJson(
  input: string,
  init: RequestInit | undefined,
  parse: (value: unknown) => SnapshotEntry,
): Promise<SnapshotEntry>;
async function fetchJson(
  input: string,
  init: RequestInit | undefined,
  parse: (value: unknown) => SnapshotListResponse,
): Promise<SnapshotListResponse>;
async function fetchJson(
  input: string,
  init: RequestInit | undefined,
  parse: (value: unknown) => SnapshotEntry | SnapshotListResponse,
): Promise<SnapshotEntry | SnapshotListResponse> {
  const response = await fetch(input, init);
  if (!response.ok) throw await errorFrom(response);
  return parse(await response.json());
}

function snapshotsUrl(session: string): string {
  return apiUrl(`/api/sessions/${encodeURIComponent(session)}/snapshots`);
}

function snapshotUrl(session: string, snap: string): string {
  return `${snapshotsUrl(session)}/${encodeURIComponent(snap)}`;
}

export async function fetchSnapshots(
  session: string,
  opts?: { signal?: AbortSignal },
): Promise<SnapshotListResponse> {
  return fetchJson(
    snapshotsUrl(session),
    opts?.signal ? { signal: opts.signal } : undefined,
    parseSnapshotListResponse,
  );
}

export async function createSnapshot(
  session: string,
  opts?: { name?: string; deep?: boolean; signal?: AbortSignal },
): Promise<SnapshotEntry> {
  const params = new URLSearchParams();
  if (opts?.name) params.set("name", opts.name);
  if (opts?.deep) params.set("deep", "1");
  const query = params.toString();
  return fetchJson(
    query ? `${snapshotsUrl(session)}?${query}` : snapshotsUrl(session),
    {
      method: "POST",
      signal: opts?.signal,
    },
    parseSnapshotEntry,
  );
}

export async function renameSnapshot(
  session: string,
  snap: string,
  name: string,
  opts?: { signal?: AbortSignal },
): Promise<SnapshotEntry> {
  return fetchJson(
    snapshotUrl(session, snap),
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name }),
      signal: opts?.signal,
    },
    parseSnapshotEntry,
  );
}

export async function deleteSnapshot(
  session: string,
  snap: string,
  opts?: { signal?: AbortSignal },
): Promise<void> {
  const response = await fetch(snapshotUrl(session, snap), {
    method: "DELETE",
    signal: opts?.signal,
  });
  if (!response.ok) throw await errorFrom(response);
}

/** Open URL — inline HTML in a new browser tab. */
export function snapshotOpenUrl(session: string, snap: string): string {
  return snapshotUrl(session, snap);
}

/** Download URL — attachment disposition with a file name. */
export function snapshotDownloadUrl(session: string, snap: string): string {
  return `${snapshotUrl(session, snap)}?download=1`;
}
