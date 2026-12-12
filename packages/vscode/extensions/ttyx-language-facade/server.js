"use strict";

const {
  convertCompletion,
  convertDefinition,
  convertDocumentSymbols,
  convertFormatting,
  convertHover,
  convertReferences,
  convertSignatureHelp,
} = require("./convert.js");

const SERVER_NAME = "ttyx-language-facade";
const METHOD_NOT_FOUND = -32601;
const INVALID_PARAMS = -32602;
const INTERNAL_ERROR = -32603;

function isPosition(value) {
  return (
    !!value &&
    typeof value.line === "number" &&
    typeof value.character === "number"
  );
}

const FEATURES = {
  "textDocument/completion": {
    command: "vscode.executeCompletionItemProvider",
    position: true,
    triggerCharacter: true,
    convert: convertCompletion,
    empty: () => ({ isIncomplete: false, items: [] }),
  },
  "textDocument/hover": {
    command: "vscode.executeHoverProvider",
    position: true,
    convert: convertHover,
    empty: () => null,
  },
  "textDocument/signatureHelp": {
    command: "vscode.executeSignatureHelpProvider",
    position: true,
    triggerCharacter: true,
    convert: convertSignatureHelp,
    empty: () => null,
  },
  "textDocument/definition": {
    command: "vscode.executeDefinitionProvider",
    position: true,
    convert: convertDefinition,
    empty: () => [],
  },
  "textDocument/references": {
    command: "vscode.executeReferenceProvider",
    position: true,
    convert: convertReferences,
    empty: () => [],
  },
  "textDocument/documentSymbol": {
    command: "vscode.executeDocumentSymbolProvider",
    convert: convertDocumentSymbols,
    empty: () => [],
  },
  "textDocument/formatting": {
    command: "vscode.executeFormatDocumentProvider",
    convert: convertFormatting,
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

function capabilities() {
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

function createRequestHandler({
  vscode,
  documents,
  send,
  close,
  version,
  onDocumentOpened,
}) {
  const reply = (id, result) => send({ jsonrpc: "2.0", id, result });
  const fail = (id, code, message) =>
    send({ jsonrpc: "2.0", id, error: { code, message } });

  async function answer(id, method, params) {
    if (method === "initialize") {
      reply(id, {
        capabilities: capabilities(),
        serverInfo: { name: SERVER_NAME, version },
      });
      return;
    }
    if (method === "shutdown") {
      reply(id, null);
      return;
    }
    const feature = FEATURES[method];
    if (!feature) {
      fail(id, METHOD_NOT_FOUND, `Unhandled method ${method}`);
      return;
    }
    const uri = params?.textDocument?.uri;
    if (typeof uri !== "string" || uri === "") {
      fail(id, INVALID_PARAMS, "textDocument.uri is required");
      return;
    }
    const commandArguments = [];
    if (feature.position) {
      const position = params?.position;
      if (!isPosition(position)) {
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
      fail(id, INTERNAL_ERROR, error?.message ?? String(error));
    }
  }

  function notify(method, params) {
    const uri = params?.textDocument?.uri;
    switch (method) {
      case "textDocument/didOpen":
        if (typeof uri === "string" && uri !== "") {
          documents.open(uri);
          onDocumentOpened(uri);
        }
        return;
      case "textDocument/didClose":
        if (typeof uri === "string") documents.close(uri);
        return;
      // The relay mirrors editor content into the extension host, so the facade
      // only tracks which documents are open.
      case "textDocument/didChange":
      case "textDocument/didSave":
        return;
      case "exit":
        close();
        return;
      default:
        return;
    }
  }

  return function handle(message) {
    if (!message || typeof message.method !== "string") return undefined;
    if (message.id === undefined) {
      notify(message.method, message.params);
      return undefined;
    }
    return answer(message.id, message.method, message.params).catch((error) => {
      fail(message.id, INTERNAL_ERROR, error?.message ?? String(error));
    });
  };
}

module.exports = { SERVER_NAME, capabilities, createRequestHandler };
