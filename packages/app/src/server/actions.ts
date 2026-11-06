/**
 * Server lifecycle actions shared by the Settings → Server section and the
 * offline shell. Both end in a reload: the endpoint is resolved once per
 * document, so a reload is what re-boots the models and terminals against the
 * new server. The page URL never changes (the shell's asset origin), so the
 * reload also works when the app was offline.
 */

import { serverPortStore } from "../settings/serverPort";
import {
  startServer as startServerRpc,
  stopServer as stopServerRpc,
} from "./desktop";

export type ServerActionResult = { ok: true } | { ok: false; error: string };

function messageOf(error: unknown): string {
  if (typeof error === "string") return error;
  if (error instanceof Error) return error.message;
  return "The server command failed.";
}

export async function startServer(
  port: number = serverPortStore.get(),
): Promise<ServerActionResult> {
  try {
    await startServerRpc(port);
  } catch (error) {
    return { ok: false, error: messageOf(error) };
  }
  window.location.reload();
  return { ok: true };
}

export async function stopServer(): Promise<ServerActionResult> {
  try {
    await stopServerRpc();
  } catch (error) {
    return { ok: false, error: messageOf(error) };
  }
  window.location.reload();
  return { ok: true };
}
