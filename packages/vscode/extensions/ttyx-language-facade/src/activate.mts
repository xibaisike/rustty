import type { Socket } from "node:net";
import type { ExtensionContext } from "vscode";

import type { MessageStream } from "../../../common/framing.js";
import type { RelayAddress } from "../../../common/pairing.js";
import { pairWithRelay } from "../../../common/pairing.js";
import type { Session } from "./session.mts";
import { createSession } from "./session.mts";

export const ADDRESS_VARIABLE = "TTYX_LSP_FACADE";

export interface StartFacadeOptions {
  vscode: typeof import("vscode");
  context?: ExtensionContext;
  version: string;
  env?: NodeJS.ProcessEnv;
  connect?: (target: RelayAddress) => Socket;
}

export async function startFacade({
  vscode,
  context,
  version,
  env = process.env,
  connect,
}: StartFacadeOptions): Promise<Session | undefined> {
  const address = env[ADDRESS_VARIABLE];
  const folder = vscode.workspace.workspaceFolders?.[0];
  if (!address || !folder) return undefined;
  let stream: MessageStream;
  try {
    stream = await pairWithRelay({
      address,
      root: folder.uri.toString(),
      connect,
    });
  } catch {
    return undefined;
  }
  const session = createSession({ vscode, stream, version });
  context?.subscriptions?.push({ dispose: () => session.dispose() });
  return session;
}
