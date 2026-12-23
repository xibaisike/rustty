/**
 * The URIs the extension host sees workspace files under (change
 * add-browser-extension-host, task 6.1). A document is minted under the
 * workspace folder URI the host is initialized with, so an extension can map
 * a document to its folder; a URI outside that folder names no workspace path
 * and is refused rather than rewritten.
 */

import type { UriComponents } from "@ttyx/extension-host";

const basePath = (root: UriComponents): string =>
  (root.path ?? "").replace(/\/+$/, "");

/** The URI a workspace-relative path is known by. */
export function documentUri(root: UriComponents, path: string): UriComponents {
  return {
    $mid: 1,
    scheme: root.scheme,
    authority: root.authority ?? "",
    path: `${basePath(root)}/${path}`,
    query: "",
    fragment: "",
  };
}

/** The workspace-relative path a URI names, or null when it names none. */
export function pathForDocumentUri(
  root: UriComponents,
  uri: UriComponents,
): string | null {
  if (uri.scheme !== root.scheme) return null;
  if ((uri.authority ?? "") !== (root.authority ?? "")) return null;
  const base = basePath(root);
  const path = uri.path ?? "";
  if (!path.startsWith(`${base}/`)) return null;
  const relative = path.slice(base.length + 1);
  if (relative === "" || relative.includes("\\") || relative.includes("\0")) {
    return null;
  }
  const segments = relative.split("/");
  if (
    segments.some(
      (segment) => segment === "" || segment === "." || segment === "..",
    )
  ) {
    return null;
  }
  return relative;
}
