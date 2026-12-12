import assert from "node:assert/strict";
import test from "node:test";

import {
  CLIENT_URI,
  facade,
  fakeUri,
  fakeVscode,
  REMOTE_URI,
} from "./facade-support.mjs";

const { SERVER_NAME, capabilities, createRequestHandler } = facade.server;
const { createDocumentRegistry } = facade.documents;

const VERSION = "1.103.0";

function setup({ executeCommand, textDocuments } = {}) {
  const sent = [];
  const opened = [];
  let closed = 0;
  const vscode = fakeVscode({
    documents: textDocuments ?? [{ uri: fakeUri(REMOTE_URI) }],
    executeCommand,
  });
  const documents = createDocumentRegistry(vscode);
  const handle = createRequestHandler({
    vscode,
    documents,
    send: (message) => sent.push(message),
    close: () => {
      closed += 1;
    },
    version: VERSION,
    onDocumentOpened: (uri) => opened.push(uri),
  });
  return {
    sent,
    opened,
    documents,
    handle,
    closeCount: () => closed,
    open() {
      handle({
        jsonrpc: "2.0",
        method: "textDocument/didOpen",
        params: {
          textDocument: {
            uri: CLIENT_URI,
            languageId: "rust",
            version: 1,
            text: "",
          },
        },
      });
    },
  };
}

test("initialize advertises only the supported capabilities", async () => {
  const { sent, handle } = setup();

  await handle({
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: { processId: null, rootUri: null, capabilities: {} },
  });

  assert.deepEqual(sent, [
    {
      jsonrpc: "2.0",
      id: 1,
      result: {
        capabilities: {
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
        },
        serverInfo: { name: SERVER_NAME, version: VERSION },
      },
    },
  ]);
  assert.deepEqual(capabilities(), sent[0].result.capabilities);
});

test("unsupported methods fail with method not found", async () => {
  const { sent, handle } = setup();
  handle({
    jsonrpc: "2.0",
    method: "textDocument/didOpen",
    params: { textDocument: { uri: CLIENT_URI } },
  });

  for (const [id, method] of [
    [2, "textDocument/rename"],
    [3, "textDocument/semanticTokens/full"],
    [4, "completionItem/resolve"],
    [5, "workspace/symbol"],
  ]) {
    await handle({
      jsonrpc: "2.0",
      id,
      method,
      params: {
        textDocument: { uri: CLIENT_URI },
        position: { line: 0, character: 0 },
      },
    });
    assert.deepEqual(sent.at(-1), {
      jsonrpc: "2.0",
      id,
      error: { code: -32601, message: `Unhandled method ${method}` },
    });
  }
});

test("a document the extension host does not have answers empty results", async () => {
  let dispatched = 0;
  const { sent, handle } = setup({
    executeCommand: async () => {
      dispatched += 1;
      return undefined;
    },
  });

  const expected = [
    ["textDocument/completion", { isIncomplete: false, items: [] }],
    ["textDocument/hover", null],
    ["textDocument/signatureHelp", null],
    ["textDocument/definition", []],
    ["textDocument/references", []],
    ["textDocument/documentSymbol", []],
    ["textDocument/formatting", []],
  ];
  let id = 10;
  for (const [method, result] of expected) {
    await handle({
      jsonrpc: "2.0",
      id,
      method,
      params: {
        textDocument: { uri: CLIENT_URI },
        position: { line: 0, character: 0 },
      },
    });
    assert.deepEqual(sent.at(-1), { jsonrpc: "2.0", id, result }, method);
    id += 1;
  }

  assert.equal(dispatched, 0);
});

test("a closed document answers empty results again", async () => {
  const { sent, handle } = setup();
  handle({
    jsonrpc: "2.0",
    method: "textDocument/didOpen",
    params: { textDocument: { uri: CLIENT_URI } },
  });
  handle({
    jsonrpc: "2.0",
    method: "textDocument/didClose",
    params: { textDocument: { uri: CLIENT_URI } },
  });

  await handle({
    jsonrpc: "2.0",
    id: 1,
    method: "textDocument/documentSymbol",
    params: { textDocument: { uri: CLIENT_URI } },
  });

  assert.deepEqual(sent, [{ jsonrpc: "2.0", id: 1, result: [] }]);
});

test("requests dispatch to the provider commands with the extension host uri", async () => {
  const calls = [];
  const { sent, handle } = setup({
    executeCommand: async (command, ...args) => {
      calls.push({ command, args });
      return undefined;
    },
  });
  handle({
    jsonrpc: "2.0",
    method: "textDocument/didOpen",
    params: { textDocument: { uri: CLIENT_URI } },
  });

  await handle({
    jsonrpc: "2.0",
    id: 1,
    method: "textDocument/hover",
    params: {
      textDocument: { uri: CLIENT_URI },
      position: { line: 1, character: 8 },
    },
  });
  await handle({
    jsonrpc: "2.0",
    id: 2,
    method: "textDocument/completion",
    params: {
      textDocument: { uri: CLIENT_URI },
      position: { line: 1, character: 8 },
      context: { triggerKind: 2, triggerCharacter: "." },
    },
  });
  await handle({
    jsonrpc: "2.0",
    id: 3,
    method: "textDocument/signatureHelp",
    params: {
      textDocument: { uri: CLIENT_URI },
      position: { line: 1, character: 8 },
    },
  });
  await handle({
    jsonrpc: "2.0",
    id: 4,
    method: "textDocument/definition",
    params: {
      textDocument: { uri: CLIENT_URI },
      position: { line: 1, character: 8 },
    },
  });
  await handle({
    jsonrpc: "2.0",
    id: 5,
    method: "textDocument/references",
    params: {
      textDocument: { uri: CLIENT_URI },
      position: { line: 1, character: 8 },
      context: { includeDeclaration: true },
    },
  });
  await handle({
    jsonrpc: "2.0",
    id: 6,
    method: "textDocument/documentSymbol",
    params: { textDocument: { uri: CLIENT_URI } },
  });
  await handle({
    jsonrpc: "2.0",
    id: 7,
    method: "textDocument/formatting",
    params: {
      textDocument: { uri: CLIENT_URI },
      options: { tabSize: 2, insertSpaces: false },
    },
  });

  assert.deepEqual(
    calls.map((call) => call.command),
    [
      "vscode.executeHoverProvider",
      "vscode.executeCompletionItemProvider",
      "vscode.executeSignatureHelpProvider",
      "vscode.executeDefinitionProvider",
      "vscode.executeReferenceProvider",
      "vscode.executeDocumentSymbolProvider",
      "vscode.executeFormatDocumentProvider",
    ],
  );
  assert.equal(calls.length, 7);
  for (const call of calls) {
    assert.equal(call.args[0].toString(), REMOTE_URI);
  }
  assert.deepEqual(calls[0].args.slice(1), [{ line: 1, character: 8 }]);
  assert.deepEqual(calls[1].args.slice(1), [{ line: 1, character: 8 }, "."]);
  assert.deepEqual(calls[2].args.slice(1), [{ line: 1, character: 8 }]);
  assert.deepEqual(calls[3].args.slice(1), [{ line: 1, character: 8 }]);
  assert.deepEqual(calls[4].args.slice(1), [{ line: 1, character: 8 }]);
  assert.deepEqual(calls[5].args.slice(1), []);
  assert.deepEqual(calls[6].args.slice(1), [
    { tabSize: 2, insertSpaces: false },
  ]);
  assert.equal(sent.length, 7);
});

test("a provider that throws fails the request without ending the session", async () => {
  const { sent, handle, closeCount } = setup({
    executeCommand: async () => {
      throw new Error("provider exploded");
    },
  });
  handle({
    jsonrpc: "2.0",
    method: "textDocument/didOpen",
    params: { textDocument: { uri: CLIENT_URI } },
  });

  await handle({
    jsonrpc: "2.0",
    id: 1,
    method: "textDocument/hover",
    params: {
      textDocument: { uri: CLIENT_URI },
      position: { line: 0, character: 0 },
    },
  });

  assert.deepEqual(sent, [
    {
      jsonrpc: "2.0",
      id: 1,
      error: { code: -32603, message: "provider exploded" },
    },
  ]);
  assert.equal(closeCount(), 0);
});

test("malformed parameters fail with invalid params", async () => {
  const { sent, handle } = setup();

  await handle({
    jsonrpc: "2.0",
    id: 1,
    method: "textDocument/hover",
    params: { position: { line: 0, character: 0 } },
  });
  await handle({
    jsonrpc: "2.0",
    id: 2,
    method: "textDocument/hover",
    params: { textDocument: { uri: "" }, position: { line: 0, character: 0 } },
  });
  await handle({
    jsonrpc: "2.0",
    id: 3,
    method: "textDocument/hover",
    params: { textDocument: { uri: CLIENT_URI } },
  });
  await handle({
    jsonrpc: "2.0",
    id: 4,
    method: "textDocument/definition",
    params: {
      textDocument: { uri: CLIENT_URI },
      position: { line: "1", character: 8 },
    },
  });

  assert.deepEqual(
    sent.map((message) => message.error.code),
    [-32602, -32602, -32602, -32602],
  );
});

test("notifications track open documents and answer nothing", () => {
  const { sent, opened, handle, documents, closeCount } = setup();

  for (const method of [
    "initialized",
    "textDocument/didChange",
    "textDocument/didSave",
    "$/cancelRequest",
    "textDocument/unknown",
  ]) {
    handle({
      jsonrpc: "2.0",
      method,
      params: { textDocument: { uri: CLIENT_URI, version: 2 } },
    });
  }
  assert.equal(sent.length, 0);
  assert.equal(documents.textDocument(CLIENT_URI), undefined);

  handle({
    jsonrpc: "2.0",
    method: "textDocument/didOpen",
    params: {
      textDocument: { uri: CLIENT_URI, languageId: "rust", version: 1 },
    },
  });
  assert.deepEqual(opened, [CLIENT_URI]);
  assert.notEqual(documents.textDocument(CLIENT_URI), undefined);

  handle({ jsonrpc: "2.0", method: "exit" });
  assert.equal(closeCount(), 1);
  assert.equal(sent.length, 0);
});

test("shutdown answers null", async () => {
  const { sent, handle } = setup();

  await handle({ jsonrpc: "2.0", id: 1, method: "shutdown" });

  assert.deepEqual(sent, [{ jsonrpc: "2.0", id: 1, result: null }]);
});
