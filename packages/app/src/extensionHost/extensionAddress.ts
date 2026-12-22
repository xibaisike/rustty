import {
  BUILTIN_ROOT,
  type ExtensionRoots,
  GLOBAL_ROOT,
  rootedPath,
} from "@ttyx/extension-host";

import { apiUrl } from "../server/endpoint";

const text = (value: unknown): string =>
  typeof value === "string" ? value : "";

const record = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === "object"
    ? (value as Record<string, unknown>)
    : {};

/** The last segment of a path, which is the extension's own directory. */
function lastSegment(path: string): string {
  const segments = path.split("/").filter((segment) => segment !== "");
  return segments[segments.length - 1] ?? "";
}

/** The path as it reads under a root, or null when the root does not hold it. */
function under(path: string, root: string | undefined): string | null {
  if (!root) return null;
  const prefix = `${root.replace(/\/+$/, "")}/`;
  return path.startsWith(prefix) ? path.slice(prefix.length) : null;
}

/**
 * The path the resource route addresses the extension by. A scan addresses an
 * extension under the root it lives in, so the path is used as it reads; a
 * path no root holds keeps its last segment, which is where the route was
 * keyed before the built-in root was admitted.
 */
export function extensionAddress(
  extension: unknown,
  roots: ExtensionRoots = {},
): string {
  const description = record(extension);
  const path = text(record(description.extensionLocation).path);
  const named = rootedPath(path);
  if (named !== null) {
    return named.rest === "" ? named.marker : `${named.marker}/${named.rest}`;
  }
  const builtin = under(path, roots.builtinRoot);
  if (builtin !== null) return `${BUILTIN_ROOT}/${lastSegment(builtin)}`;
  const installed = under(path, roots.extensionsRoot);
  if (installed !== null) return `${GLOBAL_ROOT}/${lastSegment(installed)}`;
  return lastSegment(path);
}

/**
 * A manifest-relative path as segments beneath a base directory, with `.`
 * resolved away and `..` refused once it would leave the extension root.
 * Absolute paths and paths carrying a NUL are refused as well.
 */
export function resolveExtensionPath(
  raw: string,
  base: readonly string[] = [],
): string[] | null {
  if (typeof raw !== "string" || raw.trim() === "") return null;
  const value = raw.replace(/\\/g, "/");
  if (value.startsWith("/") || /^[a-zA-Z]:/.test(value)) return null;
  const segments = [...base];
  for (const piece of value.split("/")) {
    if (piece === "" || piece === ".") continue;
    if (piece === "..") {
      if (segments.length === 0) return null;
      segments.pop();
      continue;
    }
    if (piece.includes("\0")) return null;
    segments.push(piece);
  }
  return segments.length === 0 ? null : segments;
}

function encodedSegment(segment: string): string {
  // `$` is a legal path character; keeping it literal leaves the `$GLOBAL`
  // and `$BUILTIN` markers readable in the URL.
  return encodeURIComponent(segment).replace(/%24/g, "$");
}

/** The URL the extension resource route serves `segments` under `address`. */
export function extensionResourceUrl(
  address: string,
  segments: readonly string[],
): string {
  const path = [...address.split("/"), ...segments]
    .filter((segment) => segment !== "")
    .map(encodedSegment)
    .join("/");
  return apiUrl(`/api/vscode/ext/${path}`);
}

/** The URL for one manifest-relative file in an extension, or null if unsafe. */
export function extensionFileUrl(
  extension: unknown,
  relativePath: string,
  roots: ExtensionRoots = {},
): string | null {
  const address = extensionAddress(extension, roots);
  const segments = resolveExtensionPath(relativePath);
  if (address === "" || segments === null) return null;
  return extensionResourceUrl(address, segments);
}
