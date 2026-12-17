import { asObject } from "@ttyx/vscode-protocol";
import { argsOf, uriOf } from "../args.js";
import type { ServiceHandler } from "../registry.js";
import type { EditorOpenOptions, EditorPort } from "./port.js";

/** What the document service needs from the editor services. */
export interface DocumentServiceContext {
  readonly port: EditorPort;
  /** Reports the editor's state, so a document the port opened is known. */
  report(): Promise<void>;
  /** Resolves once the pushes queued so far have reached the extension host. */
  settle(): Promise<void>;
}

/**
 * `MainThreadDocuments`: the documents the extension host opens and saves.
 * Creating a document is left unimplemented, so the unsupported policy rejects
 * `$tryCreateDocument` by name rather than minting a document ttyx cannot show.
 */
export function createDocumentHandlers({
  port,
  report,
  settle,
}: DocumentServiceContext): Record<string, ServiceHandler> {
  return {
    // The runtime reads the opened document back out of its own mirror as soon
    // as this answers, so the document is reported before the reply.
    $tryOpenDocument: async (_method, args) => {
      const [uri, options] = argsOf(args);
      const canonical = await port.openDocument(
        uriOf(uri),
        openOptionsOf(options),
      );
      await report();
      return canonical;
    },
    // The port reports the save as an event, which the editor services push;
    // settling first keeps that push ahead of this reply.
    $trySaveDocument: async (_method, args) => {
      const [uri] = argsOf(args);
      const saved = await port.saveDocument(uriOf(uri));
      await settle();
      return saved;
    },
  };
}

function openOptionsOf(value: unknown): EditorOpenOptions | undefined {
  const record = asObject(value);
  return record && typeof record.encoding === "string"
    ? { encoding: record.encoding }
    : undefined;
}
