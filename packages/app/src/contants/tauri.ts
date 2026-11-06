/**
 * Whether this page runs inside the Tauri shell. The check is the injected IPC
 * bridge, not the window URL: the shell's query string is a hint, the bridge is
 * the actual capability.
 */
export function isTauri(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}
