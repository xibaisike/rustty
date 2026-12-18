import { asObject } from "@ttyx/vscode-protocol";
import type { UriComponents } from "../uri.js";
import type { ServiceHandler } from "./registry.js";
import { BUILTIN_ROOT, GLOBAL_ROOT, rootedPath } from "./roots.js";

/** The scheme the host mints its own extension URIs under. */
const HOST_SCHEME = "vscode-remote";

export interface BrowserUriOptions {
  /** ttyx's base path, as the server mounts it (`""` or `/mounted`). */
  readonly basePath: string;
  /** The origin that serves ttyx, e.g. `https://ttyx.example:7681`. */
  readonly origin: string;
  /**
   * The server's extensions directory. The runtime addresses an extension by
   * its absolute path, while the resource route is keyed by the directory
   * under that root, so a path beneath it is addressed relative to it.
   */
  readonly extensionsRoot?: string;
  /**
   * The runtime package's built-in extensions directory. The built-ins live
   * beside the runtime rather than under the extensions directory, so the
   * route needs a second root to tell them apart.
   */
  readonly builtinRoot?: string;
}

/**
 * Rewrites a host-minted `vscode-remote://<authority>/<extension>/<path>` URI
 * to the URL the resource route serves that file from, under ttyx's base path
 * and addressed relative to the extension root. The runtime mints that path
 * from the extension's absolute location, so a path beneath one of the roots
 * is first made relative to it and the root is named in the URL, which is
 * what tells the two roots apart. A path that already names its root is
 * addressed by it. It is a pure rewrite: no credential is appended, because
 * the worker's requests carry ttyx's session through the credential-carrying
 * fetch the worker adapter installs.
 *
 * `file:` URIs are rejected rather than mapped — the worker only needs its own
 * extension root, and mapping `file:` would give extension code a path it has
 * no business reading.
 */
export function asBrowserUri(
  uri: unknown,
  options: BrowserUriOptions,
): UriComponents {
  const components = asObject(uri);
  if (!components || typeof components.scheme !== "string") {
    throw new Error("$asBrowserUri was called without a URI");
  }
  const scheme = components.scheme;
  if (scheme !== HOST_SCHEME) {
    throw new Error(
      `the ttyx extension host maps only ${HOST_SCHEME}: URIs, not ${scheme}:`,
    );
  }
  const path = typeof components.path === "string" ? components.path : "";
  const rooted = rootOf(path, options);
  const [extension, ...rest] = rooted.rest.replace(/^\/+/, "").split("/");
  if (!extension) {
    throw new Error("$asBrowserUri was called without an extension root");
  }
  const origin = new URL(options.origin);
  const base = options.basePath.replace(/\/+$/, "");
  const segments =
    rooted.marker === null
      ? [extension, ...rest]
      : [rooted.marker, extension, ...rest];
  return {
    $mid: 1,
    scheme: origin.protocol.replace(/:$/, ""),
    authority: origin.host,
    path: `${base}/api/vscode/ext/${segments.join("/")}`,
    query: typeof components.query === "string" ? components.query : "",
    fragment:
      typeof components.fragment === "string" ? components.fragment : "",
  };
}

/** The root a path lies under and the path beneath it. */
interface Rooted {
  /** The marker naming that root, or null when no root holds the path. */
  readonly marker: string | null;
  /** The path under the root. */
  readonly rest: string;
}

/**
 * The root the path lies under: the one it names outright first, then the
 * built-in root, then the installed one.
 */
function rootOf(path: string, options: BrowserUriOptions): Rooted {
  const named = rootedPath(path);
  if (named !== null) return { marker: named.marker, rest: named.rest };
  const builtin = under(path, options.builtinRoot);
  if (builtin !== null) return { marker: BUILTIN_ROOT, rest: builtin };
  const installed = under(path, options.extensionsRoot);
  if (installed !== null) return { marker: GLOBAL_ROOT, rest: installed };
  return { marker: null, rest: path };
}

/** The path as it reads under a root, or null when the root does not hold it. */
function under(path: string, root: string | undefined): string | null {
  if (!root) return null;
  const prefix = `${root.replace(/\/+$/, "")}/`;
  return path.startsWith(prefix) ? path.slice(prefix.length) : null;
}

/** Answers `MainThreadExtensionService.$asBrowserUri`, whose URI is the call's argument. */
export function asBrowserUriHandler(
  options: BrowserUriOptions,
): ServiceHandler {
  return (_method, args) => {
    const [uri] = Array.isArray(args) ? (args as unknown[]) : [];
    return asBrowserUri(uri, options);
  };
}
