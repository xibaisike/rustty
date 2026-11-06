/**
 * Where the UI's server lives (change desktop-server-lifecycle). Three modes:
 *
 * - `same-origin` — the app was served by a ttyd server (browser or CLI); every
 *   request is a relative path under the page's mount.
 * - `remote` — the Tauri shell is showing the bundled UI and its in-process
 *   server is running: requests go to `http://127.0.0.1:<port>`.
 * - `offline` — the Tauri shell with no server started. Server-backed surfaces
 *   show their offline states; the endpoint is resolved again on reload.
 *
 * `resolveServerEndpoint` runs once in `main.tsx` before the first render, so
 * every module-level URL derivation in a component sees the final base.
 */

import { isTauri, readServerStatus } from "./desktop";

export type ServerEndpoint =
  | { mode: "same-origin" }
  | { mode: "remote"; origin: string; port: number }
  | { mode: "offline" };

let endpoint: ServerEndpoint = { mode: "same-origin" };
const listeners = new Set<() => void>();

function publish(next: ServerEndpoint): void {
  endpoint = next;
  for (const listener of listeners) listener();
}

export function getServerEndpoint(): ServerEndpoint {
  return endpoint;
}

/** True when server-backed requests can reach a server. */
export function isServerAvailable(): boolean {
  return endpoint.mode !== "offline";
}

/** The bound port when the desktop server is up; `null` otherwise. */
export function serverPort(): number | null {
  return endpoint.mode === "remote" ? endpoint.port : null;
}

export function subscribeServerEndpoint(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Resolve the endpoint once per document; IPC failures degrade to offline. */
export async function resolveServerEndpoint(): Promise<ServerEndpoint> {
  if (!isTauri()) {
    publish({ mode: "same-origin" });
    return endpoint;
  }

  try {
    const status = await readServerStatus();
    publish(
      status.running
        ? {
            mode: "remote",
            origin: `http://127.0.0.1:${status.port}`,
            port: status.port,
          }
        : { mode: "offline" },
    );
  } catch {
    publish({ mode: "offline" });
  }
  return endpoint;
}

/** The mount path a same-origin deployment may carry (`/mounted/here`). */
function mountPath(): string {
  return window.location.pathname.replace(/\/+$/, "");
}

export function apiUrl(path: string): string {
  const normalized = path.startsWith("/") ? path : `/${path}`;
  if (endpoint.mode === "remote") return `${endpoint.origin}${normalized}`;
  if (endpoint.mode === "offline") return normalized;
  return `${mountPath()}${normalized}` || "/";
}

export function wsUrl(path: string): string {
  const normalized = path.startsWith("/") ? path : `/${path}`;
  if (endpoint.mode === "remote") {
    return `ws://127.0.0.1:${endpoint.port}${normalized}`;
  }
  const scheme = window.location.protocol === "https:" ? "wss:" : "ws:";
  return `${scheme}//${window.location.host}${mountPath()}${normalized}`;
}
