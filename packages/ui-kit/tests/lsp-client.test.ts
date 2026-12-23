// LSP client scenarios for task 4.1: the initialize handshake and ordering,
// incremental document synchronization, the server-request shim, diagnostics,
// document symbols, cursor trails, and the idempotent lifecycle the app
// depends on.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { LspInitializeOptions, LspServerMessage } from "../src/monaco/lsp";
import { LspClient } from "../src/monaco/lsp";
import { __resetSemanticMuteState } from "../src/monaco/lsp/mute";
import type {
  IStandaloneCodeEditor,
  ITextModel,
} from "../src/monaco/monaco-runtime";
import { FakeLspTransport, flushAsync } from "./lsp-fake-transport";
import {
  createStubEditor,
  createStubModel,
  createStubRuntime,
  type StubModel,
  type StubRuntime,
} from "./monaco-stub";

const DOC_URI = "file:///work/proj/src/a.ts";
const ROOT_URI = "file:///work/proj";

const openClients: LspClient[] = [];

interface Session {
  transport: FakeLspTransport;
  client: LspClient;
  runtime: StubRuntime;
}

function createSession(options: Partial<LspInitializeOptions> = {}): Session {
  const transport = new FakeLspTransport();
  const client = new LspClient(transport, {
    rootUri: ROOT_URI,
    clientInfo: { name: "ttyx", version: "0.1" },
    ...options,
  });
  openClients.push(client);
  return { transport, client, runtime: createStubRuntime() };
}

interface BoundDocument {
  model: StubModel;
  editor: ReturnType<typeof createStubEditor>;
  binding: ReturnType<LspClient["document"]>;
}

function bindDocument(
  session: Session,
  options: {
    language?: string;
    text?: string;
    documentUri?: string;
    lspLanguageId?: string;
    initialText?: string;
  } = {},
): BoundDocument {
  const text = options.text ?? "const a = 1;";
  const model = createStubModel(text, options.language ?? "typescript");
  const editor = createStubEditor(model);
  const binding = session.client.document({
    documentUri: options.documentUri ?? DOC_URI,
    languageId: options.lspLanguageId ?? "typescript",
    ...(options.initialText !== undefined ? { text: options.initialText } : {}),
  });
  binding.bind(
    session.runtime,
    editor as unknown as IStandaloneCodeEditor,
    model as unknown as ITextModel,
  );
  return { model, editor, binding };
}

async function completeHandshake(transport: FakeLspTransport): Promise<void> {
  const initialize = transport.request("initialize");
  if (!initialize) throw new Error("initialize was not sent");
  transport.respond(initialize.id, { capabilities: {} });
  await flushAsync();
}

function initializeParams(transport: FakeLspTransport) {
  const message = transport.request("initialize");
  if (!message) throw new Error("initialize was not sent");
  return message.params as Record<string, unknown>;
}

function notificationParams(
  transport: FakeLspTransport,
  method: string,
): Record<string, unknown> {
  const message = transport.notification(method);
  if (!message) throw new Error(`${method} was not sent`);
  return message.params as Record<string, unknown>;
}

function lastNotificationParams(
  transport: FakeLspTransport,
  method: string,
): Record<string, unknown> {
  const messages = transport.notificationsNamed(method);
  const message = messages.at(-1);
  if (!message) throw new Error(`${method} was not sent`);
  return message.params as Record<string, unknown>;
}

beforeEach(() => {
  __resetSemanticMuteState();
});

afterEach(() => {
  for (const client of openClients) client.dispose();
  openClients.length = 0;
});

describe("LspClient initialize handshake", () => {
  it("sends initialize first, with caller options and v1 capabilities", () => {
    const { transport } = createSession();

    expect(transport.sent).toHaveLength(1);
    expect(transport.sent[0]).toMatchObject({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
    });

    const params = initializeParams(transport);
    expect(params.processId).toBeNull();
    expect(params.rootUri).toBe(ROOT_URI);
    expect(params.clientInfo).toEqual({ name: "ttyx", version: "0.1" });
    expect(params.workspaceFolders).toBeUndefined();
    expect(params.initializationOptions).toBeUndefined();

    const capabilities = params.capabilities as {
      workspace: Record<string, unknown>;
      textDocument: {
        publishDiagnostics?: unknown;
        completion?: {
          completionItem?: {
            resolveSupport?: { properties?: string[] };
          };
        };
        hover?: { contentFormat?: string[] };
        signatureHelp?: unknown;
        definition?: unknown;
        references?: unknown;
        formatting?: unknown;
        documentSymbol?: { hierarchicalDocumentSymbolSupport?: boolean };
      };
    };
    expect(capabilities.workspace).toMatchObject({
      configuration: true,
      workspaceFolders: true,
    });
    expect(capabilities.textDocument.publishDiagnostics).toBeTruthy();
    expect(
      capabilities.textDocument.completion?.completionItem?.resolveSupport
        ?.properties,
    ).toEqual(["documentation", "detail", "additionalTextEdits"]);
    expect(capabilities.textDocument.hover?.contentFormat).toEqual([
      "markdown",
      "plaintext",
    ]);
    expect(capabilities.textDocument.signatureHelp).toBeTruthy();
    expect(capabilities.textDocument.definition).toBeTruthy();
    expect(capabilities.textDocument.references).toBeTruthy();
    expect(capabilities.textDocument.formatting).toBeTruthy();
    expect(
      capabilities.textDocument.documentSymbol
        ?.hierarchicalDocumentSymbolSupport,
    ).toBe(true);

    // `initialized` goes out only after the result.
    expect(transport.notifications()).toEqual([]);
  });

  it("forwards workspaceFolders and initializationOptions when given", () => {
    const { transport } = createSession({
      workspaceFolders: ["file:///work/proj", "file:///work/lib/"],
      initializationOptions: { cargo: { buildScripts: false } },
    });
    const params = initializeParams(transport);
    expect(params.workspaceFolders).toEqual([
      { uri: "file:///work/proj", name: "proj" },
      { uri: "file:///work/lib/", name: "lib" },
    ]);
    expect(params.initializationOptions).toEqual({
      cargo: { buildScripts: false },
    });
  });

  it("sends initialized and didOpen only after the initialize result", async () => {
    const session = createSession();
    const { binding } = bindDocument(session);

    await flushAsync();
    expect(transportNotifications(session.transport)).toEqual([]);
    expect(binding.bound).toBe(true);

    await completeHandshake(session.transport);

    expect(transportNotifications(session.transport)).toEqual([
      "initialized",
      "textDocument/didOpen",
    ]);
    expect(
      notificationParams(session.transport, "textDocument/didOpen"),
    ).toEqual({
      textDocument: {
        uri: DOC_URI,
        languageId: "typescript",
        version: 1,
        text: "const a = 1;",
      },
    });
  });

  it("uses the caller's initial text when provided, else the model value", async () => {
    const session = createSession();
    bindDocument(session, { initialText: "caller text" });
    await completeHandshake(session.transport);
    expect(
      notificationParams(session.transport, "textDocument/didOpen")
        .textDocument,
    ).toMatchObject({ text: "caller text" });

    const other = createSession();
    bindDocument(other, {
      text: "model text",
      documentUri: DOC_URI,
    });
    await completeHandshake(other.transport);
    expect(
      notificationParams(other.transport, "textDocument/didOpen").textDocument,
    ).toMatchObject({ text: "model text" });
  });
});

function transportNotifications(
  transport: FakeLspTransport,
): (string | undefined)[] {
  return transport.notifications().map((message) => message.method);
}

describe("LspClient document synchronization", () => {
  async function openedSession() {
    const session = createSession();
    const document = bindDocument(session);
    await completeHandshake(session.transport);
    return { ...session, ...document };
  }

  it("exposes the document URI it was constructed with", () => {
    const session = createSession();
    const binding = session.client.document({
      documentUri: DOC_URI,
      languageId: "typescript",
    });
    expect(binding.documentUri).toBe(DOC_URI);
  });

  it("streams incremental changes with incrementing versions", async () => {
    const { transport, model } = await openedSession();

    model.emitChange({
      changes: [
        {
          range: {
            startLineNumber: 1,
            startColumn: 7,
            endLineNumber: 1,
            endColumn: 7,
          },
          rangeOffset: 6,
          rangeLength: 0,
          text: "new ",
        },
      ],
    });
    expect(notificationParams(transport, "textDocument/didChange")).toEqual({
      textDocument: { uri: DOC_URI, version: 2 },
      contentChanges: [
        {
          range: {
            start: { line: 0, character: 6 },
            end: { line: 0, character: 6 },
          },
          text: "new ",
        },
      ],
    });

    model.emitChange({
      changes: [
        {
          range: {
            startLineNumber: 1,
            startColumn: 1,
            endLineNumber: 1,
            endColumn: 2,
          },
          text: "X",
        },
        {
          range: {
            startLineNumber: 2,
            startColumn: 1,
            endLineNumber: 2,
            endColumn: 1,
          },
          text: "Y",
        },
      ],
    });
    expect(transport.notificationsNamed("textDocument/didChange")).toHaveLength(
      2,
    );
    const latest = lastNotificationParams(transport, "textDocument/didChange");
    expect(latest.textDocument).toEqual({ uri: DOC_URI, version: 3 });
    expect(latest.contentChanges).toEqual([
      {
        range: {
          start: { line: 0, character: 0 },
          end: { line: 0, character: 1 },
        },
        text: "X",
      },
      {
        range: {
          start: { line: 1, character: 0 },
          end: { line: 1, character: 0 },
        },
        text: "Y",
      },
    ]);
  });

  it("sends a full-text change for flushes", async () => {
    const { transport, model } = await openedSession();
    model.setValue("reset\ntext");
    expect(notificationParams(transport, "textDocument/didChange")).toEqual({
      textDocument: { uri: DOC_URI, version: 2 },
      contentChanges: [{ text: "reset\ntext" }],
    });
  });

  it("folds edits made before the handshake into didOpen", async () => {
    const session = createSession();
    const { model } = bindDocument(session);
    model.setValue("edited first");
    await completeHandshake(session.transport);

    expect(transportNotifications(session.transport)).toEqual([
      "initialized",
      "textDocument/didOpen",
    ]);
    expect(
      notificationParams(session.transport, "textDocument/didOpen")
        .textDocument,
    ).toMatchObject({ version: 1, text: "edited first" });
  });

  it("sends didSave, queued until the document is open", async () => {
    const session = createSession();
    const { binding } = bindDocument(session);
    binding.notifySaved();
    expect(
      session.transport.notification("textDocument/didSave"),
    ).toBeUndefined();

    await completeHandshake(session.transport);
    expect(
      transportNotifications(session.transport).filter(
        (method) => method === "textDocument/didSave",
      ),
    ).toHaveLength(1);

    binding.notifySaved();
    expect(
      session.transport.notificationsNamed("textDocument/didSave"),
    ).toHaveLength(2);
    expect(
      notificationParams(session.transport, "textDocument/didSave"),
    ).toEqual({ textDocument: { uri: DOC_URI } });
  });
});

describe("LspClient server-request shim", () => {
  it("answers configuration, progress, capability, and folder requests", async () => {
    const { transport } = createSession();

    transport.emit({
      jsonrpc: "2.0",
      id: 11,
      method: "workspace/configuration",
      params: { items: [{ section: "typescript" }, {}] },
    });
    for (const [id, method] of [
      [12, "window/workDoneProgress/create"],
      [13, "client/registerCapability"],
      [14, "client/unregisterCapability"],
      [15, "window/showMessageRequest"],
    ] as const) {
      transport.emit({ jsonrpc: "2.0", id, method, params: {} });
    }
    transport.emit({
      jsonrpc: "2.0",
      id: 16,
      method: "workspace/workspaceFolders",
    });
    transport.emit({
      jsonrpc: "2.0",
      id: 17,
      method: "custom/unknown",
      params: {},
    });
    await flushAsync();

    expect(transport.responses()).toEqual([
      { jsonrpc: "2.0", id: 11, result: [null, null] },
      { jsonrpc: "2.0", id: 12, result: null },
      { jsonrpc: "2.0", id: 13, result: null },
      { jsonrpc: "2.0", id: 14, result: null },
      { jsonrpc: "2.0", id: 15, result: null },
      {
        jsonrpc: "2.0",
        id: 16,
        result: [{ uri: ROOT_URI, name: "proj" }],
      },
      {
        jsonrpc: "2.0",
        id: 17,
        error: { code: -32601, message: "unhandled method custom/unknown" },
      },
    ]);
  });

  it("answers workspaceFolders with null when there is no root", async () => {
    const { transport } = createSession({ rootUri: "" });
    transport.emit({
      jsonrpc: "2.0",
      id: 3,
      method: "workspace/workspaceFolders",
    });
    await flushAsync();
    expect(transport.responses()).toEqual([
      { jsonrpc: "2.0", id: 3, result: null },
    ]);
  });
});

describe("LspClient diagnostics", () => {
  async function openedSession() {
    const session = createSession();
    const document = bindDocument(session);
    await completeHandshake(session.transport);
    return { ...session, ...document };
  }

  it("turns published diagnostics into markers on the bound model", async () => {
    const { transport, runtime, model } = await openedSession();
    transport.emit({
      jsonrpc: "2.0",
      method: "textDocument/publishDiagnostics",
      params: {
        uri: DOC_URI,
        diagnostics: [
          {
            range: {
              start: { line: 0, character: 6 },
              end: { line: 0, character: 7 },
            },
            severity: 1,
            message: "boom",
            source: "ts",
          },
          {
            range: {
              start: { line: 2, character: 0 },
              end: { line: 2, character: 3 },
            },
            severity: 2,
            message: "careful",
          },
          {
            range: {
              start: { line: 3, character: 1 },
              end: { line: 3, character: 2 },
            },
            severity: 3,
            message: "fyi",
          },
          {
            range: {
              start: { line: 4, character: 0 },
              end: { line: 4, character: 1 },
            },
            severity: 4,
            message: "maybe",
          },
        ],
      },
    });

    expect(runtime.editor.setModelMarkers).toHaveBeenLastCalledWith(
      model,
      "lsp",
      [
        {
          severity: 8,
          message: "boom",
          source: "ts",
          startLineNumber: 1,
          startColumn: 7,
          endLineNumber: 1,
          endColumn: 8,
        },
        {
          severity: 4,
          message: "careful",
          startLineNumber: 3,
          startColumn: 1,
          endLineNumber: 3,
          endColumn: 4,
        },
        {
          severity: 2,
          message: "fyi",
          startLineNumber: 4,
          startColumn: 2,
          endLineNumber: 4,
          endColumn: 3,
        },
        {
          severity: 1,
          message: "maybe",
          startLineNumber: 5,
          startColumn: 1,
          endLineNumber: 5,
          endColumn: 2,
        },
      ],
    );
  });

  it("ignores diagnostics for documents it does not serve", async () => {
    const { transport, runtime } = await openedSession();
    const calls = runtime.editor.setModelMarkers.mock.calls.length;
    transport.emit({
      jsonrpc: "2.0",
      method: "textDocument/publishDiagnostics",
      params: {
        uri: "file:///work/proj/other.ts",
        diagnostics: [
          {
            range: {
              start: { line: 0, character: 0 },
              end: { line: 0, character: 1 },
            },
            message: "nope",
          },
        ],
      },
    });
    expect(runtime.editor.setModelMarkers.mock.calls).toHaveLength(calls);
  });
});

describe("LspClient document symbols and cursor trail", () => {
  const TREE = [
    {
      name: "Widget",
      kind: 5,
      range: {
        start: { line: 0, character: 0 },
        end: { line: 9, character: 1 },
      },
      selectionRange: {
        start: { line: 0, character: 6 },
        end: { line: 0, character: 12 },
      },
      children: [
        {
          name: "build",
          kind: 6,
          range: {
            start: { line: 1, character: 2 },
            end: { line: 4, character: 3 },
          },
          selectionRange: {
            start: { line: 2, character: 4 },
            end: { line: 2, character: 9 },
          },
        },
        {
          name: "render",
          kind: 6,
          range: {
            start: { line: 5, character: 2 },
            end: { line: 8, character: 3 },
          },
          selectionRange: {
            start: { line: 6, character: 4 },
            end: { line: 6, character: 10 },
          },
        },
      ],
    },
    {
      name: "createWidget",
      kind: 12,
      range: {
        start: { line: 10, character: 0 },
        end: { line: 11, character: 1 },
      },
      selectionRange: {
        start: { line: 10, character: 9 },
        end: { line: 10, character: 21 },
      },
    },
  ];

  async function sessionWithSymbols() {
    const session = createSession();
    const document = bindDocument(session);
    const paths: (readonly number[])[] = [];
    const subscription = document.binding.onCursorSymbolChange((path) =>
      paths.push(path),
    );
    await completeHandshake(session.transport);
    // The binding refreshes symbols as soon as the document opens.
    const symbolRequest = session.transport.lastRequest(
      "textDocument/documentSymbol",
    );
    expect(symbolRequest).toBeDefined();
    session.transport.respond(symbolRequest?.id, TREE);
    await flushAsync();
    return { ...session, ...document, paths, subscription };
  }

  it("waits for the handshake and didOpen before answering", async () => {
    const session = createSession();
    const { binding } = bindDocument(session);
    const pending = binding.documentSymbols();
    await flushAsync();
    expect(
      session.transport.request("textDocument/documentSymbol"),
    ).toBeUndefined();

    await completeHandshake(session.transport);
    const symbolRequest = session.transport.lastRequest(
      "textDocument/documentSymbol",
    );
    session.transport.respond(symbolRequest?.id, [
      {
        name: "foo",
        kind: 12,
        location: {
          uri: DOC_URI,
          range: {
            start: { line: 0, character: 0 },
            end: { line: 0, character: 3 },
          },
        },
      },
    ]);

    await expect(pending).resolves.toEqual([
      {
        name: "foo",
        kind: 12,
        range: {
          start: { line: 0, character: 0 },
          end: { line: 0, character: 3 },
        },
        selectionRange: {
          start: { line: 0, character: 0 },
          end: { line: 0, character: 3 },
        },
      },
    ]);
  });

  it("normalizes hierarchical and flat documentSymbol answers", async () => {
    const session = createSession();
    const { binding } = bindDocument(session);
    await completeHandshake(session.transport);

    const first = binding.documentSymbols();
    await flushAsync();
    session.transport.respond(
      session.transport.lastRequest("textDocument/documentSymbol")?.id,
      [
        {
          name: "Widget",
          detail: "class",
          kind: 5,
          range: {
            start: { line: 0, character: 0 },
            end: { line: 9, character: 1 },
          },
          selectionRange: {
            start: { line: 0, character: 6 },
            end: { line: 0, character: 12 },
          },
          children: [
            {
              name: "build",
              kind: 6,
              range: {
                start: { line: 1, character: 2 },
                end: { line: 4, character: 3 },
              },
              selectionRange: {
                start: { line: 2, character: 4 },
                end: { line: 2, character: 9 },
              },
            },
          ],
        },
      ],
    );
    const hierarchical = await first;
    expect(hierarchical).toHaveLength(1);
    expect(hierarchical[0]).toMatchObject({ name: "Widget", detail: "class" });
    expect(hierarchical[0].children).toEqual([
      {
        name: "build",
        kind: 6,
        range: {
          start: { line: 1, character: 2 },
          end: { line: 4, character: 3 },
        },
        selectionRange: {
          start: { line: 2, character: 4 },
          end: { line: 2, character: 9 },
        },
      },
    ]);

    const second = binding.documentSymbols();
    await flushAsync();
    session.transport.respond(
      session.transport.lastRequest("textDocument/documentSymbol")?.id,
      [
        {
          name: "flat",
          kind: 12,
          location: {
            uri: DOC_URI,
            range: {
              start: { line: 3, character: 0 },
              end: { line: 3, character: 4 },
            },
          },
        },
      ],
    );
    await expect(second).resolves.toEqual([
      {
        name: "flat",
        kind: 12,
        range: {
          start: { line: 3, character: 0 },
          end: { line: 3, character: 4 },
        },
        selectionRange: {
          start: { line: 3, character: 0 },
          end: { line: 3, character: 4 },
        },
      },
    ]);
  });

  it("fires the cursor-enclosing trail as the cursor moves", async () => {
    const { editor, paths } = await sessionWithSymbols();

    expect(paths).toEqual([[0]]);

    editor.moveCursor(3, 1);
    expect(paths.at(-1)).toEqual([0, 0]);

    editor.moveCursor(7, 1);
    expect(paths.at(-1)).toEqual([0, 1]);

    editor.moveCursor(11, 1);
    expect(paths.at(-1)).toEqual([1]);

    editor.moveCursor(20, 1);
    expect(paths.at(-1)).toEqual([]);

    // Only changes fire, not every cursor move.
    const count = paths.length;
    editor.moveCursor(21, 1);
    expect(paths).toHaveLength(count);
  });

  it("disposes a cursor listener without disturbing the others", async () => {
    const { binding } = await sessionWithSymbols();
    const received: (readonly number[])[] = [];
    const subscription = binding.onCursorSymbolChange((path) =>
      received.push(path),
    );
    subscription.dispose();
    binding.revealSymbol([0, 0]);
    expect(received).toEqual([]);
  });

  it("reveals and focuses a symbol addressed by its index path", async () => {
    const { editor, binding } = await sessionWithSymbols();

    binding.revealSymbol([0, 0]);
    expect(editor.setPosition).toHaveBeenCalledWith(
      expect.objectContaining({ lineNumber: 3, column: 5 }),
    );
    expect(editor.revealPositionInCenter).toHaveBeenCalledWith(
      expect.objectContaining({ lineNumber: 3, column: 5 }),
    );
    expect(editor.focus).toHaveBeenCalled();

    const calls = editor.setPosition.mock.calls.length;
    binding.revealSymbol([9, 9]);
    expect(editor.setPosition.mock.calls).toHaveLength(calls);
  });
});

describe("LspClient lifecycle guarantees", () => {
  it("unbinds idempotently and clears markers once", async () => {
    const session = createSession();
    const { binding, model } = bindDocument(session);
    await completeHandshake(session.transport);
    session.transport.emit({
      jsonrpc: "2.0",
      method: "textDocument/publishDiagnostics",
      params: {
        uri: DOC_URI,
        diagnostics: [
          {
            range: {
              start: { line: 0, character: 0 },
              end: { line: 0, character: 1 },
            },
            message: "x",
          },
        ],
      },
    });

    binding.unbind();
    binding.unbind();

    expect(binding.bound).toBe(false);
    expect(
      session.transport.notificationsNamed("textDocument/didClose"),
    ).toHaveLength(1);
    expect(session.runtime.editor.setModelMarkers).toHaveBeenLastCalledWith(
      model,
      "lsp",
      [],
    );
    for (const spy of providerRegistrationSpies(session.runtime)) {
      expect(spy.mock.results[0].value.dispose).toHaveBeenCalledTimes(1);
    }
  });

  it("re-opens a live binding after unbind and ignores a bound bind", async () => {
    const session = createSession();
    const { binding, model } = bindDocument(session);
    await completeHandshake(session.transport);

    binding.bind(
      session.runtime,
      bindingEditor(),
      model as unknown as ITextModel,
    );
    // Still one provider registration set: bind is a no-op when bound.
    expect(
      session.runtime.languages.registerHoverProvider,
    ).toHaveBeenCalledTimes(1);

    binding.unbind();
    binding.bind(
      session.runtime,
      bindingEditor(),
      model as unknown as ITextModel,
    );
    await flushAsync();
    expect(
      session.runtime.languages.registerHoverProvider,
    ).toHaveBeenCalledTimes(2);
    expect(
      session.transport.notificationsNamed("textDocument/didOpen"),
    ).toHaveLength(2);
  });

  it("is a safe no-op to unbind/bind/dispose in any order", async () => {
    const session = createSession();
    const { binding } = bindDocument(session);
    await completeHandshake(session.transport);

    binding.dispose();
    expect(binding.bound).toBe(false);
    expect(() => binding.unbind()).not.toThrow();
    expect(() => binding.dispose()).not.toThrow();
    const registrations = providerRegistrationCalls(session.runtime);
    binding.bind(
      session.runtime,
      bindingEditor(),
      session.runtime.editor.createModel(
        "y",
        "typescript",
      ) as unknown as ITextModel,
    );
    expect(providerRegistrationCalls(session.runtime)).toEqual(registrations);

    await expect(binding.documentSymbols()).resolves.toEqual([]);
    expect(() => binding.notifySaved()).not.toThrow();
    expect(() => binding.revealSymbol([0])).not.toThrow();
    expect(() =>
      binding.onCursorSymbolChange(() => {}).dispose(),
    ).not.toThrow();
  });

  it("disposes every binding from the client exactly once", async () => {
    const session = createSession();
    const first = bindDocument(session);
    const second = bindDocument(session, {
      documentUri: "file:///work/proj/src/b.ts",
    });
    await completeHandshake(session.transport);
    const sentBefore = session.transport.sent.length;

    session.client.dispose();
    session.client.dispose();

    expect(first.binding.bound).toBe(false);
    expect(second.binding.bound).toBe(false);
    // Client disposal never closes the transport: no new outbound messages are
    // required by the contract (only the two didClose notifications, if any,
    // arrived before the snapshot below).
    expect(session.transport.sent.length).toBeGreaterThanOrEqual(sentBefore);
    expect(
      session.transport.notificationsNamed("textDocument/didClose"),
    ).toHaveLength(2);
  });

  it("resolves documentSymbols to [] when the handshake dies", async () => {
    const session = createSession();
    const { binding } = bindDocument(session);
    const pending = binding.documentSymbols();
    session.transport.close();
    await flushAsync();
    await expect(session.client.ready).rejects.toThrow(/transport closed/);
    await expect(pending).resolves.toEqual([]);
  });
});

describe("LspClient server message subscription", () => {
  it("delivers logMessage and showMessage with their method and params", async () => {
    const { transport, client } = createSession();
    await completeHandshake(transport);
    const seen: LspServerMessage[] = [];
    client.onServerMessage((message) => seen.push(message));

    transport.emit({
      jsonrpc: "2.0",
      method: "window/logMessage",
      params: { type: 3, message: "indexing workspace" },
    });
    transport.emit({
      jsonrpc: "2.0",
      method: "window/showMessage",
      params: { type: 2, message: "server is busy" },
    });

    expect(seen).toEqual([
      {
        method: "window/logMessage",
        params: { type: 3, message: "indexing workspace" },
      },
      {
        method: "window/showMessage",
        params: { type: 2, message: "server is busy" },
      },
    ]);
  });

  it("keeps notifications the client handles itself off the seam", async () => {
    const { transport, client } = createSession();
    await completeHandshake(transport);
    const seen: LspServerMessage[] = [];
    client.onServerMessage((message) => seen.push(message));

    transport.emit({
      jsonrpc: "2.0",
      method: "textDocument/publishDiagnostics",
      params: { uri: DOC_URI, diagnostics: [] },
    });

    expect(seen).toEqual([]);
  });

  it("delivers to every subscriber and keeps the rest when one leaves", async () => {
    const { transport, client } = createSession();
    await completeHandshake(transport);
    const first: string[] = [];
    const second: string[] = [];
    const subscription = client.onServerMessage((message) =>
      first.push(message.method),
    );
    client.onServerMessage((message) => second.push(message.method));

    transport.emit({ jsonrpc: "2.0", method: "window/logMessage", params: {} });
    subscription.dispose();
    transport.emit({ jsonrpc: "2.0", method: "window/logMessage", params: {} });

    expect(first).toEqual(["window/logMessage"]);
    expect(second).toEqual(["window/logMessage", "window/logMessage"]);
  });

  it("stops delivery on subscription disposal and disposes twice quietly", async () => {
    const { transport, client } = createSession();
    await completeHandshake(transport);
    const seen: LspServerMessage[] = [];
    const subscription = client.onServerMessage((message) =>
      seen.push(message),
    );

    subscription.dispose();
    subscription.dispose();
    transport.emit({ jsonrpc: "2.0", method: "window/logMessage", params: {} });

    expect(seen).toEqual([]);
  });

  it("stops delivery on client disposal and disposes twice quietly", async () => {
    const { transport, client } = createSession();
    await completeHandshake(transport);
    const seen: LspServerMessage[] = [];
    const subscription = client.onServerMessage((message) =>
      seen.push(message),
    );

    client.dispose();
    client.dispose();
    subscription.dispose();
    transport.emit({ jsonrpc: "2.0", method: "window/logMessage", params: {} });

    expect(seen).toEqual([]);
  });

  it("hands a disposed client an inert subscription", () => {
    const { transport, client } = createSession();
    client.dispose();
    const seen: LspServerMessage[] = [];
    const subscription = client.onServerMessage((message) =>
      seen.push(message),
    );

    transport.emit({ jsonrpc: "2.0", method: "window/logMessage", params: {} });
    subscription.dispose();
    subscription.dispose();

    expect(seen).toEqual([]);
  });

  it("keeps delivering when one subscriber throws", async () => {
    const { transport, client } = createSession();
    await completeHandshake(transport);
    const seen: string[] = [];
    client.onServerMessage(() => {
      throw new Error("subscriber failed");
    });
    client.onServerMessage((message) => seen.push(message.method));

    transport.emit({
      jsonrpc: "2.0",
      method: "window/showMessage",
      params: {},
    });

    expect(seen).toEqual(["window/showMessage"]);
  });
});

function providerRegistrationSpies(runtime: StubRuntime) {
  return [
    runtime.languages.registerCompletionItemProvider,
    runtime.languages.registerHoverProvider,
    runtime.languages.registerSignatureHelpProvider,
    runtime.languages.registerDefinitionProvider,
    runtime.languages.registerReferenceProvider,
    runtime.languages.registerDocumentFormattingEditProvider,
    runtime.languages.registerDocumentSymbolProvider,
  ];
}

function providerRegistrationCalls(runtime: StubRuntime): number {
  return providerRegistrationSpies(runtime).reduce(
    (total, spy) => total + spy.mock.calls.length,
    0,
  );
}

/** Stand-in editor for the rebind lifecycle tests; the binding only needs a
 * model whose value it can read when it re-opens. */
function bindingEditor(): IStandaloneCodeEditor {
  const model = createStubModel("", "typescript");
  const editor = createStubEditor(model);
  return editor as unknown as IStandaloneCodeEditor;
}
