/**
 * Client for the server's VS Code user settings file — the same `settings.json`
 * the extension hosts read their user configuration from — addressed through
 * the virtual editor path below. The editor saves through the same etag
 * discipline the workspace file API uses.
 */

import { apiUrl } from "./apiUrl";
import {
  FileApiError,
  FileConflictError,
  type FileMetadata,
  type TextFile,
} from "./fileApi";

/** The path the editor opens the server-side user settings file under. */
export const VSCODE_USER_SETTINGS_PATH = "$VSCODE/User/settings.json";

export function isVscodeUserSettingsPath(path: string): boolean {
  return path === VSCODE_USER_SETTINGS_PATH;
}

interface SettingsErrorBody {
  error?: string;
  message?: string;
  path?: string;
}

function object(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`${label} response is malformed.`);
  }
  return value as Record<string, unknown>;
}

function string(value: unknown, label: string): string {
  if (typeof value !== "string") {
    throw new Error(`${label} response is malformed.`);
  }
  return value;
}

function number(value: unknown, label: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new Error(`${label} response is malformed.`);
  }
  return value;
}

function parseTextFile(value: unknown): TextFile {
  const response = object(value, "VS Code user settings");
  return {
    path: string(response.path, "VS Code user settings"),
    content: string(response.content, "VS Code user settings"),
    encoding: string(response.encoding, "VS Code user settings"),
    size: number(response.size, "VS Code user settings"),
    mtime: string(response.mtime, "VS Code user settings"),
    etag: string(response.etag, "VS Code user settings"),
  };
}

function parseMetadata(value: unknown): FileMetadata {
  const response = object(value, "VS Code user settings");
  return {
    path: string(response.path, "VS Code user settings"),
    size: number(response.size, "VS Code user settings"),
    mtime: string(response.mtime, "VS Code user settings"),
    etag: string(response.etag, "VS Code user settings"),
  };
}

async function failure(response: Response): Promise<never> {
  let body: SettingsErrorBody = {};
  try {
    body = (await response.json()) as SettingsErrorBody;
  } catch {
    // Keep a useful typed error when a proxy returns a non-JSON response.
  }
  const error = body.error ?? "request_failed";
  const message =
    body.message ?? `VS Code user settings request failed: ${response.status}`;
  const path = typeof body.path === "string" ? body.path : undefined;
  if (response.status === 409) {
    throw new FileConflictError(response.status, { error, message, path });
  }
  throw new FileApiError(response.status, { error, message, path });
}

export async function fetchVscodeUserSettings(
  signal?: AbortSignal,
): Promise<TextFile> {
  const response = await fetch(apiUrl("/api/vscode/user-settings"), {
    signal,
  });
  if (!response.ok) await failure(response);
  return parseTextFile(await response.json());
}

export async function saveVscodeUserSettings(
  content: string,
  etag: string,
  signal?: AbortSignal,
): Promise<FileMetadata> {
  const response = await fetch(apiUrl("/api/vscode/user-settings"), {
    method: "PUT",
    headers: { "Content-Type": "text/plain; charset=utf-8", "If-Match": etag },
    body: content,
    signal,
  });
  if (!response.ok) await failure(response);
  return parseMetadata(await response.json());
}

/** Merge the extension's contributed settings into the user settings file. */
export function configureVscodeUserSettings(
  settings: Readonly<Record<string, unknown>>,
): Promise<TextFile> {
  return (async () => {
    const response = await fetch(
      apiUrl("/api/vscode/user-settings/configure"),
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ settings }),
      },
    );
    if (!response.ok) await failure(response);
    return parseTextFile(await response.json());
  })();
}

const listeners = new Set<() => void>();

/** Tells an open user-settings editor that the file gained settings. */
export function notifyVscodeUserSettingsChanged(): void {
  for (const listener of [...listeners]) listener();
}

export function subscribeVscodeUserSettingsChanged(
  listener: () => void,
): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
