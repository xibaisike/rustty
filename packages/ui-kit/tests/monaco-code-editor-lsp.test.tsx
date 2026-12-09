// CodeEditor's LSP seam (task 4.4): the optional `lsp` prop attaches the
// caller's binding to the mounted editor and model, releases it when the prop
// is removed/replaced, and releases it on unmount. The component never
// disposes the binding — the caller owns it.
import { cleanup, render } from "@testing-library/react";
import { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CodeEditor } from "../src/monaco/code-editor";
import { LspClient, type LspDocumentBinding } from "../src/monaco/lsp";
import type { ITextModel } from "../src/monaco/monaco-runtime";
import { FakeLspTransport, flushAsync } from "./lsp-fake-transport";
import { createStubRuntime } from "./monaco-stub";

afterEach(cleanup);

function flushMicrotasks() {
  return act(async () => {
    await Promise.resolve();
  });
}

type Mock = ReturnType<typeof vi.fn>;

interface MockBinding {
  binding: LspDocumentBinding;
  bind: Mock;
  unbind: Mock;
  dispose: Mock;
}

function createMockBinding(
  log: string[] = [],
  name = "binding",
  documentUri = "file:///stub/doc.ts",
): MockBinding {
  const bind = vi.fn(() => log.push(`${name}:bind`));
  const unbind = vi.fn(() => log.push(`${name}:unbind`));
  const dispose = vi.fn(() => log.push(`${name}:dispose`));
  const binding = {
    documentUri,
    bind,
    unbind,
    dispose,
    get bound() {
      return false;
    },
    notifySaved: vi.fn(),
    documentSymbols: vi.fn(async () => []),
    onCursorSymbolChange: vi.fn(() => ({ dispose: vi.fn() })),
    revealSymbol: vi.fn(),
  } satisfies LspDocumentBinding;
  return { binding, bind, unbind, dispose };
}

describe("CodeEditor lsp prop", () => {
  it("attaches the binding to the mounted editor and model", async () => {
    const runtime = createStubRuntime();
    const { binding, bind } = createMockBinding();
    render(
      <CodeEditor
        value="const a = 1;"
        language="typescript"
        loader={() => Promise.resolve(runtime)}
        lsp={binding}
      />,
    );
    await flushMicrotasks();

    const editor = runtime.editor.create.mock.results[0].value as {
      getModel: () => unknown;
    };
    const model = runtime.editor.createModel.mock.results[0].value;
    expect(bind).toHaveBeenCalledTimes(1);
    expect(bind).toHaveBeenCalledWith(runtime, editor, model);
    expect(editor.getModel()).toBe(model);
  });

  it("releases the binding on unmount without disposing it", async () => {
    const runtime = createStubRuntime();
    const { binding, unbind, dispose } = createMockBinding();
    const { unmount } = render(
      <CodeEditor
        value=""
        loader={() => Promise.resolve(runtime)}
        lsp={binding}
      />,
    );
    await flushMicrotasks();
    const editor = runtime.editor.create.mock.results[0].value as {
      dispose: Mock;
    };
    unmount();

    expect(unbind).toHaveBeenCalledTimes(1);
    expect(dispose).not.toHaveBeenCalled();
    // The binding is released while the editor still exists.
    expect(unbind.mock.invocationCallOrder[0]).toBeLessThan(
      editor.dispose.mock.invocationCallOrder[0],
    );
  });

  it("unbinds the previous binding before binding a replacement", async () => {
    const runtime = createStubRuntime();
    const log: string[] = [];
    const first = createMockBinding(log, "first");
    const second = createMockBinding(log, "second");
    const { rerender } = render(
      <CodeEditor
        value=""
        loader={() => Promise.resolve(runtime)}
        lsp={first.binding}
      />,
    );
    await flushMicrotasks();

    rerender(
      <CodeEditor
        value=""
        loader={() => Promise.resolve(runtime)}
        lsp={second.binding}
      />,
    );
    await flushMicrotasks();

    expect(log).toEqual(["first:bind", "first:unbind", "second:bind"]);
    expect(first.dispose).not.toHaveBeenCalled();
    expect(second.dispose).not.toHaveBeenCalled();
  });

  it("unbinds when the prop is removed", async () => {
    const runtime = createStubRuntime();
    const { binding, unbind } = createMockBinding();
    const { rerender } = render(
      <CodeEditor
        value=""
        loader={() => Promise.resolve(runtime)}
        lsp={binding}
      />,
    );
    await flushMicrotasks();

    rerender(
      <CodeEditor
        value=""
        loader={() => Promise.resolve(runtime)}
        lsp={null}
      />,
    );
    await flushMicrotasks();
    expect(unbind).toHaveBeenCalledTimes(1);
  });

  it("does not touch the seam without a binding", async () => {
    const runtime = createStubRuntime();
    const { binding } = createMockBinding();
    render(<CodeEditor value="" loader={() => Promise.resolve(runtime)} />);
    await flushMicrotasks();
    expect(binding.bind).not.toHaveBeenCalled();
    expect(binding.unbind).not.toHaveBeenCalled();
    expect(runtime.editor.create).toHaveBeenCalledTimes(1);
  });

  it("never binds when the runtime fails to load", async () => {
    const { binding, bind } = createMockBinding();
    render(
      <CodeEditor
        value=""
        loader={() => Promise.reject(new Error("boom"))}
        lsp={binding}
      />,
    );
    await flushMicrotasks();
    expect(bind).not.toHaveBeenCalled();
  });
});

// LSP location navigation (fix-lsp-definition-navigation, ui-kit delta):
// same-document locations reveal in place, foreign resources delegate to the
// caller's onOpenResource, and the registration lives and dies with the bind.
describe("CodeEditor LSP navigation", () => {
  const DOC_URI = "file:///stub/doc.ts";
  const OTHER_URI = "file:///stub/other.ts";
  const RANGE = {
    startLineNumber: 3,
    startColumn: 2,
    endLineNumber: 3,
    endColumn: 6,
  };

  interface StubOpener {
    openCodeEditor(
      source: unknown,
      resource: { toString(): string },
      selectionOrPosition?: unknown,
    ): Promise<boolean>;
  }

  async function mountWithBinding(
    props: {
      onOpenResource?: (
        uri: string,
        selection: { line: number; column: number } | null,
      ) => boolean | Promise<boolean>;
    } = {},
  ) {
    const runtime = createStubRuntime();
    const { binding } = createMockBinding([], "binding", DOC_URI);
    const view = render(
      <CodeEditor
        value="const a = 1;"
        language="typescript"
        loader={() => Promise.resolve(runtime)}
        lsp={binding}
        {...props}
      />,
    );
    await flushMicrotasks();
    const editor = runtime.editor.create.mock.results[0].value as {
      setSelection: Mock;
      revealRangeInCenter: Mock;
      setPosition: Mock;
      revealPositionInCenter: Mock;
      focus: Mock;
      dispose: Mock;
    };
    const opener = runtime.editor.registerEditorOpener.mock
      .calls[0][0] as StubOpener;
    const disposable = runtime.editor.registerEditorOpener.mock.results[0]
      .value as { dispose: Mock };
    return { runtime, editor, opener, disposable, view };
  }

  it("reveals a same-file range in place", async () => {
    const { runtime, editor, opener } = await mountWithBinding();
    const handled = await opener.openCodeEditor(
      editor,
      runtime.Uri.parse(DOC_URI),
      RANGE,
    );
    expect(handled).toBe(true);
    expect(editor.setSelection).toHaveBeenCalledWith(RANGE);
    expect(editor.revealRangeInCenter).toHaveBeenCalledWith(RANGE);
    expect(editor.focus).toHaveBeenCalled();
  });

  it("places the cursor for a same-file position", async () => {
    const { runtime, editor, opener } = await mountWithBinding();
    const position = { lineNumber: 5, column: 4 };
    const handled = await opener.openCodeEditor(
      editor,
      runtime.Uri.parse(DOC_URI),
      position,
    );
    expect(handled).toBe(true);
    expect(editor.setPosition).toHaveBeenCalledWith(position);
    expect(editor.revealPositionInCenter).toHaveBeenCalledWith(position);
  });

  it("delegates a foreign resource with the 1-based range start", async () => {
    const onOpenResource = vi.fn(async () => true);
    const { runtime, editor, opener } = await mountWithBinding({
      onOpenResource,
    });
    const handled = await opener.openCodeEditor(
      editor,
      runtime.Uri.parse(OTHER_URI),
      RANGE,
    );
    expect(handled).toBe(true);
    expect(onOpenResource).toHaveBeenCalledWith(OTHER_URI, {
      line: 3,
      column: 2,
    });
    expect(editor.setSelection).not.toHaveBeenCalled();
  });

  it("delegates a foreign position and a null selection", async () => {
    const onOpenResource = vi.fn(() => true);
    const { runtime, editor, opener } = await mountWithBinding({
      onOpenResource,
    });
    await opener.openCodeEditor(editor, runtime.Uri.parse(OTHER_URI), {
      lineNumber: 7,
      column: 1,
    });
    expect(onOpenResource).toHaveBeenLastCalledWith(OTHER_URI, {
      line: 7,
      column: 1,
    });
    await opener.openCodeEditor(editor, runtime.Uri.parse(OTHER_URI));
    expect(onOpenResource).toHaveBeenLastCalledWith(OTHER_URI, null);
  });

  it("declines foreign resources without a callback", async () => {
    const { runtime, editor, opener } = await mountWithBinding();
    const handled = await opener.openCodeEditor(
      editor,
      runtime.Uri.parse(OTHER_URI),
      RANGE,
    );
    expect(handled).toBe(false);
    expect(editor.setSelection).not.toHaveBeenCalled();
    expect(editor.focus).not.toHaveBeenCalled();
  });

  it("honors a declining callback", async () => {
    const onOpenResource = vi.fn(async () => false);
    const { runtime, editor, opener } = await mountWithBinding({
      onOpenResource,
    });
    const handled = await opener.openCodeEditor(
      editor,
      runtime.Uri.parse(OTHER_URI),
      RANGE,
    );
    expect(handled).toBe(false);
  });

  it("declines requests from other editors", async () => {
    const onOpenResource = vi.fn(() => true);
    const { runtime, editor, opener } = await mountWithBinding({
      onOpenResource,
    });
    const handled = await opener.openCodeEditor(
      {},
      runtime.Uri.parse(DOC_URI),
      RANGE,
    );
    expect(handled).toBe(false);
    expect(editor.setSelection).not.toHaveBeenCalled();
    expect(onOpenResource).not.toHaveBeenCalled();
  });

  it("registers no opener without a binding", async () => {
    const runtime = createStubRuntime();
    render(<CodeEditor value="" loader={() => Promise.resolve(runtime)} />);
    await flushMicrotasks();
    expect(runtime.editor.registerEditorOpener).not.toHaveBeenCalled();
  });

  it("disposes the opener on unmount before the editor disposes", async () => {
    const { editor, disposable, view } = await mountWithBinding();
    view.unmount();
    expect(disposable.dispose).toHaveBeenCalledTimes(1);
    expect(disposable.dispose.mock.invocationCallOrder[0]).toBeLessThan(
      editor.dispose.mock.invocationCallOrder[0],
    );
  });

  it("disposes the opener when the binding prop is removed", async () => {
    const { runtime, disposable, view } = await mountWithBinding();
    view.rerender(
      <CodeEditor
        value=""
        loader={() => Promise.resolve(runtime)}
        lsp={null}
      />,
    );
    await flushMicrotasks();
    expect(disposable.dispose).toHaveBeenCalledTimes(1);
  });
});

// Import-path link clicks (add-lsp-import-path-links, ui-kit delta): a real
// binding resolves a specifier through definition, and the registered link
// opener routes the click through the same same-file/onOpenResource seam.
// The hover underline itself is monaco's links contribution rendering these
// links — asserted in the app e2e spec.
describe("CodeEditor import-link routing", () => {
  const DOC_URI = "file:///stub/doc.ts";
  const OTHER_URI = "file:///stub/other.ts";
  const IMPORT_TEXT = 'import { a } from "./other";';

  const token = {
    isCancellationRequested: false,
    onCancellationRequested: () => ({ dispose: () => {} }),
  } as unknown as monaco.CancellationToken;

  interface StubLinkOpener {
    open(resource: { toString(): string }): Promise<boolean>;
  }

  async function mountWithClient(
    props: {
      onOpenResource?: (
        uri: string,
        selection: { line: number; column: number } | null,
      ) => boolean | Promise<boolean>;
    } = {},
  ) {
    const runtime = createStubRuntime();
    const transport = new FakeLspTransport();
    const client = new LspClient(transport, { rootUri: "file:///stub" });
    const binding = client.document({
      documentUri: DOC_URI,
      languageId: "typescript",
      text: IMPORT_TEXT,
    });
    const view = render(
      <CodeEditor
        value={IMPORT_TEXT}
        language="typescript"
        loader={() => Promise.resolve(runtime)}
        lsp={binding}
        {...props}
      />,
    );
    await flushMicrotasks();
    const initialize = transport.request("initialize");
    if (!initialize) throw new Error("initialize was not sent");
    transport.respond(initialize.id, { capabilities: {} });
    await flushAsync();
    const editor = runtime.editor.create.mock.results[0].value as {
      setPosition: Mock;
      revealPositionInCenter: Mock;
      focus: Mock;
      dispose: Mock;
    };
    const model = runtime.editor.createModel.mock.results[0].value;
    const linkOpener = runtime.editor.registerLinkOpener.mock
      .calls[0][0] as StubLinkOpener;
    const linkDisposable = runtime.editor.registerLinkOpener.mock.results[0]
      .value as { dispose: Mock };
    return {
      runtime,
      transport,
      client,
      editor,
      model,
      linkOpener,
      linkDisposable,
      view,
    };
  }

  /** Drives provideLinks and answers the definition request at the specifier. */
  async function resolveLink(
    ctx: Awaited<ReturnType<typeof mountWithClient>>,
    targetUri: string,
  ): Promise<string> {
    const provider = ctx.runtime.languages.registerLinkProvider.mock
      .calls[0][1] as monaco.languages.LinkProvider;
    const pending = provider.provideLinks(
      ctx.model as unknown as ITextModel,
      token,
    );
    await flushAsync();
    const request = ctx.transport.lastRequest("textDocument/definition");
    if (!request) throw new Error("definition was not sent");
    ctx.transport.respond(request.id, {
      uri: targetUri,
      range: {
        start: { line: 2, character: 3 },
        end: { line: 2, character: 8 },
      },
    });
    const result = await pending;
    const url = result?.links[0]?.url;
    if (typeof url !== "string") throw new Error("no link resolved");
    return url;
  }

  it("delegates a cross-file link click to onOpenResource at the location", async () => {
    const onOpenResource = vi.fn(async () => true);
    const ctx = await mountWithClient({ onOpenResource });
    const url = await resolveLink(ctx, OTHER_URI);
    const handled = await ctx.linkOpener.open(ctx.runtime.Uri.parse(url));
    expect(handled).toBe(true);
    expect(onOpenResource).toHaveBeenCalledWith(OTHER_URI, {
      line: 3,
      column: 4,
    });
    expect(ctx.editor.setPosition).not.toHaveBeenCalled();
    ctx.client.dispose();
  });

  it("reveals a same-file link click in place", async () => {
    const ctx = await mountWithClient();
    const url = await resolveLink(ctx, DOC_URI);
    const handled = await ctx.linkOpener.open(ctx.runtime.Uri.parse(url));
    expect(handled).toBe(true);
    expect(ctx.editor.setPosition).toHaveBeenCalledWith({
      lineNumber: 3,
      column: 4,
    });
    expect(ctx.editor.revealPositionInCenter).toHaveBeenCalled();
    expect(ctx.editor.focus).toHaveBeenCalled();
    ctx.client.dispose();
  });

  it("declines URLs its own provider did not register", async () => {
    const onOpenResource = vi.fn(() => true);
    const ctx = await mountWithClient({ onOpenResource });
    await resolveLink(ctx, OTHER_URI);
    const handled = await ctx.linkOpener.open(
      ctx.runtime.Uri.parse("file:///stub/elsewhere.ts#L1,1"),
    );
    expect(handled).toBe(false);
    expect(onOpenResource).not.toHaveBeenCalled();
    ctx.client.dispose();
  });

  it("declines cross-file clicks without a callback", async () => {
    const ctx = await mountWithClient();
    const url = await resolveLink(ctx, OTHER_URI);
    await expect(ctx.linkOpener.open(ctx.runtime.Uri.parse(url))).resolves.toBe(
      false,
    );
    ctx.client.dispose();
  });

  it("registers no link opener without a binding", async () => {
    const runtime = createStubRuntime();
    render(<CodeEditor value="" loader={() => Promise.resolve(runtime)} />);
    await flushMicrotasks();
    expect(runtime.editor.registerLinkOpener).not.toHaveBeenCalled();
    expect(runtime.languages.registerLinkProvider).not.toHaveBeenCalled();
  });

  it("disposes the link opener on unmount before the editor disposes", async () => {
    const ctx = await mountWithClient();
    ctx.view.unmount();
    expect(ctx.linkDisposable.dispose).toHaveBeenCalledTimes(1);
    expect(ctx.linkDisposable.dispose.mock.invocationCallOrder[0]).toBeLessThan(
      ctx.editor.dispose.mock.invocationCallOrder[0],
    );
    ctx.client.dispose();
  });

  it("disposes the link opener when the binding prop is removed", async () => {
    const ctx = await mountWithClient();
    ctx.view.rerender(
      <CodeEditor
        value=""
        loader={() => Promise.resolve(ctx.runtime)}
        lsp={null}
      />,
    );
    await flushMicrotasks();
    expect(ctx.linkDisposable.dispose).toHaveBeenCalledTimes(1);
    ctx.client.dispose();
  });
});
