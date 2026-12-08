// File-URI and path helpers for the browser-side LSP bridge (change
// add-lsp-editor-integration, design D4/D5).
//
// The server owns absolute paths: the `ready` control frame reports the
// resolved workspace root and the `--file-root` as absolute paths, and the
// browser composes document locations from them. The kit client only speaks
// `file://` URIs, so everything crossing that boundary goes through
// `toFileUri`.
//
// Encoding follows the path-segment rules (RFC 3986): characters that would
// change the URI structure (space, `#`, `?`, `%`, non-ASCII, control bytes) are
// percent-encoded, while characters that are legal in a path segment and that
// server-side URI builders emit verbatim (`:`, `+`, `@`) are restored so both
// ends produce the same string for the same path.

/** Percent-escapes that RFC 3986 leaves legal inside one path segment. */
const PCHAR_ESCAPES = /%(3A|2B|40)/gi;

/** Builds the `file:///...` URI for an absolute filesystem path. */
export function toFileUri(absolutePath: string): string {
  const slashed = absolutePath.replace(/\\/g, "/");
  const rooted = slashed.startsWith("/") ? slashed : `/${slashed}`;
  const encoded = rooted
    .split("/")
    .map((segment) =>
      encodeURIComponent(segment).replace(PCHAR_ESCAPES, (match) =>
        decodeURIComponent(match),
      ),
    )
    .join("/");
  return `file://${encoded}`;
}

/**
 * Inverse of `toFileUri`: the normalized absolute path of a `file://` URI, or
 * null for other schemes, a non-empty authority, or malformed escapes.
 * Decoded segments may reintroduce separators or `..`; callers must still
 * apply their own containment check.
 */
export function fromFileUri(uri: string): string | null {
  const match = /^file:\/\/(\/[^?#]*)/.exec(uri);
  if (!match) return null;
  const segments: string[] = [];
  for (const segment of match[1].split("/")) {
    try {
      segments.push(decodeURIComponent(segment));
    } catch {
      return null;
    }
  }
  return normalizeAbsolutePath(segments.join("/"));
}

/** True for POSIX-absolute and Windows drive-absolute paths. */
export function isAbsolutePath(path: string): boolean {
  const slashed = path.replace(/\\/g, "/");
  return slashed.startsWith("/") || /^[A-Za-z]:\//.test(slashed);
}

/**
 * Normalizes an absolute path: forward slashes, no redundant `.`/`..`
 * segments, no trailing slash (except a filesystem root). Keeps the drive
 * prefix (`C:/`) and the leading slash unchanged.
 */
export function normalizeAbsolutePath(path: string): string {
  const slashed = path.replace(/\\/g, "/");
  const drive = /^([A-Za-z]:)/.exec(slashed);
  const prefix = drive ? drive[1] : "";
  const rest = drive ? slashed.slice(prefix.length) : slashed;
  const segments: string[] = [];
  for (const segment of rest.split("/")) {
    if (segment === "" || segment === ".") continue;
    if (segment === "..") {
      // An absolute path cannot climb above its root; drop the segment.
      if (segments.length > 0) segments.pop();
      continue;
    }
    segments.push(segment);
  }
  const base = drive ? `${prefix}/` : "/";
  return segments.length === 0 ? base : `${base}${segments.join("/")}`;
}

/**
 * Containment check used for session joining: the child is the parent itself
 * or a path below it. Both sides are normalized first, so a trailing slash or
 * a `.`/`..` segment cannot fake a boundary (`/proj` must not "contain"
 * `/project`).
 */
export function isPathInside(parentPath: string, childPath: string): boolean {
  const parent = normalizeAbsolutePath(parentPath).replace(/\/+$/, "");
  const child = normalizeAbsolutePath(childPath);
  if (parent === "") return child.startsWith("/");
  return child === parent || child.startsWith(`${parent}/`);
}

/** Joins a workspace-relative path onto an absolute root and normalizes it. */
export function joinAbsolutePath(
  rootPath: string,
  relativePath: string,
): string {
  const root = normalizeAbsolutePath(rootPath).replace(/\/+$/, "");
  const relative = relativePath.replace(/\\/g, "/").replace(/^\/+/, "");
  return normalizeAbsolutePath(`${root}/${relative}`);
}
