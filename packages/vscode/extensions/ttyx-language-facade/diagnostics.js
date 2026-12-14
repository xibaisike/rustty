"use strict";

const { convertDiagnostic } = require("./convert.js");

function createDiagnosticsBridge({ vscode, documents, publish }) {
  function publishFor(clientUri) {
    const document = documents.textDocument(clientUri);
    if (!document) return;
    const diagnostics = (vscode.languages.getDiagnostics(document.uri) ?? [])
      .map(convertDiagnostic)
      .filter((diagnostic) => diagnostic !== undefined);
    publish({
      jsonrpc: "2.0",
      method: "textDocument/publishDiagnostics",
      params: { uri: clientUri, diagnostics },
    });
  }

  const subscription = vscode.languages.onDidChangeDiagnostics((event) => {
    for (const uri of event?.uris ?? []) {
      const clientUri = documents.clientUri(uri);
      if (clientUri !== undefined) publishFor(clientUri);
    }
  });

  return {
    publishFor,
    dispose() {
      subscription.dispose();
    },
  };
}

module.exports = { createDiagnosticsBridge };
