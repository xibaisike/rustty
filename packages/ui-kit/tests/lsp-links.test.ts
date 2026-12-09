// Import-path link source (add-lsp-import-path-links, tasks 1.2/1.3):
// specifier detection forms and false-positive guards, definition-backed
// resolve (no location → no link), model scoping, and unbind disposal.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { LspClient } from "../src/monaco/lsp";
import {
  detectModuleSpecifiers,
  importLinkTarget,
} from "../src/monaco/lsp/links";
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

beforeEach(() => {
  __resetSemanticMuteState();
});

afterEach(() => {
  for (const client of openClients) client.dispose();
  openClients.length = 0;
});

describe("module specifier detection", () => {
  const texts = (source: string) =>
    detectModuleSpecifiers(source).map((specifier) => specifier.text);

  it("covers static import forms", () => {
    expect(
      texts(
        [
          'import def from "./default";',
          "import { a, b as c } from './named';",
          'import * as ns from "./namespace";',
          'import type { T } from "./types";',
          'import def, { a } from "./mixed";',
        ].join("\n"),
      ),
    ).toEqual(["./default", "./named", "./namespace", "./types", "./mixed"]);
  });

  it("covers multiline import clauses", () => {
    expect(texts('import {\n  a,\n  b,\n} from "./multi";\n')).toEqual([
      "./multi",
    ]);
  });

  it("covers side-effect imports and export-from forms", () => {
    expect(
      texts(
        [
          'import "./side-effect";',
          'export * from "./star";',
          'export { a } from "./named-export";',
          'export * as ns from "./ns-export";',
          'export type { T } from "./type-export";',
        ].join("\n"),
      ),
    ).toEqual([
      "./side-effect",
      "./star",
      "./named-export",
      "./ns-export",
      "./type-export",
    ]);
  });

  it("reports offsets spanning the whole quoted string", () => {
    const source = 'import { a } from "./b";';
    const [specifier] = detectModuleSpecifiers(source);
    expect(specifier.text).toBe("./b");
    expect(source.slice(specifier.start, specifier.end)).toBe('"./b"');
  });

  it("ignores specifiers inside comments", () => {
    expect(
      texts(
        [
          '// import { a } from "./commented";',
          '/* import "./block"; */',
          '/*\nimport "./block-multiline";\n*/',
          'import { a } from "./real"; // import "./trailing";',
        ].join("\n"),
      ),
    ).toEqual(["./real"]);
  });

  it("ignores import shapes inside strings and templates", () => {
    expect(
      texts(
        [
          "const s = 'import { a } from \"./string\"';",
          'const t = `import "./template";`;',
          "const u = \"export * from './nested'\";",
        ].join("\n"),
      ),
    ).toEqual([]);
  });

  it("ignores dynamic import, require, and empty specifiers", () => {
    expect(
      texts(
        [
          'const m = import("./dynamic");',
          'const r = require("./require");',
          'import "";',
          'export * from "";',
        ].join("\n"),
      ),
    ).toEqual([]);
  });

  it("dedupes a specifier matched by several statement shapes", () => {
    const source = 'export const x = 1\nimport y from "./shared";';
    expect(texts(source)).toEqual(["./shared"]);
  });
});

interface Connected {
  transport: FakeLspTransport;
  client: LspClient;
  runtime: StubRuntime;
  model: StubModel;
  editor: ReturnType<typeof createStubEditor>;
  binding: ReturnType<LspClient["document"]>;
  provider: monaco.languages.LinkProvider;
}

const token = {
  isCancellationRequested: false,
  onCancellationRequested: () => ({ dispose: () => {} }),
} as unknown as monaco.CancellationToken;

async function connect(text: string): Promise<Connected> {
  const transport = new FakeLspTransport();
  const client = new LspClient(transport, { rootUri: ROOT_URI });
  openClients.push(client);
  const runtime = createStubRuntime();
  const model = createStubModel(text, "typescript");
  const editor = createStubEditor(model);
  const binding = client.document({
    documentUri: DOC_URI,
    languageId: "typescript",
    text,
  });
  binding.bind(
    runtime,
    editor as unknown as IStandaloneCodeEditor,
    model as unknown as ITextModel,
  );
  const initialize = transport.request("initialize");
  if (!initialize) throw new Error("initialize was not sent");
  transport.respond(initialize.id, { capabilities: {} });
  await flushAsync();
  const provider = runtime.languages.registerLinkProvider.mock
    .calls[0][1] as monaco.languages.LinkProvider;
  return { transport, client, runtime, model, editor, binding, provider };
}

function definitionRequests(transport: FakeLspTransport) {
  return transport
    .requests()
    .filter((message) => message.method === "textDocument/definition");
}

/** Responds to every pending definition request by specifier position. */
async function resolveDefinitions(
  transport: FakeLspTransport,
  target: (params: Record<string, unknown>) => unknown,
) {
  await flushAsync();
  for (const request of definitionRequests(transport)) {
    transport.respond(request.id, target(request.params ?? {}));
  }
  await flushAsync();
}

const asModel = (model: StubModel) => model as unknown as ITextModel;

describe("import link provider", () => {
  it("registers for the bound model's language on bind", async () => {
    const { runtime } = await connect('import { a } from "./b";');
    expect(runtime.languages.registerLinkProvider).toHaveBeenCalledTimes(1);
    expect(runtime.languages.registerLinkProvider.mock.calls[0][0]).toBe(
      "typescript",
    );
  });

  it("resolves each specifier through definition and spans the whole string", async () => {
    const text = 'import { a } from "./b";\nimport "./c";';
    const { transport, model, provider } = await connect(text);
    const pending = provider.provideLinks(asModel(model), token);
    await resolveDefinitions(transport, (params) => {
      const position = params.position as { line: number };
      const target = position.line === 0 ? "b" : "c";
      return {
        uri: `file:///work/proj/src/${target}.ts`,
        range: {
          start: { line: 0, character: 0 },
          end: { line: 0, character: 1 },
        },
      };
    });
    const result = await pending;
    expect(result?.links).toHaveLength(2);
    expect(result?.links[0].range).toEqual(
      expect.objectContaining({
        startLineNumber: 1,
        startColumn: 19,
        endLineNumber: 1,
        endColumn: 24,
      }),
    );
    expect(result?.links[0].url).toBe("file:///work/proj/src/b.ts#L1,1");
    expect(result?.links[1].range).toEqual(
      expect.objectContaining({
        startLineNumber: 2,
        startColumn: 8,
        endLineNumber: 2,
        endColumn: 13,
      }),
    );
    // The definition position sits inside the specifier contents.
    const requests = definitionRequests(transport);
    expect(requests[0].params).toMatchObject({
      textDocument: { uri: DOC_URI },
      position: { line: 0, character: 19 },
    });
    expect(requests[1].params).toMatchObject({
      position: { line: 1, character: 8 },
    });
  });

  it("prefers the location link's selection range", async () => {
    const { transport, model, provider } = await connect(
      'import { a } from "./b";',
    );
    const pending = provider.provideLinks(asModel(model), token);
    await resolveDefinitions(transport, () => [
      {
        targetUri: "file:///work/proj/src/b.ts",
        targetRange: {
          start: { line: 0, character: 0 },
          end: { line: 9, character: 0 },
        },
        targetSelectionRange: {
          start: { line: 4, character: 2 },
          end: { line: 4, character: 8 },
        },
      },
    ]);
    const result = await pending;
    expect(result?.links[0].url).toBe("file:///work/proj/src/b.ts#L5,3");
  });

  it("yields no link when the definition resolves to no location", async () => {
    const { transport, model, provider } = await connect(
      'import { a } from "./missing";',
    );
    const pending = provider.provideLinks(asModel(model), token);
    await resolveDefinitions(transport, () => null);
    const result = await pending;
    expect(result?.links).toEqual([]);
    expect(
      importLinkTarget(asModel(model), "file:///work/proj/src/missing.ts"),
    ).toBeNull();
  });

  it("keeps resolved links and drops unresolved ones in the same document", async () => {
    const text = 'import { a } from "./b";\nimport "./missing";';
    const { transport, model, provider } = await connect(text);
    const pending = provider.provideLinks(asModel(model), token);
    await resolveDefinitions(transport, (params) => {
      const position = params.position as { line: number };
      if (position.line === 1) return null;
      return {
        uri: "file:///work/proj/src/b.ts",
        range: {
          start: { line: 2, character: 4 },
          end: { line: 2, character: 9 },
        },
      };
    });
    const result = await pending;
    expect(result?.links).toHaveLength(1);
    expect(result?.links[0].url).toBe("file:///work/proj/src/b.ts#L3,5");
  });

  it("registers the resolved target for the model's link opener", async () => {
    const { transport, model, provider } = await connect(
      'import { a } from "./b";',
    );
    const pending = provider.provideLinks(asModel(model), token);
    await resolveDefinitions(transport, () => ({
      uri: "file:///work/proj/src/b.ts",
      range: {
        start: { line: 1, character: 3 },
        end: { line: 1, character: 8 },
      },
    }));
    await pending;
    expect(
      importLinkTarget(asModel(model), "file:///work/proj/src/b.ts#L2,4"),
    ).toEqual({
      uri: "file:///work/proj/src/b.ts",
      selection: { lineNumber: 2, column: 4 },
    });
  });

  it("answers only for its own model", async () => {
    const { transport, model, provider } = await connect(
      'import { a } from "./b";',
    );
    const stranger = createStubModel('import "./x";', "typescript");
    const before = transport.requests().length;
    await expect(
      provider.provideLinks(asModel(stranger), token),
    ).resolves.toBeNull();
    expect(transport.requests()).toHaveLength(before);
    expect(model).not.toBe(stranger);
  });

  it("unbind disposes the registration and clears the link targets", async () => {
    const { runtime, transport, model, binding, provider } = await connect(
      'import { a } from "./b";',
    );
    const pending = provider.provideLinks(asModel(model), token);
    await resolveDefinitions(transport, () => ({
      uri: "file:///work/proj/src/b.ts",
      range: {
        start: { line: 0, character: 0 },
        end: { line: 0, character: 1 },
      },
    }));
    await pending;
    const url = "file:///work/proj/src/b.ts#L1,1";
    expect(importLinkTarget(asModel(model), url)).not.toBeNull();

    binding.unbind();
    const registration =
      runtime.languages.registerLinkProvider.mock.results[0].value;
    expect(registration.dispose).toHaveBeenCalledTimes(1);
    expect(importLinkTarget(asModel(model), url)).toBeNull();
    const before = transport.requests().length;
    await expect(
      provider.provideLinks(asModel(model), token),
    ).resolves.toBeNull();
    expect(transport.requests()).toHaveLength(before);
  });
});
