// Covers the "Code Editor Surface" spec scenarios against the stub runtime:
// content/language arrival, edit reporting, external replacement, read-only,
// save intent, and the loading/error seam states.
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { UiKitProvider } from "../src/i18n";
import type { CodeEditorProps } from "../src/monaco/code-editor";
import { CodeEditor } from "../src/monaco/code-editor";
import { createStubRuntime, type StubRuntime } from "./monaco-stub";

function mountEditor(): StubRuntime {
  return createStubRuntime();
}

afterEach(() => {
  cleanup();
});

function flushMicrotasks() {
  return act(async () => {
    await Promise.resolve();
  });
}

describe("CodeEditor", () => {
  it("mounts the host against the runtime with its props", async () => {
    const runtime = mountEditor();
    const { container } = render(
      <CodeEditor
        value={"const a = 1;"}
        language="typescript"
        loader={() => Promise.resolve(runtime)}
      />,
    );
    await flushMicrotasks();
    expect(runtime.editor.createModel).toHaveBeenCalledWith(
      "const a = 1;",
      "typescript",
    );
    expect(runtime.editor.create).toHaveBeenCalledTimes(1);
    const createOptions = runtime.editor.create.mock.calls[0][1] as {
      readOnly: boolean;
    };
    expect(createOptions.readOnly).toBe(false);
    expect(container.querySelector("[data-stub-editor]")).not.toBeNull();
  });

  it("reports edits with the new full text", async () => {
    const runtime = mountEditor();
    const onChange = vi.fn();
    render(
      <CodeEditor
        value=""
        loader={() => Promise.resolve(runtime)}
        onChange={onChange}
      />,
    );
    await flushMicrotasks();
    const editor = runtime.editor.create.mock.results[0].value as {
      typeText: (s: string) => void;
    };
    editor.typeText("hello");
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith("hello");
  });

  it("replaces the buffer on external value change without echoing onChange", async () => {
    const runtime = mountEditor();
    const onChange = vi.fn();
    const { rerender } = render(
      <CodeEditor
        value="first"
        loader={() => Promise.resolve(runtime)}
        onChange={onChange}
      />,
    );
    await flushMicrotasks();
    rerender(
      <CodeEditor
        value="second"
        loader={() => Promise.resolve(runtime)}
        onChange={onChange}
      />,
    );
    await flushMicrotasks();
    const editor = runtime.editor.create.mock.results[0].value as {
      getValue: () => string;
    };
    expect(editor.getValue()).toBe("second");
    expect(onChange).not.toHaveBeenCalled();
  });

  it("applies readOnly and its toggle through updateOptions", async () => {
    const runtime = mountEditor();
    const { rerender } = render(
      <CodeEditor value="" readOnly loader={() => Promise.resolve(runtime)} />,
    );
    await flushMicrotasks();
    const editor = runtime.editor.create.mock.results[0].value as {
      updateOptions: ReturnType<typeof vi.fn>;
    };
    expect(
      (runtime.editor.create.mock.calls[0][1] as { readOnly: boolean })
        .readOnly,
    ).toBe(true);
    rerender(
      <CodeEditor
        value=""
        readOnly={false}
        loader={() => Promise.resolve(runtime)}
      />,
    );
    await flushMicrotasks();
    expect(editor.updateOptions).toHaveBeenCalledWith({ readOnly: false });
  });

  it("applies the reveal intent and re-applies on a fresh object", async () => {
    const runtime = mountEditor();
    const { rerender } = render(
      <CodeEditor
        value=""
        loader={() => Promise.resolve(runtime)}
        reveal={{ line: 3, column: 8 }}
      />,
    );
    await flushMicrotasks();
    const editor = runtime.editor.create.mock.results[0].value as {
      setPosition: ReturnType<typeof vi.fn>;
      revealPositionInCenter: ReturnType<typeof vi.fn>;
      focus: ReturnType<typeof vi.fn>;
    };
    expect(editor.setPosition).toHaveBeenCalledWith({
      lineNumber: 3,
      column: 8,
    });
    expect(editor.revealPositionInCenter).toHaveBeenCalledWith({
      lineNumber: 3,
      column: 8,
    });
    expect(editor.focus).toHaveBeenCalled();

    rerender(
      <CodeEditor
        value=""
        loader={() => Promise.resolve(runtime)}
        reveal={{ line: 9, column: 1 }}
      />,
    );
    await flushMicrotasks();
    expect(editor.setPosition).toHaveBeenCalledWith({
      lineNumber: 9,
      column: 1,
    });
  });

  it("does not reveal without the intent", async () => {
    const runtime = mountEditor();
    render(<CodeEditor value="" loader={() => Promise.resolve(runtime)} />);
    await flushMicrotasks();
    const editor = runtime.editor.create.mock.results[0].value as {
      setPosition: ReturnType<typeof vi.fn>;
    };
    expect(editor.setPosition).not.toHaveBeenCalled();
  });

  it("routes the save chord to onSave", async () => {
    const runtime = mountEditor();
    const onSave = vi.fn();
    render(
      <CodeEditor
        value=""
        loader={() => Promise.resolve(runtime)}
        onSave={onSave}
      />,
    );
    await flushMicrotasks();
    const editor = runtime.editor.create.mock.results[0].value as {
      pressCommand: (k: number) => void;
    };
    editor.pressCommand(2048 | 49); // CtrlCmd | KeyS in the stub
    expect(onSave).toHaveBeenCalledTimes(1);
  });

  it("re-applies the language when the prop changes", async () => {
    const runtime = mountEditor();
    const { rerender } = render(
      <CodeEditor
        value=""
        language="json"
        loader={() => Promise.resolve(runtime)}
      />,
    );
    await flushMicrotasks();
    rerender(
      <CodeEditor
        value=""
        language="markdown"
        loader={() => Promise.resolve(runtime)}
      />,
    );
    await flushMicrotasks();
    expect(runtime.editor.setModelLanguage).toHaveBeenLastCalledWith(
      expect.anything(),
      "markdown",
    );
  });

  it("renders the kit error chrome when the load seam rejects", async () => {
    render(
      <CodeEditor value="" loader={() => Promise.reject(new Error("boom"))} />,
    );
    await waitFor(() => expect(screen.getByRole("alert")).toBeTruthy());
    expect(screen.getByText("The editor could not be loaded")).toBeTruthy();
  });

  it("honors kit i18n overrides for its chrome", async () => {
    render(
      <UiKitProvider strings={{ editor: { errorTitle: "Keine Laufzeit" } }}>
        <CodeEditor value="" loader={() => Promise.reject(new Error("boom"))} />
      </UiKitProvider>,
    );
    await waitFor(() =>
      expect(screen.getByText("Keine Laufzeit")).toBeTruthy(),
    );
  });

  it("disposes editor and model on unmount", async () => {
    const runtime = mountEditor();
    const { unmount } = render(
      <CodeEditor value="" loader={() => Promise.resolve(runtime)} />,
    );
    await flushMicrotasks();
    unmount();
    const editor = runtime.editor.create.mock.results[0].value as {
      dispose: ReturnType<typeof vi.fn>;
      getModel: () => { dispose: ReturnType<typeof vi.fn> };
    };
    expect(editor.dispose).toHaveBeenCalled();
    expect(editor.getModel().dispose).toHaveBeenCalled();
  });
});

describe("CodeEditor header", () => {
  async function mountHeader(props: CodeEditorProps) {
    const runtime = createStubRuntime();
    const view = render(
      <CodeEditor loader={() => Promise.resolve(runtime)} {...props} />,
    );
    await flushMicrotasks();
    return { runtime, ...view };
  }

  it("renders nothing above the canvas when the caller asks for no header", async () => {
    const { container } = await mountHeader({ value: "" });
    expect(container.querySelector('[data-slot="editor-header"]')).toBeNull();
    expect(
      container.querySelector('[data-slot="editor-header-banner"]'),
    ).toBeNull();
  });

  it("shows the document as crumbs with its file name last", async () => {
    const { container } = await mountHeader({
      value: "",
      path: "packages/ui/src/index.ts",
    });
    const names = [
      ...container.querySelectorAll('[data-slot="monaco-breadcrumbs-item"]'),
    ].map((node) => node.textContent);
    expect(names).toEqual(["workspace", "packages", "ui", "src", "index.ts"]);
    expect(container.querySelector('[data-slot="editor-path"]')).not.toBeNull();
    expect(
      container.querySelector('[data-slot="monaco-breadcrumbs"]'),
    ).not.toBeNull();
    // VSCode anatomy: chevrons between segments, a file glyph on the leaf.
    expect(
      container.querySelectorAll('[data-slot="monaco-breadcrumbs-separator"]'),
    ).toHaveLength(4);
    expect(
      container.querySelector(
        '[data-slot="monaco-breadcrumbs-item"][aria-current="page"]',
      )?.textContent,
    ).toBe("index.ts");
  });

  it("passes the caller's symbol trail through to the breadcrumbs", async () => {
    const { container } = await mountHeader({
      value: "",
      path: "src/theme.rs",
      symbols: [{ id: "theme", name: "ThemeService" }],
      activeSymbolIds: ["theme"],
      onSymbolNavigate: () => {},
    });
    const symbol = container.querySelector(
      '[data-slot="monaco-breadcrumbs-symbol"]',
    );
    expect(symbol?.textContent).toBe("ThemeService");
    expect(symbol?.getAttribute("aria-current")).toBe("page");
    expect(
      container.querySelector(
        '[data-slot="monaco-breadcrumbs-item"][aria-current="page"]',
      ),
    ).toBeNull();
  });

  it("takes a root label and turns crumbs into buttons when the caller navigates", async () => {
    const onPathNavigate = vi.fn();
    const { container } = await mountHeader({
      value: "",
      path: "src/main.rs",
      rootLabel: "ttyx",
      onPathNavigate,
    });
    const crumbs = container.querySelectorAll(
      '[data-slot="monaco-breadcrumbs-item"]',
    );
    expect(crumbs[0].textContent).toBe("ttyx");
    expect(crumbs[0].tagName).toBe("BUTTON");
    fireEvent.click(crumbs[1]);
    expect(onPathNavigate).toHaveBeenCalledWith("src");
  });

  it("offers a built-in save action that greys out while clean and reaches onSave", async () => {
    const onSave = vi.fn();
    const { rerender } = await mountHeader({
      value: "",
      path: "a.txt",
      onSave,
      dirty: false,
    });
    expect(
      (screen.getByRole("button", { name: "Save" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);

    rerender(
      <CodeEditor
        value=""
        path="a.txt"
        onSave={onSave}
        dirty
        loader={() => Promise.resolve(createStubRuntime())}
      />,
    );
    await flushMicrotasks();
    const armed = screen.getByRole("button", {
      name: "Save",
    }) as HTMLButtonElement;
    expect(armed.disabled).toBe(false);
    fireEvent.click(armed);
    expect(onSave).toHaveBeenCalledTimes(1);
  });

  it("lets the caller restate the built-in save, or drop it", async () => {
    const { rerender } = await mountHeader({
      value: "",
      path: "a.txt",
      onSave: () => {},
      saveAction: { label: "Save all", disabled: true },
    });
    expect(screen.getByRole("button", { name: "Save all" })).not.toBeNull();
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();

    rerender(
      <CodeEditor
        value=""
        path="a.txt"
        onSave={() => {}}
        saveAction={false}
        loader={() => Promise.resolve(createStubRuntime())}
      />,
    );
    await flushMicrotasks();
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
  });

  it("renders the caller's actions in order, marks toggles, and keeps save last", async () => {
    const onSelect = vi.fn();
    const { container } = await mountHeader({
      value: "",
      path: "a.txt",
      onSave: () => {},
      actions: [
        { id: "copy", icon: "file-2", label: "Copy path", onSelect },
        { id: "wrap", icon: "arrow-down-s", label: "Soft wrap", toggled: true },
      ],
    });
    const buttons = [
      ...container.querySelectorAll<HTMLButtonElement>(
        '[data-slot="editor-header-action"]',
      ),
    ];
    // Built-in copy path first, then the caller's actions, then save.
    expect(buttons.map((node) => node.getAttribute("aria-label"))).toEqual([
      "Copy file path",
      "Copy path",
      "Soft wrap",
      "Save",
    ]);
    expect(buttons[2].getAttribute("aria-pressed")).toBe("true");
    expect(buttons[3].getAttribute("aria-pressed")).toBeNull();
    fireEvent.click(buttons[1]);
    expect(onSelect).toHaveBeenCalledTimes(1);
  });

  it("offers split and copy-path built-ins the caller can wire, drop or restate", async () => {
    const onSplit = vi.fn();
    const onCopyPath = vi.fn();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });

    const { rerender } = await mountHeader({
      value: "",
      path: "src/main.rs",
      onSplit,
      onCopyPath,
    });

    fireEvent.click(screen.getByRole("button", { name: "Split editor" }));
    expect(onSplit).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: "Copy file path" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith("src/main.rs"));
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Path copied" }),
      ).not.toBeNull(),
    );
    expect(onCopyPath).toHaveBeenCalledWith({ ok: true, method: "clipboard" });
    expect(screen.getByRole("status")).toHaveTextContent("Path copied");

    rerender(
      <CodeEditor
        value=""
        path="src/main.rs"
        onSplit={onSplit}
        splitAction={false}
        copyPathAction={{ label: "Copy relative path", icon: "file-2" }}
        loader={() => Promise.resolve(createStubRuntime())}
      />,
    );
    await flushMicrotasks();
    expect(screen.queryByRole("button", { name: "Split editor" })).toBeNull();
    expect(
      screen.getByRole("button", { name: "Copy relative path" }),
    ).not.toBeNull();
  });

  it("drops the copy action when the caller asks, and omits split with no handler", async () => {
    const { container } = await mountHeader({
      value: "",
      path: "a.txt",
      copyPathAction: false,
    });
    expect(screen.queryByRole("button", { name: "Copy file path" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Split editor" })).toBeNull();
    expect(
      container.querySelector('[data-slot="editor-header-actions"]'),
    ).toBeNull();
  });

  it("marks unsaved changes and seats the caller's banner under the row", async () => {
    const { container } = await mountHeader({
      value: "",
      path: "a.txt",
      dirty: true,
      banner: <button type="button">Reload</button>,
    });
    expect(
      container.querySelector(
        '[data-slot="editor-header-dirty"][aria-label="Unsaved changes"]',
      ),
    ).not.toBeNull();
    expect(
      container.querySelector('[data-slot="editor-header-banner"]')
        ?.textContent,
    ).toContain("Reload");
  });

  it("keeps the header up while the runtime loads", async () => {
    const { container } = render(
      <CodeEditor
        value=""
        path="a.txt"
        dirty
        onSave={() => {}}
        loader={() => new Promise(() => {})}
      />,
    );
    expect(screen.getByLabelText("Loading editor…")).not.toBeNull();
    expect(
      container.querySelector('[data-slot="editor-header"]'),
    ).not.toBeNull();
    // The skeleton covers the canvas, not the row naming the document.
    const body = container.querySelector('[data-slot="editor-chrome-body"]');
    expect(
      body?.querySelector('[aria-label="Loading editor…"]'),
    ).not.toBeNull();
  });

  it("keeps the header up after the runtime fails", async () => {
    const { container } = render(
      <CodeEditor
        value=""
        path="a.txt"
        loader={() => Promise.reject(new Error("boom"))}
      />,
    );
    await waitFor(() => expect(screen.getByRole("alert")).toBeTruthy());
    expect(screen.getByText("The editor could not be loaded")).toBeTruthy();
    expect(
      container.querySelector('[data-slot="editor-header"]'),
    ).not.toBeNull();
    expect(
      container.querySelector('[data-slot="editor-path"]')?.textContent,
    ).toContain("a.txt");
    // The overlay covers the canvas, not the header.
    const body = container.querySelector('[data-slot="editor-chrome-body"]');
    expect(body?.contains(screen.getByRole("alert"))).toBe(true);
  });

  it("honors kit i18n overrides for the header", () => {
    render(
      <UiKitProvider
        strings={{
          editor: {
            root: "Arbeitsbereich",
            saveAction: "Speichern",
            unsaved: "Ungespeichert",
            breadcrumbLabel: "Dateipfad",
            actionsLabel: "Aktionen",
            splitAction: "Editor teilen",
            copyPathAction: "Dateipfad kopieren",
            copyPathCopied: "Pfad kopiert",
            copyPathFailed: "Pfad konnte nicht kopiert werden",
          },
        }}
      >
        <CodeEditor
          value=""
          path="a.txt"
          dirty
          onSave={() => {}}
          onSplit={() => {}}
        />
      </UiKitProvider>,
    );
    expect(screen.getByRole("button", { name: "Speichern" })).not.toBeNull();
    expect(
      screen.getByRole("button", { name: "Editor teilen" }),
    ).not.toBeNull();
    expect(
      screen.getByRole("button", { name: "Dateipfad kopieren" }),
    ).not.toBeNull();
    expect(screen.getByRole("img", { name: "Ungespeichert" })).not.toBeNull();
    expect(screen.getByLabelText("Dateipfad").textContent).toContain(
      "Arbeitsbereich",
    );
    expect(screen.getByLabelText("Aktionen")).not.toBeNull();
  });
});
