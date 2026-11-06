import { createPersistedStore } from "./persistence";

/** ttyd's conventional port; the desktop server falls back to it. */
export const DEFAULT_SERVER_PORT = 7681;

function parse(value: unknown): number | null {
  if (typeof value !== "number") return null;
  if (!Number.isInteger(value) || value < 1 || value > 65_535) return null;
  return value;
}

/**
 * The port the desktop shell asks its in-process server to bind. Kept per
 * device like the other section preferences; the running port is always read
 * back from the server, never from this value.
 */
export const serverPortStore = createPersistedStore<number>({
  key: "ttyx-server-port",
  version: 1,
  defaults: () => DEFAULT_SERVER_PORT,
  parse,
});
