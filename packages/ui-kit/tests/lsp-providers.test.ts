// Monaco provider bridge scenarios for task 4.2: every provider round-trips
// one request against the scripted server, converts payloads into monaco
// shapes, answers only for the bound model, and unbind disposes everything.
import { afterEach, beforeEach, describe, expect, it, type vi } from "vitest";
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
const TEXT = "const value = 1;";

type Mock = ReturnType<typeof vi.fn>;

const openClients: LspClient[] = [];

interface Connected {
  transport: FakeLspTransport;
  client: LspClient;
  runtime: StubRuntime;
  model: StubModel;
  editor: ReturnType<typeof createStubEditor>;
  binding: ReturnType<LspClient["document"]>;
}

async function connect(
  options: { language?: string; text?: string } = {},
): Promise<Connected> {
  const transport = new FakeLspTransport();
  const client = new LspClient(transport, { rootUri: ROOT_URI });
  openClients.push(client);
  const runtime = createStubRuntime();
  const model = createStubModel(
    options.text ?? TEXT,
    options.language ?? "typescript",
  );
  const editor = createStubEditor(model);
  const binding = client.document({
    documentUri: DOC_URI,
    languageId: "typescript",
    text: options.text ?? TEXT,
  });
  binding.bind(
    runtime,
    editor as unknown as IStandaloneCodeEditor,
    model as unknown as ITextModel,
  );
  const initialize = transport.request("initialize");
  if (!initialize) throw new Error("initialize was not sent");
  transport.respond(initialize.id, { capabilities: {} });
  // Let the handshake resolve and didOpen (plus the symbol prefetch) go out.
  await flushAsync();
  return { transport, client, runtime, model, editor, binding };
}

function captured<T>(spy: Mock): T {
  expect(spy.mock.calls.length).toBeGreaterThan(0);
  return spy.mock.calls[0][1] as T;
}

function position(runtime: StubRuntime, line: number, column: number) {
  return new runtime.Position(line, column);
}

const token = {
  isCancellationRequested: false,
  onCancellationRequested: () => ({ dispose: () => {} }),
} as unknown as monaco.CancellationToken;

/** Definition results are a single Location or an array of them/location
 * links; tests only need the normalized list. */
function locationsFrom(result: unknown): {
  uri: { toString(): string };
  range: Record<string, unknown>;
}[] {
  if (!result) return [];
  return (Array.isArray(result) ? result : [result]) as {
    uri: { toString(): string };
    range: Record<string, unknown>;
  }[];
}

async function requestOf(transport: FakeLspTransport, method: string) {
  await flushAsync();
  const message = transport.lastRequest(method);
  if (!message) throw new Error(`${method} was not sent`);
  return message;
}

beforeEach(() => {
  __resetSemanticMuteState();
});

afterEach(() => {
  for (const client of openClients) client.dispose();
  openClients.length = 0;
});

describe("LSP provider registration", () => {
  it("registers every provider for the bound model's language", async () => {
    const { runtime } = await connect();
    const expectedSpies: [Mock, string][] = [
      [runtime.languages.registerCompletionItemProvider, "completion"],
      [runtime.languages.registerHoverProvider, "hover"],
      [runtime.languages.registerSignatureHelpProvider, "signatureHelp"],
      [runtime.languages.registerDefinitionProvider, "definition"],
      [runtime.languages.registerReferenceProvider, "references"],
      [runtime.languages.registerDocumentFormattingEditProvider, "formatting"],
      [runtime.languages.registerDocumentSymbolProvider, "documentSymbol"],
    ];
    for (const [spy, label] of expectedSpies) {
      expect(spy, label).toHaveBeenCalledTimes(1);
      expect(spy.mock.calls[0][0], label).toBe("typescript");
    }
  });

  it("answers only for its own model", async () => {
    const { runtime, transport, model } = await connect();
    const hover = captured<monaco.languages.HoverProvider>(
      runtime.languages.registerHoverProvider,
    );
    const stranger = createStubModel("other", "typescript");
    const requestsBefore = transport.requests().length;

    await expect(
      hover.provideHover(
        stranger as unknown as ITextModel,
        position(runtime, 1, 1),
        token,
      ),
    ).resolves.toBeNull();
    expect(transport.requests()).toHaveLength(requestsBefore);
    expect(model).not.toBe(stranger);
  });
});

describe("completion provider", () => {
  it("round-trips completion and converts the items", async () => {
    const { runtime, transport, model } = await connect();
    const completion = captured<monaco.languages.CompletionItemProvider>(
      runtime.languages.registerCompletionItemProvider,
    );
    const pending = completion.provideCompletionItems!(
      model as unknown as ITextModel,
      position(runtime, 1, 10),
      { triggerKind: 0 },
      token,
    );
    const request = await requestOf(transport, "textDocument/completion");
    expect(request.params).toMatchObject({
      textDocument: { uri: DOC_URI },
      position: { line: 0, character: 9 },
      context: { triggerKind: 1 },
    });
    transport.respond(request.id, {
      isIncomplete: false,
      items: [
        {
          label: "value",
          kind: 6,
          detail: "const value: number",
          documentation: { kind: "markdown", value: "**doc**" },
          insertText: "value",
          sortText: "1",
        },
        {
          label: "snippet",
          kind: 15,
          insertTextFormat: 2,
          insertText: "fn($1)",
          textEdit: {
            range: {
              start: { line: 0, character: 4 },
              end: { line: 0, character: 9 },
            },
            newText: "fn()",
          },
        },
        { label: "untyped" },
      ],
    });
    const result = await pending;
    const suggestions = result?.suggestions ?? [];
    expect(suggestions).toHaveLength(3);
    expect(suggestions[0]).toMatchObject({
      label: "value",
      kind: 4,
      detail: "const value: number",
      insertText: "value",
      sortText: "1",
    });
    expect(suggestions[0].documentation).toEqual({ value: "**doc**" });
    expect(suggestions[0].range).toEqual(
      expect.objectContaining({
        startLineNumber: 1,
        startColumn: 7,
        endLineNumber: 1,
        endColumn: 10,
      }),
    );
    expect(suggestions[1]).toMatchObject({
      label: "snippet",
      insertText: "fn()",
      insertTextRules: 4,
    });
    expect(suggestions[1].range).toEqual(
      expect.objectContaining({
        startLineNumber: 1,
        startColumn: 5,
        endLineNumber: 1,
        endColumn: 10,
      }),
    );
    expect(suggestions[2].kind).toBe(18); // LSP default kind → Text
  });

  it("resolves completion items through completionItem/resolve", async () => {
    const { runtime, transport, model } = await connect();
    const completion = captured<monaco.languages.CompletionItemProvider>(
      runtime.languages.registerCompletionItemProvider,
    );
    const pending = completion.provideCompletionItems!(
      model as unknown as ITextModel,
      position(runtime, 1, 10),
      { triggerKind: 0 },
      token,
    );
    const request = await requestOf(transport, "textDocument/completion");
    const raw = {
      label: "value",
      kind: 6,
      data: { entry: 1 },
      documentation: "initial docs",
    };
    transport.respond(request.id, { items: [raw] });
    const list = await pending;
    const item = list!.suggestions[0];

    const resolved = completion.resolveCompletionItem!(item, token);
    const resolveRequest = await requestOf(transport, "completionItem/resolve");
    expect(resolveRequest.params).toEqual(raw);
    transport.respond(resolveRequest.id, {
      ...raw,
      detail: "resolved detail",
      documentation: { kind: "markdown", value: "resolved docs" },
      additionalTextEdits: [
        {
          range: {
            start: { line: 0, character: 0 },
            end: { line: 0, character: 0 },
          },
          newText: "import { x } from './x';\n",
        },
      ],
    });
    const resolvedItem = await resolved;
    expect(resolvedItem).toMatchObject({
      label: "value",
      detail: "resolved detail",
      documentation: { value: "resolved docs" },
    });
    expect(resolvedItem?.additionalTextEdits).toEqual([
      {
        range: expect.objectContaining({
          startLineNumber: 1,
          startColumn: 1,
          endLineNumber: 1,
          endColumn: 1,
        }),
        text: "import { x } from './x';\n",
      },
    ]);
  });
});

describe("hover provider", () => {
  it("round-trips hover markdown and its range", async () => {
    const { runtime, transport, model } = await connect();
    const hover = captured<monaco.languages.HoverProvider>(
      runtime.languages.registerHoverProvider,
    );
    const pending = hover.provideHover(
      model as unknown as ITextModel,
      position(runtime, 1, 10),
      token,
    );
    const request = await requestOf(transport, "textDocument/hover");
    expect(request.params).toMatchObject({
      textDocument: { uri: DOC_URI },
      position: { line: 0, character: 9 },
    });
    transport.respond(request.id, {
      contents: [
        { kind: "markdown", value: "**value**: number" },
        "plain text",
      ],
      range: {
        start: { line: 0, character: 6 },
        end: { line: 0, character: 11 },
      },
    });
    const result = await pending;
    expect(result?.contents).toEqual([
      { value: "**value**: number" },
      { value: "plain text" },
    ]);
    expect(result?.range).toEqual(
      expect.objectContaining({
        startLineNumber: 1,
        startColumn: 7,
        endLineNumber: 1,
        endColumn: 12,
      }),
    );
  });
});

describe("signature help provider", () => {
  it("round-trips signature help", async () => {
    const { runtime, transport, model } = await connect();
    const help = captured<monaco.languages.SignatureHelpProvider>(
      runtime.languages.registerSignatureHelpProvider,
    );
    const pending = help.provideSignatureHelp(
      model as unknown as ITextModel,
      position(runtime, 1, 10),
      token,
      { triggerKind: 1, isRetrigger: false },
    );
    const request = await requestOf(transport, "textDocument/signatureHelp");
    expect(request.params).toMatchObject({
      textDocument: { uri: DOC_URI },
      position: { line: 0, character: 9 },
      context: { triggerKind: 1, isRetrigger: false },
    });
    transport.respond(request.id, {
      signatures: [
        {
          label: "fn(a: number)",
          documentation: { kind: "markdown", value: "doc" },
          parameters: [{ label: [3, 12] }, { label: "b" }],
        },
      ],
      activeSignature: 0,
      activeParameter: 1,
    });
    const result = await pending;
    expect(result?.value).toMatchObject({
      activeSignature: 0,
      activeParameter: 1,
    });
    expect(result?.value.signatures[0]).toMatchObject({
      label: "fn(a: number)",
      documentation: { value: "doc" },
      parameters: [{ label: [3, 12] }, { label: "b" }],
    });
  });
});

describe("definition and references providers", () => {
  it("converts locations and location links", async () => {
    const { runtime, transport, model } = await connect();
    const definition = captured<monaco.languages.DefinitionProvider>(
      runtime.languages.registerDefinitionProvider,
    );
    const pending = definition.provideDefinition(
      model as unknown as ITextModel,
      position(runtime, 1, 10),
      token,
    );
    const request = await requestOf(transport, "textDocument/definition");
    transport.respond(request.id, {
      uri: "file:///work/proj/src/b.ts",
      range: {
        start: { line: 2, character: 0 },
        end: { line: 2, character: 5 },
      },
    });
    const single = locationsFrom(await pending);
    expect(single).toHaveLength(1);
    expect(String(single[0].uri)).toBe("file:///work/proj/src/b.ts");
    expect(single[0].range).toEqual(
      expect.objectContaining({ startLineNumber: 3, startColumn: 1 }),
    );

    const links = definition.provideDefinition(
      model as unknown as ITextModel,
      position(runtime, 1, 10),
      token,
    );
    const linkRequest = await requestOf(transport, "textDocument/definition");
    transport.respond(linkRequest.id, [
      {
        targetUri: "file:///work/proj/src/c.ts",
        targetRange: {
          start: { line: 0, character: 0 },
          end: { line: 9, character: 1 },
        },
        targetSelectionRange: {
          start: { line: 4, character: 2 },
          end: { line: 4, character: 8 },
        },
      },
    ]);
    const linked = locationsFrom(await links);
    expect(String(linked[0].uri)).toBe("file:///work/proj/src/c.ts");
    expect(linked[0].range).toEqual(
      expect.objectContaining({ startLineNumber: 5, startColumn: 3 }),
    );
  });

  it("forwards includeDeclaration to references", async () => {
    const { runtime, transport, model } = await connect();
    const references = captured<monaco.languages.ReferenceProvider>(
      runtime.languages.registerReferenceProvider,
    );
    const pending = references.provideReferences(
      model as unknown as ITextModel,
      position(runtime, 1, 10),
      { includeDeclaration: true },
      token,
    );
    const request = await requestOf(transport, "textDocument/references");
    expect(request.params).toMatchObject({
      context: { includeDeclaration: true },
    });
    transport.respond(request.id, [
      {
        uri: "file:///work/proj/src/a.ts",
        range: {
          start: { line: 0, character: 6 },
          end: { line: 0, character: 11 },
        },
      },
    ]);
    const result = await pending;
    expect(result).toHaveLength(1);
  });
});

describe("formatting provider", () => {
  it("round-trips document formatting edits", async () => {
    const { runtime, transport, model } = await connect();
    const formatting =
      captured<monaco.languages.DocumentFormattingEditProvider>(
        runtime.languages.registerDocumentFormattingEditProvider,
      );
    const pending = formatting.provideDocumentFormattingEdits(
      model as unknown as ITextModel,
      { tabSize: 2, insertSpaces: true },
      token,
    );
    const request = await requestOf(transport, "textDocument/formatting");
    expect(request.params).toMatchObject({
      options: { tabSize: 2, insertSpaces: true },
    });
    transport.respond(request.id, [
      {
        range: {
          start: { line: 0, character: 0 },
          end: { line: 0, character: 1 },
        },
        newText: "formatted",
      },
    ]);
    await expect(pending).resolves.toEqual([
      {
        range: expect.objectContaining({
          startLineNumber: 1,
          startColumn: 1,
          endLineNumber: 1,
          endColumn: 2,
        }),
        text: "formatted",
      },
    ]);
  });
});

describe("document symbol provider", () => {
  it("converts hierarchical symbols for monaco's outline", async () => {
    const { runtime, transport, model } = await connect();
    const symbols = captured<monaco.languages.DocumentSymbolProvider>(
      runtime.languages.registerDocumentSymbolProvider,
    );
    const pending = symbols.provideDocumentSymbols(
      model as unknown as ITextModel,
      token,
    );
    const request = await requestOf(transport, "textDocument/documentSymbol");
    transport.respond(request.id, [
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
    ]);
    const result = await pending;
    expect(result).toHaveLength(1);
    expect(result![0]).toMatchObject({
      name: "Widget",
      detail: "class",
      kind: 4,
      tags: [],
    });
    expect(result![0].children).toHaveLength(1);
    expect(result![0].children![0]).toMatchObject({ name: "build", kind: 5 });
  });
});

describe("unbind cleanup", () => {
  it("disposes every registration, clears markers, and stops answering", async () => {
    const { runtime, transport, model, binding } = await connect();
    const hover = captured<monaco.languages.HoverProvider>(
      runtime.languages.registerHoverProvider,
    );
    binding.unbind();

    for (const spy of [
      runtime.languages.registerCompletionItemProvider,
      runtime.languages.registerHoverProvider,
      runtime.languages.registerSignatureHelpProvider,
      runtime.languages.registerDefinitionProvider,
      runtime.languages.registerReferenceProvider,
      runtime.languages.registerDocumentFormattingEditProvider,
      runtime.languages.registerDocumentSymbolProvider,
    ]) {
      expect(spy.mock.results[0].value.dispose).toHaveBeenCalledTimes(1);
    }
    expect(runtime.editor.setModelMarkers).toHaveBeenLastCalledWith(
      model,
      "lsp",
      [],
    );
    const requests = transport.requests().length;
    await expect(
      hover.provideHover(
        model as unknown as ITextModel,
        position(runtime, 1, 1),
        token,
      ),
    ).resolves.toBeNull();
    expect(transport.requests()).toHaveLength(requests);
    expect(transport.notificationsNamed("textDocument/didClose")).toHaveLength(
      1,
    );
  });
});
