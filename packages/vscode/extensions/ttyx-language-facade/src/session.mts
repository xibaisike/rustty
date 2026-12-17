import type { Frame, MessageStream } from "../../../common/framing.js";

import { createDiagnosticsBridge } from "./diagnostics.mts";
import { createDocumentRegistry } from "./documents.mts";
import { createRequestHandler } from "./server.mts";

export interface Session {
  dispose(): void;
}

export interface SessionOptions {
  vscode: typeof import("vscode");
  stream: MessageStream;
  version: string;
}

export function createSession({
  vscode,
  stream,
  version,
}: SessionOptions): Session {
  const documents = createDocumentRegistry(vscode);
  const send = (message: Frame) => stream.send(message);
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
  const session: Session = {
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
