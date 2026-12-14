"use strict";

const { pairWithRelay } = require("./pairing.js");
const { createSession } = require("./session.js");

const ADDRESS_VARIABLE = "TTYX_LSP_FACADE";

async function startFacade({
  vscode,
  context,
  version,
  env = process.env,
  connect,
}) {
  const address = env[ADDRESS_VARIABLE];
  const folder = vscode.workspace.workspaceFolders?.[0];
  if (!address || !folder) return undefined;
  let stream;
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

module.exports = { ADDRESS_VARIABLE, startFacade };
