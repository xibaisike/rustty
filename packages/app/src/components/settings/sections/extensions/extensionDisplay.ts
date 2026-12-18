/**
 * What an extension row shows, read from the scan's description. The runtime
 * spreads the extension's whole manifest into the description it reports, so
 * the display name, publisher, version and icon are the manifest's own and no
 * second read of `package.json` is needed (design, open question 1).
 */

import {
  BUILTIN_ROOT,
  type ExtensionRoots,
  GLOBAL_ROOT,
  rootedPath,
} from "@ttyx/extension-host";

import { apiUrl } from "../../../../server/endpoint";

export interface ExtensionDisplay {
  readonly id: string;
  readonly name: string;
  readonly publisher: string;
  readonly version: string;
  /** The manifest's icon, served by the extension resource route. */
  readonly iconUrl: string | null;
}

/**
 * The roots the resource route serves extension files from, as the server
 * reported them: the extensions directory and the runtime package's built-in
 * extensions directory.
 */
export type { ExtensionRoots };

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
function addressedPath(
  extension: Record<string, unknown>,
  roots: ExtensionRoots,
): string {
  const path = text(record(extension.extensionLocation).path);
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

export function extensionDisplay(
  description: unknown,
  roots: ExtensionRoots = {},
): ExtensionDisplay {
  const extension = record(description);
  const id = text(record(extension.identifier).value) || text(extension.id);
  const addressed = addressedPath(extension, roots);
  const icon = text(extension.icon);
  const directory = lastSegment(addressed);
  return {
    id,
    name: text(extension.displayName) || text(extension.name) || id,
    publisher:
      text(extension.publisherDisplayName) || text(extension.publisher),
    version: text(extension.version),
    iconUrl:
      directory !== "" && icon !== ""
        ? apiUrl(`/api/vscode/ext/${addressed}/${icon}`)
        : null,
  };
}
