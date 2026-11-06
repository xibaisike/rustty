// Built-in semantic-service mute flip for task 4.3: the first bind of a smart
// language mutes monaco's own diagnostics for that service, the last unbind
// restores the exact previous configuration, and languages outside the
// TS/JS, JSON, CSS, HTML families are untouched.
import { beforeEach, describe, expect, it } from "vitest";
import { LspClient } from "../src/monaco/lsp";
import {
  __resetSemanticMuteState,
  acquireSemanticMute,
} from "../src/monaco/lsp/mute";
import type {
  IStandaloneCodeEditor,
  ITextModel,
} from "../src/monaco/monaco-runtime";
import { FakeLspTransport } from "./lsp-fake-transport";
import {
  createStubEditor,
  createStubModel,
  createStubRuntime,
} from "./monaco-stub";

beforeEach(() => {
  __resetSemanticMuteState();
});

describe("semantic-service mute flip", () => {
  it("flips on first bind and restores on last unbind, in exact order", () => {
    const runtime = createStubRuntime();
    const tsDefaults = runtime.typescript.typescriptDefaults;
    const jsDefaults = runtime.typescript.javascriptDefaults;
    const jsonDefaults = runtime.json.jsonDefaults;

    const first = acquireSemanticMute(runtime, "typescript");
    expect(tsDefaults.setDiagnosticsOptions.mock.calls).toEqual([
      [{ noSemanticValidation: true }],
    ]);

    // A second bind of the same family does not reconfigure anything.
    const second = acquireSemanticMute(runtime, "typescript");
    expect(tsDefaults.setDiagnosticsOptions).toHaveBeenCalledTimes(1);

    // JSX/TSX aliases share their family's defaults.
    const jsx = acquireSemanticMute(runtime, "jsx");
    expect(jsDefaults.setDiagnosticsOptions.mock.calls).toEqual([
      [{ noSemanticValidation: true }],
    ]);

    // A non-smart language is not touched.
    expect(acquireSemanticMute(runtime, "markdown")).toBeNull();
    expect(acquireSemanticMute(runtime, undefined)).toBeNull();

    first?.dispose();
    expect(tsDefaults.setDiagnosticsOptions).toHaveBeenCalledTimes(1);
    second?.dispose();
    expect(tsDefaults.setDiagnosticsOptions.mock.calls).toEqual([
      [{ noSemanticValidation: true }],
      [{ noSemanticValidation: false }],
    ]);

    // Rebinding mutes it again from the restored state.
    const rebound = acquireSemanticMute(runtime, "tsx");
    expect(tsDefaults.setDiagnosticsOptions.mock.calls).toEqual([
      [{ noSemanticValidation: true }],
      [{ noSemanticValidation: false }],
      [{ noSemanticValidation: true }],
    ]);

    jsx?.dispose();
    expect(jsDefaults.setDiagnosticsOptions.mock.calls).toEqual([
      [{ noSemanticValidation: true }],
      [{ noSemanticValidation: false }],
    ]);

    // JSON flips independently.
    const json = acquireSemanticMute(runtime, "jsonc");
    expect(jsonDefaults.setDiagnosticsOptions.mock.calls).toEqual([
      [{ validate: false }],
    ]);
    json?.dispose();
    expect(jsonDefaults.setDiagnosticsOptions.mock.calls).toEqual([
      [{ validate: false }],
      [{ validate: true }],
    ]);

    rebound?.dispose();
    expect(tsDefaults.setDiagnosticsOptions.mock.calls.at(-1)).toEqual([
      { noSemanticValidation: false },
    ]);
  });

  it("flips CSS and HTML services independently", () => {
    const runtime = createStubRuntime();
    const css = acquireSemanticMute(runtime, "css");
    const html = acquireSemanticMute(runtime, "html");
    expect(runtime.css.cssDefaults.setOptions.mock.calls).toEqual([
      [{ validate: false }],
    ]);
    expect(runtime.html.htmlDefaults.setModeConfiguration.mock.calls).toEqual([
      [{ diagnostics: false }],
    ]);
    css?.dispose();
    html?.dispose();
    expect(runtime.css.cssDefaults.setOptions.mock.calls).toEqual([
      [{ validate: false }],
      [{ validate: true }],
    ]);
    expect(runtime.html.htmlDefaults.setModeConfiguration.mock.calls).toEqual([
      [{ diagnostics: false }],
      [{ diagnostics: true }],
    ]);
  });

  it("restores the exact snapshot, including unrelated options", () => {
    const runtime = createStubRuntime();
    const schemas = [{ uri: "file:///schema.json", fileMatch: ["*.json"] }];
    runtime.json.jsonDefaults.setDiagnosticsOptions({
      validate: true,
      allowComments: true,
      schemas,
    });
    runtime.json.jsonDefaults.setDiagnosticsOptions.mockClear();

    const handle = acquireSemanticMute(runtime, "json");
    expect(
      runtime.json.jsonDefaults.setDiagnosticsOptions,
    ).toHaveBeenLastCalledWith({
      validate: false,
      allowComments: true,
      schemas,
    });
    handle?.dispose();
    expect(
      runtime.json.jsonDefaults.setDiagnosticsOptions,
    ).toHaveBeenLastCalledWith({
      validate: true,
      allowComments: true,
      schemas,
    });

    runtime.html.htmlDefaults.setModeConfiguration({
      diagnostics: true,
      completionItems: false,
      hovers: true,
    });
    runtime.html.htmlDefaults.setModeConfiguration.mockClear();
    const html = acquireSemanticMute(runtime, "html");
    expect(
      runtime.html.htmlDefaults.setModeConfiguration,
    ).toHaveBeenLastCalledWith({
      diagnostics: false,
      completionItems: false,
      hovers: true,
    });
    html?.dispose();
    expect(
      runtime.html.htmlDefaults.setModeConfiguration,
    ).toHaveBeenLastCalledWith({
      diagnostics: true,
      completionItems: false,
      hovers: true,
    });
  });

  it("releases idempotently", () => {
    const runtime = createStubRuntime();
    const handle = acquireSemanticMute(runtime, "typescript");
    handle?.dispose();
    handle?.dispose();
    expect(
      runtime.typescript.typescriptDefaults.setDiagnosticsOptions,
    ).toHaveBeenCalledTimes(2);
    expect(
      runtime.typescript.typescriptDefaults.setDiagnosticsOptions,
    ).toHaveBeenLastCalledWith({ noSemanticValidation: false });
  });

  it("tracks counts through real document bind/unbind", async () => {
    const runtime = createStubRuntime();
    const transport = new FakeLspTransport();
    const client = new LspClient(transport, { rootUri: "file:///work/proj" });
    const bind = (uri: string, languageId: string) => {
      const model = createStubModel("const a = 1;", languageId);
      const editor = createStubEditor(model);
      const binding = client.document({ documentUri: uri, languageId });
      binding.bind(
        runtime,
        editor as unknown as IStandaloneCodeEditor,
        model as unknown as ITextModel,
      );
      return binding;
    };
    const tsDefaults = runtime.typescript.typescriptDefaults;

    const one = bind("file:///work/proj/a.ts", "typescript");
    const two = bind("file:///work/proj/b.ts", "typescript");
    const json = bind("file:///work/proj/c.json", "json");
    expect(tsDefaults.setDiagnosticsOptions).toHaveBeenCalledTimes(1);
    expect(
      runtime.json.jsonDefaults.setDiagnosticsOptions,
    ).toHaveBeenCalledTimes(1);

    one.unbind();
    expect(tsDefaults.setDiagnosticsOptions).toHaveBeenCalledTimes(1);
    two.unbind();
    expect(tsDefaults.setDiagnosticsOptions).toHaveBeenCalledTimes(2);

    json.unbind();
    expect(
      runtime.json.jsonDefaults.setDiagnosticsOptions,
    ).toHaveBeenCalledTimes(2);

    client.dispose();
  });
});
