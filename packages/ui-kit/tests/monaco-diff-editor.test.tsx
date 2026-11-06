// Covers the "Diff Editor Surface" spec scenarios against the stub runtime:
// unified default, side-by-side option, document updates in place, read-only.

import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DiffEditor } from "../src/monaco/diff-editor";
import { createStubRuntime } from "./monaco-stub";

afterEach(cleanup);

function flushMicrotasks() {
  return act(async () => {
    await Promise.resolve();
  });
}

describe("DiffEditor", () => {
  it("mounts unified by default with both documents", async () => {
    const runtime = createStubRuntime();
    render(
      <DiffEditor
        original="a"
        modified="b"
        language="json"
        loader={() => Promise.resolve(runtime)}
      />,
    );
    await flushMicrotasks();
    expect(runtime.editor.createModel).toHaveBeenCalledWith("a", "json");
    expect(runtime.editor.createModel).toHaveBeenCalledWith("b", "json");
    const editor = runtime.editor.createDiffEditor.mock.results[0].value as {
      models: {
        original: { getValue(): string };
        modified: { getValue(): string };
      } | null;
    };
    expect(editor.models?.original.getValue()).toBe("a");
    expect(editor.models?.modified.getValue()).toBe("b");
    const options = runtime.editor.createDiffEditor.mock.calls[0][1] as {
      renderSideBySide: boolean;
      readOnly: boolean;
    };
    expect(options.renderSideBySide).toBe(false);
    expect(options.readOnly).toBe(true);
  });

  it("renders side-by-side when unified is false", async () => {
    const runtime = createStubRuntime();
    render(
      <DiffEditor
        original="a"
        modified="b"
        unified={false}
        loader={() => Promise.resolve(runtime)}
      />,
    );
    await flushMicrotasks();
    const options = runtime.editor.createDiffEditor.mock.calls[0][1] as {
      renderSideBySide: boolean;
      renderSideBySideInlineBreakpoint: number;
      useInlineViewWhenSpaceIsLimited: boolean;
    };
    expect(options.renderSideBySide).toBe(true);
    // A narrow pane must keep the caller's side-by-side choice instead of
    // letting monaco's space heuristic fold it back into an inline diff.
    expect(options.renderSideBySideInlineBreakpoint).toBe(0);
    expect(options.useInlineViewWhenSpaceIsLimited).toBe(false);
  });

  it("updates both documents in place when props swap", async () => {
    const runtime = createStubRuntime();
    const { rerender } = render(
      <DiffEditor
        original="old"
        modified="new"
        loader={() => Promise.resolve(runtime)}
      />,
    );
    await flushMicrotasks();
    const editor = runtime.editor.createDiffEditor.mock.results[0].value as {
      models: {
        original: { getValue(): string };
        modified: { getValue(): string };
      } | null;
    };
    rerender(
      <DiffEditor
        original="old2"
        modified="new2"
        loader={() => Promise.resolve(runtime)}
      />,
    );
    await flushMicrotasks();
    expect(editor.models?.original.getValue()).toBe("old2");
    expect(editor.models?.modified.getValue()).toBe("new2");
    // Runtime was not re-loaded and the editor was not re-created.
    expect(runtime.editor.createDiffEditor).toHaveBeenCalledTimes(1);
  });

  it("re-applies layout and readOnly through updateOptions", async () => {
    const runtime = createStubRuntime();
    const { rerender } = render(
      <DiffEditor
        original="a"
        modified="b"
        loader={() => Promise.resolve(runtime)}
      />,
    );
    await flushMicrotasks();
    const editor = runtime.editor.createDiffEditor.mock.results[0].value as {
      updateOptions: ReturnType<typeof vi.fn>;
    };
    rerender(
      <DiffEditor
        original="a"
        modified="b"
        unified={false}
        readOnly={false}
        loader={() => Promise.resolve(runtime)}
      />,
    );
    await flushMicrotasks();
    expect(editor.updateOptions).toHaveBeenCalledWith(
      expect.objectContaining({
        renderSideBySide: true,
        renderSideBySideInlineBreakpoint: 0,
        useInlineViewWhenSpaceIsLimited: false,
        readOnly: false,
      }),
    );
  });

  it("renders the kit error chrome when the load seam rejects", async () => {
    render(
      <DiffEditor
        original="a"
        modified="b"
        loader={() => Promise.reject(new Error("boom"))}
      />,
    );
    await waitFor(() => expect(screen.getByRole("alert")).toBeTruthy());
  });

  it("disposes the editor and both models on unmount", async () => {
    const runtime = createStubRuntime();
    const { unmount } = render(
      <DiffEditor
        original="a"
        modified="b"
        loader={() => Promise.resolve(runtime)}
      />,
    );
    await flushMicrotasks();
    const editor = runtime.editor.createDiffEditor.mock.results[0].value as {
      dispose: ReturnType<typeof vi.fn>;
      models: {
        original: { dispose: ReturnType<typeof vi.fn> };
        modified: { dispose: ReturnType<typeof vi.fn> };
      } | null;
    };
    unmount();
    expect(editor.dispose).toHaveBeenCalled();
    expect(editor.models?.original.dispose).toHaveBeenCalled();
    expect(editor.models?.modified.dispose).toHaveBeenCalled();
  });
});

describe("DiffEditor header", () => {
  it("supports path and symbol navigation menus", async () => {
    const user = userEvent.setup();
    const runtime = createStubRuntime();
    const onPathNavigate = vi.fn();
    const onSymbolNavigate = vi.fn();
    const pathSiblings = vi.fn((path: string) =>
      path === "src/theme"
        ? [
            { path: "src/theme/service.ts", name: "service.ts", current: true },
            { path: "src/theme/tokens.ts", name: "tokens.ts" },
          ]
        : [],
    );
    const { container } = render(
      <DiffEditor
        original="a"
        modified="b"
        path="src/theme/service.ts"
        onPathNavigate={onPathNavigate}
        pathSiblings={pathSiblings}
        symbols={[
          {
            id: "theme-service",
            name: "ThemeService",
            children: [{ id: "resolve", name: "resolve" }],
          },
        ]}
        activeSymbolIds={["theme-service"]}
        onSymbolNavigate={onSymbolNavigate}
        loader={() => Promise.resolve(runtime)}
      />,
    );
    await flushMicrotasks();

    await user.click(screen.getByRole("button", { name: "service.ts" }));
    let menu = await screen.findByRole("menu");
    expect(pathSiblings).toHaveBeenCalledWith("src/theme");
    await user.click(within(menu).getByRole("menuitem", { name: "tokens.ts" }));
    expect(onPathNavigate).toHaveBeenCalledWith("src/theme/tokens.ts");

    await user.click(screen.getByRole("button", { name: "ThemeService" }));
    menu = await screen.findByRole("menu");
    await user.click(within(menu).getByRole("menuitem", { name: "resolve" }));
    expect(onSymbolNavigate).toHaveBeenCalledWith("resolve");
    expect(
      container.querySelector('[data-slot="editor-header"]'),
    ).not.toBeNull();
  });

  it("wears the same path row and hands its toggles to the caller", async () => {
    const runtime = createStubRuntime();
    const onSelect = vi.fn();
    const { container } = render(
      <DiffEditor
        original="a"
        modified="b"
        path="src/a.ts"
        loader={() => Promise.resolve(runtime)}
        actions={[
          {
            id: "inline",
            icon: "layout-column",
            label: "Inline diff",
            toggled: true,
            onSelect,
          },
          {
            id: "side",
            icon: "layout-row",
            label: "Side-by-side diff",
            onSelect,
          },
        ]}
      />,
    );
    await flushMicrotasks();
    expect(
      container.querySelector(
        '[data-slot="editor-header"] [data-slot="editor-path"]',
      ),
    ).not.toBeNull();
    const inline = screen.getByRole("button", { name: "Inline diff" });
    expect(inline.getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "Side-by-side diff" }));
    expect(onSelect).toHaveBeenCalledTimes(1);
    // The runtime is not remounted by a header interaction.
    expect(runtime.editor.createDiffEditor).toHaveBeenCalledTimes(1);
  });

  it("renders a caller banner and nothing at all when the row is not asked for", async () => {
    const runtime = createStubRuntime();
    const { container, rerender } = render(
      <DiffEditor
        original="a"
        modified="b"
        banner={<span>Binary diff is unavailable.</span>}
        loader={() => Promise.resolve(runtime)}
      />,
    );
    await flushMicrotasks();
    expect(
      container.querySelector('[data-slot="editor-header-banner"]')
        ?.textContent,
    ).toContain("Binary diff is unavailable.");

    rerender(
      <DiffEditor
        original="a"
        modified="b"
        loader={() => Promise.resolve(createStubRuntime())}
      />,
    );
    await flushMicrotasks();
    expect(container.querySelector('[data-slot="editor-header"]')).toBeNull();
  });
});
