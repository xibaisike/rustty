// The relay mirrors documents under its own remote authority, while the editor
// and the facade address them with the URIs they built themselves. Only the
// path is shared between the two, so that is what identifies a document.
import type { RemoteUri } from "@ttyx/vscode-protocol";

export function authorityOf(host: string, port: number): string {
  return host.includes(":") ? `[${host}]:${port}` : `${host}:${port}`;
}

export function remoteUri(authority: string, path: string): RemoteUri {
  return {
    $mid: 1,
    scheme: "vscode-remote",
    authority,
    path,
    query: "",
    fragment: "",
  };
}

// A path that starts with "//" would be read as an authority by the extension
// host's URI transformer, which throws and poisons the whole connection.
export function isDocumentPath(path: unknown): path is string {
  return (
    typeof path === "string" && path.startsWith("/") && !path.startsWith("//")
  );
}

export function decodePath(value: unknown): string | null {
  if (typeof value === "string") {
    try {
      return decodeURIComponent(new URL(value).pathname);
    } catch {
      return null;
    }
  }
  const record = value as { path?: unknown } | null | undefined;
  if (record && typeof record.path === "string") {
    try {
      return decodeURIComponent(record.path);
    } catch {
      return record.path;
    }
  }
  return null;
}

export function toRemoteUri(
  value: unknown,
  authority: string,
): RemoteUri | null {
  const path = decodePath(value);
  if (!isDocumentPath(path)) return null;
  return remoteUri(authority, path);
}

export function trimTrailingSlash(path: string): string {
  return path.length > 1 ? path.replace(/\/+$/, "") : path;
}

export function samePath(left: unknown, right: unknown): boolean {
  if (typeof left !== "string" || typeof right !== "string") return false;
  return trimTrailingSlash(left) === trimTrailingSlash(right);
}
