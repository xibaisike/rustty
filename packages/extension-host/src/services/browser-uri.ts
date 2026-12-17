import { asObject } from "@ttyx/vscode-protocol";
import type { UriComponents } from "../uri.js";
import type { ServiceHandler } from "./registry.js";

/** The scheme the host mints its own extension URIs under. */
const HOST_SCHEME = "vscode-remote";

export interface BrowserUriOptions {
  /** ttyx's base path, as the server mounts it (`""` or `/mounted`). */
  readonly basePath: string;
  /** The origin that serves ttyx, e.g. `https://ttyx.example:7681`. */
  readonly origin: string;
}

/**
 * Rewrites a host-minted `vscode-remote://<authority>/<extension>/<path>` URI
 * to the URL the resource route serves that file from, under ttyx's base path
 * and addressed relative to the extension root. It is a pure rewrite: no
 * credential is appended, because the worker's requests carry ttyx's session
 * through the credential-carrying fetch the worker adapter installs.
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
  const [extension, ...rest] = path.replace(/^\/+/, "").split("/");
  if (!extension) {
    throw new Error("$asBrowserUri was called without an extension root");
  }
  const origin = new URL(options.origin);
  const base = options.basePath.replace(/\/+$/, "");
  return {
    $mid: 1,
    scheme: origin.protocol.replace(/:$/, ""),
    authority: origin.host,
    path: `${base}/ext/${[extension, ...rest].join("/")}`,
    query: typeof components.query === "string" ? components.query : "",
    fragment:
      typeof components.fragment === "string" ? components.fragment : "",
  };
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
