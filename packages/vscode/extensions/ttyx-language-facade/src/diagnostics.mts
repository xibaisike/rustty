import type { Frame } from "../../../common/framing.js";

import { convertDiagnostic } from "./convert.mts";
import type { DocumentRegistry } from "./documents.mts";

export interface DiagnosticsBridge {
  publishFor(clientUri: string): void;
  dispose(): void;
}

export interface DiagnosticsBridgeOptions {
  vscode: typeof import("vscode");
  documents: DocumentRegistry;
  publish: (message: Frame) => void;
}

export function createDiagnosticsBridge({
  vscode,
  documents,
  publish,
}: DiagnosticsBridgeOptions): DiagnosticsBridge {
  function publishFor(clientUri: string): void {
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
