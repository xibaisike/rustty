/**
 * What an extension row shows, read from the scan's description. The runtime
 * spreads the extension's whole manifest into the description it reports, so
 * the display name, publisher, version and icon are the manifest's own and no
 * second read of `package.json` is needed (design, open question 1).
 */

import type { ExtensionRoots } from "@ttyx/extension-host";
import { extensionAddress } from "../../../../extensionHost/extensionAddress";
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

export function extensionDisplay(
  description: unknown,
  roots: ExtensionRoots = {},
): ExtensionDisplay {
  const extension = record(description);
  const id = text(record(extension.identifier).value) || text(extension.id);
  const addressed = extensionAddress(extension, roots);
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
