import type {
  CompletionList,
  DocumentSymbol,
  Hover,
  Location,
  LocationLink,
  SignatureHelp,
  SymbolInformation,
  TextEdit,
} from "vscode";

import type { Frame } from "../../../common/framing.js";

import {
  convertCompletion,
  convertDefinition,
  convertDocumentSymbols,
  convertFormatting,
  convertHover,
  convertReferences,
  convertSignatureHelp,
} from "./convert.mts";
import type { DocumentRegistry } from "./documents.mts";

export const SERVER_NAME = "ttyx-language-facade";
const METHOD_NOT_FOUND = -32601;
const INVALID_PARAMS = -32602;
const INTERNAL_ERROR = -32603;

/** What the editor sends; nothing in it is trusted until it is checked. */
interface RequestParams {
  textDocument?: { uri?: unknown };
  position?: unknown;
  context?: { triggerCharacter?: unknown };
  options?: { tabSize?: unknown; insertSpaces?: unknown };
}

interface Feature {
  command: string;
  position?: boolean;
  triggerCharacter?: boolean;
  convert: (result: unknown) => unknown;
  empty: () => unknown;
  extraArguments?: (params: RequestParams | undefined) => unknown[];
}

function isPosition(
  value: unknown,
): value is { line: number; character: number } {
  return (
    !!value &&
    typeof (value as { line?: unknown }).line === "number" &&
    typeof (value as { character?: unknown }).character === "number"
  );
}

const FEATURES: Record<string, Feature> = {
  "textDocument/completion": {
    command: "vscode.executeCompletionItemProvider",
    position: true,
    triggerCharacter: true,
    convert: (result) =>
      convertCompletion(result as CompletionList | undefined),
    empty: () => ({ isIncomplete: false, items: [] }),
  },
  "textDocument/hover": {
    command: "vscode.executeHoverProvider",
    position: true,
    convert: (result) => convertHover(result as Hover[] | undefined),
    empty: () => null,
  },
  "textDocument/signatureHelp": {
    command: "vscode.executeSignatureHelpProvider",
    position: true,
    triggerCharacter: true,
    convert: (result) =>
      convertSignatureHelp(result as SignatureHelp | undefined),
    empty: () => null,
  },
  "textDocument/definition": {
    command: "vscode.executeDefinitionProvider",
    position: true,
    convert: (result) =>
      convertDefinition(result as (Location | LocationLink)[] | undefined),
    empty: () => [],
  },
  "textDocument/references": {
    command: "vscode.executeReferenceProvider",
    position: true,
    convert: (result) => convertReferences(result as Location[] | undefined),
    empty: () => [],
  },
  "textDocument/documentSymbol": {
    command: "vscode.executeDocumentSymbolProvider",
    convert: (result) =>
      convertDocumentSymbols(
        result as (DocumentSymbol | SymbolInformation)[] | undefined,
      ),
    empty: () => [],
  },
  "textDocument/formatting": {
    command: "vscode.executeFormatDocumentProvider",
    convert: (result) => convertFormatting(result as TextEdit[] | undefined),
    empty: () => [],
    extraArguments: (params) => [
      {
        tabSize:
          typeof params?.options?.tabSize === "number"
            ? params.options.tabSize
            : 4,
        insertSpaces: params?.options?.insertSpaces !== false,
      },
    ],
  },
};

export function capabilities() {
  return {
    textDocumentSync: {
      openClose: true,
      change: 2,
      save: { includeText: false },
    },
    completionProvider: { resolveProvider: false },
    hoverProvider: true,
    signatureHelpProvider: {},
    definitionProvider: true,
    referencesProvider: true,
    documentSymbolProvider: true,
    documentFormattingProvider: true,
  };
}

function errorMessage(error: unknown): string {
  const message = (error as { message?: unknown } | null | undefined)?.message;
  return typeof message === "string" ? message : String(error);
}

export interface RequestHandlerOptions {
  vscode: typeof import("vscode");
  documents: DocumentRegistry;
  send: (message: Frame) => void;
  close: () => void;
  version: string;
  onDocumentOpened: (uri: string) => void;
  log?: (message: string) => void;
}

type RequestId = Frame["id"];

export function createRequestHandler({
  vscode,
  documents,
  send,
  close,
  version,
  onDocumentOpened,
  log = () => {},
}: RequestHandlerOptions): (message: Frame) => Promise<void> | undefined {
  const reply = (id: RequestId, result: unknown) =>
    send({ jsonrpc: "2.0", id, result });
  const fail = (id: RequestId, code: number, message: string) =>
    send({ jsonrpc: "2.0", id, error: { code, message } });

  async function answer(
    id: RequestId,
    method: string,
    params: RequestParams | undefined,
  ): Promise<void> {
    if (method === "initialize") {
      log(`initialize (facade ${version})`);
      reply(id, {
        capabilities: capabilities(),
        serverInfo: { name: SERVER_NAME, version },
      });
      return;
    }
    if (method === "shutdown") {
      log("shutdown");
      reply(id, null);
      return;
    }
    const feature = FEATURES[method];
    if (!feature) {
      log(`unhandled method ${method}`);
      fail(id, METHOD_NOT_FOUND, `Unhandled method ${method}`);
      return;
    }
    const uri = params?.textDocument?.uri;
    if (typeof uri !== "string" || uri === "") {
      log(`${method}: textDocument.uri is required`);
      fail(id, INVALID_PARAMS, "textDocument.uri is required");
      return;
    }
    const commandArguments: unknown[] = [];
    if (feature.position) {
      const position = params?.position;
      if (!isPosition(position)) {
        log(`${method}: position is required`);
        fail(id, INVALID_PARAMS, "position is required");
        return;
      }
      commandArguments.push({
        line: position.line,
        character: position.character,
      });
    }
    const document = documents.textDocument(uri);
    if (!document) {
      reply(id, feature.empty());
      return;
    }
    const triggerCharacter = params?.context?.triggerCharacter;
    if (feature.triggerCharacter && typeof triggerCharacter === "string") {
      commandArguments.push(triggerCharacter);
    }
    if (feature.extraArguments) {
      commandArguments.push(...feature.extraArguments(params));
    }
    try {
      const result = await vscode.commands.executeCommand(
        feature.command,
        document.uri,
        ...commandArguments,
      );
      reply(id, feature.convert(result));
    } catch (error) {
      log(`${method} failed: ${errorMessage(error)}`);
      fail(id, INTERNAL_ERROR, errorMessage(error));
    }
  }

  function notify(method: string, params: RequestParams | undefined): void {
    const uri = params?.textDocument?.uri;
    switch (method) {
      case "textDocument/didOpen":
        if (typeof uri === "string" && uri !== "") {
          log(`opened ${uri}`);
          documents.open(uri);
          onDocumentOpened(uri);
        }
        return;
      case "textDocument/didClose":
        if (typeof uri === "string") {
          log(`closed ${uri}`);
          documents.close(uri);
        }
        return;
      // The relay mirrors editor content into the extension host, so the facade
      // only tracks which documents are open.
      case "textDocument/didChange":
      case "textDocument/didSave":
        return;
      case "exit":
        log("exit");
        close();
        return;
      default:
        return;
    }
  }

  return function handle(message: Frame): Promise<void> | undefined {
    if (!message || typeof message.method !== "string") return undefined;
    if (message.id === undefined) {
      notify(message.method, message.params as RequestParams | undefined);
      return undefined;
    }
    return answer(
      message.id,
      message.method,
      message.params as RequestParams | undefined,
    ).catch((error) => {
      log(`${message.method} failed: ${errorMessage(error)}`);
      fail(message.id, INTERNAL_ERROR, errorMessage(error));
    });
  };
}
