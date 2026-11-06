// CodeEditor's LSP seam (task 4.4): the optional `lsp` prop attaches the
// caller's binding to the mounted editor and model, releases it when the prop
// is removed/replaced, and releases it on unmount. The component never
// disposes the binding — the caller owns it.
import { cleanup, render } from "@testing-library/react";
import { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CodeEditor } from "../src/monaco/code-editor";
import type { LspDocumentBinding } from "../src/monaco/lsp";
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

function createMockBinding(log: string[] = [], name = "binding"): MockBinding {
  const bind = vi.fn(() => log.push(`${name}:bind`));
  const unbind = vi.fn(() => log.push(`${name}:unbind`));
  const dispose = vi.fn(() => log.push(`${name}:dispose`));
  const binding = {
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
