/**
 * The app's extension-host session lifecycle (change
 * add-browser-extension-host, task 2.6).
 *
 * The opt-in is the server's `--browser-extension-host` flag, reported on
 * `/api/vscode/status`: it is off unless the operator asked for it, and while
 * it is off nothing attaches — no worker, no socket, no session — so the
 * language session path is exactly what it was before.
 */

import {
  type HostSession,
  type HostSessionFactory,
  HostSessions,
} from "@ttyx/extension-host";

import { fetchVscodeStatus } from "../utils/vscodeApi";

/** Off until a status payload says otherwise. */
let enabled = false;
let extensionsRoot: string | undefined;
let builtinRoot: string | undefined;
let loaded: Promise<boolean> | null = null;

/** The server's flag, as last read; off before the first read. */
export function isExtensionHostEnabled(): boolean {
  return enabled;
}

/**
 * The extensions directory the server reported, which the resource route is
 * keyed under and the host's URI mapping addresses extensions relative to.
 */
export function extensionHostExtensionsRoot(): string | undefined {
  return extensionsRoot;
}

/**
 * The runtime package's built-in extensions directory the server reported. The
 * built-ins live beside the runtime rather than under the extensions
 * directory, so the resource route is keyed under this root as well.
 */
export function extensionHostBuiltinRoot(): string | undefined {
  return builtinRoot;
}

/** Reads the flag once per document; a failed read leaves the host off. */
export function loadExtensionHostFlag(): Promise<boolean> {
  loaded ??= fetchVscodeStatus()
    .then((status) => {
      enabled = status.browserExtensionHost === true;
      extensionsRoot = status.extensionsDir;
      builtinRoot = status.builtinExtensionsDir;
      return enabled;
    })
    .catch(() => enabled);
  return loaded;
}

/** Reads the flag again, for after the opt-in was turned on or off. */
export function refreshExtensionHostFlag(): Promise<boolean> {
  loaded = null;
  return loadExtensionHostFlag();
}

/** The lifecycle a transport adapter attaches its sessions through. */
export function createExtensionHostSessions(options: {
  create: HostSessionFactory;
  onEnded?: (session: HostSession, reason: string) => void;
}): HostSessions {
  return new HostSessions({ isEnabled: isExtensionHostEnabled, ...options });
}

/** Test seam: forget the cached flag so the next read refetches. */
export function __resetExtensionHostForTests(): void {
  enabled = false;
  extensionsRoot = undefined;
  builtinRoot = undefined;
  loaded = null;
}
