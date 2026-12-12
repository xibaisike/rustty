"use strict";

const { createDiagnosticsBridge } = require("./diagnostics.js");
const { createDocumentRegistry } = require("./documents.js");
const { createRequestHandler } = require("./server.js");

function createSession({ vscode, stream, version }) {
  const documents = createDocumentRegistry(vscode);
  const send = (message) => stream.send(message);
  const diagnostics = createDiagnosticsBridge({
    vscode,
    documents,
    publish: send,
  });
  const handle = createRequestHandler({
    vscode,
    documents,
    send,
    close: () => stream.close(),
    version,
    onDocumentOpened: (uri) => diagnostics.publishFor(uri),
  });
  let disposed = false;
  const session = {
    dispose() {
      if (disposed) return;
      disposed = true;
      diagnostics.dispose();
      stream.close();
    },
  };
  stream.onMessage(handle);
  stream.onClose(() => session.dispose());
  return session;
}

module.exports = { createSession };
