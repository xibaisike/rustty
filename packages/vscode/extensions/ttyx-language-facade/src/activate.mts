import type { Socket } from "node:net";
import type { ExtensionContext } from "vscode";

import type { MessageStream } from "../../../common/framing.js";
import type { RelayAddress } from "../../../common/pairing.js";
import { pairWithRelay } from "../../../common/pairing.js";
import type { Session } from "./session.mts";
import { createSession } from "./session.mts";

export const ADDRESS_VARIABLE = "TTYX_LSP_FACADE";

/** The output channel the facade's session log is written to; the editor's
 * "Session log" opens it by this name. */
export const CHANNEL_NAME = "facade";

export interface StartFacadeOptions {
  vscode: typeof import("vscode");
  context?: ExtensionContext;
  version: string;
  env?: NodeJS.ProcessEnv;
  connect?: (target: RelayAddress) => Socket;
}

function reason(error: unknown): string {
  const message = (error as { message?: unknown } | null | undefined)?.message;
  return typeof message === "string" ? message : String(error);
}

export async function startFacade({
  vscode,
  context,
  version,
  env = process.env,
  connect,
}: StartFacadeOptions): Promise<Session | undefined> {
  const channel = vscode.window.createOutputChannel(CHANNEL_NAME);
  context?.subscriptions?.push(channel);
  const log = (message: string): void =>
    channel.appendLine(`[${new Date().toISOString()}] ${message}`);

  const address = env[ADDRESS_VARIABLE];
  const folder = vscode.workspace.workspaceFolders?.[0];
  if (!address) {
    log(`no ${ADDRESS_VARIABLE} address: the editor did not start this session`);
    return undefined;
  }
  if (!folder) {
    log("no workspace folder is open");
    return undefined;
  }
  let stream: MessageStream;
  try {
    stream = await pairWithRelay({
      address,
      root: folder.uri.toString(),
      connect,
    });
  } catch (error) {
    log(`pairing with the relay at ${address} failed: ${reason(error)}`);
    return undefined;
  }
  log(`paired with the relay at ${address} for ${folder.uri.toString()}`);
  const session = createSession({ vscode, stream, version, log });
  context?.subscriptions?.push({ dispose: () => session.dispose() });
  return session;
}
