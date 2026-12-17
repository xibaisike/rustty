import type { UriComponents } from "./uri.js";

/**
 * The URIs the extension host sees workspace files under, and the paths ttyx's
 * own file access names them by. A path outside the workspace folder is
 * refused rather than rewritten, so an extension cannot reach past the folder
 * the host was initialized with.
 */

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

/**
 * The workspace-relative path a URI names: `""` for the workspace folder
 * itself, and null when the URI names no path inside it.
 */
export function pathForWorkspaceUri(
  root: UriComponents,
  uri: UriComponents,
): string | null {
  if (uri.scheme !== root.scheme) return null;
  if ((uri.authority ?? "") !== (root.authority ?? "")) return null;
  const base = basePath(root);
  const path = uri.path ?? "";
  if (path === base) return "";
  if (!path.startsWith(`${base}/`)) return null;
  const relative = path.slice(base.length + 1);
  if (relative.includes("\\") || relative.includes("\0")) return null;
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
