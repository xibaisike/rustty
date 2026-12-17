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
let loaded: Promise<boolean> | null = null;

/** The server's flag, as last read; off before the first read. */
export function isExtensionHostEnabled(): boolean {
  return enabled;
}

/** Reads the flag once per document; a failed read leaves the host off. */
export function loadExtensionHostFlag(): Promise<boolean> {
  loaded ??= fetchVscodeStatus()
    .then((status) => {
      enabled = status.browserExtensionHost === true;
      return enabled;
    })
    .catch(() => enabled);
  return loaded;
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
  loaded = null;
}
