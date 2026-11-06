/**
 * The Tauri IPC seam. Tauri injects `__TAURI_INTERNALS__` into every page it
 * loads; `@tauri-apps/api` is a thin wrapper over the same bridge, and using it
 * here directly keeps the browser build free of a desktop-only dependency.
 * Only this module talks to it, and only while the bridge is present.
 */

import { isTauri } from "../contants/tauri";

interface TauriInternals {
  invoke: (command: string, args?: Record<string, unknown>) => Promise<unknown>;
}

declare global {
  interface Window {
    __TAURI_INTERNALS__?: TauriInternals;
  }
}

export interface ServerStatusPayload {
  running: boolean;
  port: number;
  address: string;
}

async function invoke<T>(
  command: string,
  args?: Record<string, unknown>,
): Promise<T> {
  const bridge = window.__TAURI_INTERNALS__;
  if (!bridge) throw new Error("ttyd Desktop's IPC bridge is unavailable");
  return (await bridge.invoke(command, args)) as T;
}

export async function readServerStatus(): Promise<ServerStatusPayload> {
  return invoke<ServerStatusPayload>("server_status");
}

export async function startServer(port: number): Promise<ServerStatusPayload> {
  return invoke<ServerStatusPayload>("server_start", { port });
}

export async function stopServer(): Promise<void> {
  await invoke("server_stop");
}

export { isTauri };
