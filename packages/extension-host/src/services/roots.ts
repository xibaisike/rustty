/**
 * The roots the resource route addresses extension files under. A scan
 * addresses every extension under the root it lives in, so the marker in a
 * location says which root the file is served from — and a client that needs
 * the path on disk resolves the marker back to the directory it names.
 */

/** The root marker of the operator-installed extensions. */
export const GLOBAL_ROOT = "$GLOBAL";

/** The root marker of the runtime's own built-in extensions. */
export const BUILTIN_ROOT = "$BUILTIN";

/** The roots the server reported, as absolute paths. */
export interface ExtensionRoots {
  /** The configured extensions directory. */
  readonly extensionsRoot?: string;
  /** The runtime package's built-in extensions directory. */
  readonly builtinRoot?: string;
}

/** A path under the root it names. */
export interface RootedPath {
  /** The marker naming the root. */
  readonly marker: string;
  /** The path under the root. */
  readonly rest: string;
}

/** The root a path names itself, or null when it names none. */
export function rootedPath(path: string): RootedPath | null {
  const segments = path.replace(/^\/+/, "").split("/");
  const marker = segments[0];
  if (marker !== GLOBAL_ROOT && marker !== BUILTIN_ROOT) return null;
  return { marker, rest: segments.slice(1).join("/") };
}

/** The absolute path a rooted path names, or null when its root is unknown. */
export function absoluteRootedPath(
  path: string,
  roots: ExtensionRoots,
): string | null {
  const rooted = rootedPath(path);
  if (rooted === null) return null;
  const root =
    rooted.marker === GLOBAL_ROOT ? roots.extensionsRoot : roots.builtinRoot;
  if (!root) return null;
  const base = root.replace(/\/+$/, "");
  return rooted.rest === "" ? base : `${base}/${rooted.rest}`;
}
