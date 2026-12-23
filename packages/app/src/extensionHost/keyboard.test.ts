import type {
  HostKeyboard,
  HostKeyEvent,
  KeyResolution,
} from "@ttyx/extension-host";
import type { CodeEditorHandle } from "@ttyx/ui-kit/monaco";
import { describe, expect, it, vi } from "vitest";

import { EditorRegistry } from "./editorRegistry";
import { attachExtensionKeyboard } from "./keyboard";

class FakeEditor {
  focused = true;
  readonly node = document.createElement("div");
  /** The element Monaco listens on, which a key press is dispatched at. */
  readonly textarea = document.createElement("textarea");

  constructor() {
    this.node.append(this.textarea);
    document.body.append(this.node);
  }

  getDomNode(): HTMLElement {
    return this.node;
  }

  hasTextFocus(): boolean {
    return this.focused;
  }

  onDidChangeCursorSelection() {
    return { dispose: () => undefined };
  }

  onDidScrollChange() {
    return { dispose: () => undefined };
  }

  onDidFocusEditorText() {
    return { dispose: () => undefined };
  }

  dispose(): void {
    this.node.remove();
  }
}

const model = {
  onDidChangeContent: () => ({ dispose: () => undefined }),
};

function mount(registry: EditorRegistry, path: string, editor: FakeEditor) {
  return registry.register({
    path,
    handle: { runtime: {}, editor, model } as unknown as CodeEditorHandle,
    isDirty: () => false,
    save: async () => true,
  });
}

interface StubHost {
  readonly host: HostKeyboard;
  readonly resolved: {
    event: HostKeyEvent;
    context: Record<string, unknown>;
  }[];
  readonly executed: string[];
  resolveTo(resolution: KeyResolution | null): void;
  contribute(id: string): void;
}

function stubHost(): StubHost {
  const resolved: StubHost["resolved"] = [];
  const executed: string[] = [];
  const contributed = new Set<string>();
  let resolution: KeyResolution | null = null;
  return {
    host: {
      resolve(event, context) {
        resolved.push({ event, context });
        return resolution;
      },
      contributed: (id) => contributed.has(id),
      declares: () => false,
      execute: async (id, args) => {
        executed.push(`${id}:${JSON.stringify(args ?? [])}`);
      },
    },
    resolved,
    executed,
    resolveTo: (value) => {
      resolution = value;
    },
    contribute: (id) => {
      contributed.add(id);
    },
  };
}

/** A resolution whose command records itself once it has run. */
function command(executed: string[], id: string, delay = 0): KeyResolution {
  return {
    kind: "command",
    command: id,
    args: [],
    execute: async () => {
      if (delay > 0) await new Promise((resolve) => setTimeout(resolve, delay));
      executed.push(id);
    },
  };
}

function press(
  target: HTMLElement,
  key: string,
  init: KeyboardEventInit = {},
): KeyboardEvent {
  const event = new KeyboardEvent("keydown", {
    key,
    bubbles: true,
    cancelable: true,
    ...init,
  });
  target.dispatchEvent(event);
  return event;
}

describe("the keys the app's editors hand to the extension host", () => {
  it("takes a key a contributed keybinding names, before the editor sees it", async () => {
    const registry = new EditorRegistry();
    const editor = new FakeEditor();
    mount(registry, "main.tsx", editor);
    const stub = stubHost();
    stub.resolveTo(command(stub.executed, "vim.j"));
    const seen: string[] = [];
    editor.textarea.addEventListener("keydown", () => seen.push("editor"));
    attachExtensionKeyboard({ keyboard: () => stub.host, registry });

    const event = press(editor.textarea, "j");

    expect(event.defaultPrevented).toBe(true);
    expect(seen).toEqual([]);
    await vi.waitFor(() => expect(stub.executed).toEqual(["vim.j"]));
  });

  it("types a key through the type command an extension registered", async () => {
    const registry = new EditorRegistry();
    const editor = new FakeEditor();
    mount(registry, "main.tsx", editor);
    const stub = stubHost();
    stub.contribute("type");
    attachExtensionKeyboard({ keyboard: () => stub.host, registry });

    const event = press(editor.textarea, "j");

    expect(event.defaultPrevented).toBe(true);
    await vi.waitFor(() =>
      expect(stub.executed).toEqual(['type:[{"text":"j"}]']),
    );
  });

  it("leaves a key alone when no extension registered type", async () => {
    const registry = new EditorRegistry();
    const editor = new FakeEditor();
    mount(registry, "main.tsx", editor);
    const stub = stubHost();
    const seen: string[] = [];
    editor.textarea.addEventListener("keydown", () => seen.push("editor"));
    attachExtensionKeyboard({ keyboard: () => stub.host, registry });

    const event = press(editor.textarea, "j");

    expect(event.defaultPrevented).toBe(false);
    expect(seen).toEqual(["editor"]);
    expect(stub.executed).toEqual([]);
  });

  it("leaves a key that types nothing to the editor", async () => {
    const registry = new EditorRegistry();
    const editor = new FakeEditor();
    mount(registry, "main.tsx", editor);
    const stub = stubHost();
    stub.contribute("type");
    attachExtensionKeyboard({ keyboard: () => stub.host, registry });

    expect(press(editor.textarea, "Enter").defaultPrevented).toBe(false);
    expect(
      press(editor.textarea, "j", { ctrlKey: true }).defaultPrevented,
    ).toBe(false);
    expect(
      press(editor.textarea, "j", { isComposing: true }).defaultPrevented,
    ).toBe(false);
    expect(stub.executed).toEqual([]);
  });

  it("leaves a key pressed in one of the editor's own inputs", () => {
    const registry = new EditorRegistry();
    const editor = new FakeEditor();
    editor.focused = false;
    mount(registry, "main.tsx", editor);
    const stub = stubHost();
    stub.contribute("type");
    attachExtensionKeyboard({ keyboard: () => stub.host, registry });

    expect(press(editor.textarea, "j").defaultPrevented).toBe(false);
    expect(stub.resolved).toEqual([]);
  });

  it("takes nothing while no session runs", () => {
    const registry = new EditorRegistry();
    const editor = new FakeEditor();
    mount(registry, "main.tsx", editor);
    attachExtensionKeyboard({ keyboard: () => null, registry });

    expect(press(editor.textarea, "j").defaultPrevented).toBe(false);
  });

  it("reports the context of the surface the key was pressed in", () => {
    const registry = new EditorRegistry();
    const editor = new FakeEditor();
    mount(registry, "main.tsx", editor);
    const stub = stubHost();
    attachExtensionKeyboard({ keyboard: () => stub.host, registry });
    const widget = document.createElement("div");
    widget.className = "suggest-widget visible";
    document.body.append(widget);

    press(editor.textarea, "j", { shiftKey: true });

    expect(stub.resolved[0]?.event).toEqual({
      key: "j",
      ctrlKey: false,
      shiftKey: true,
      altKey: false,
      metaKey: false,
    });
    expect(stub.resolved[0]?.context).toMatchObject({
      editorTextFocus: true,
      suggestWidgetVisible: true,
      parameterHintsVisible: false,
      listFocus: false,
    });
    widget.remove();
  });

  it("runs what the keys resolved to in the order they were pressed", async () => {
    const registry = new EditorRegistry();
    const editor = new FakeEditor();
    mount(registry, "main.tsx", editor);
    const stub = stubHost();
    attachExtensionKeyboard({ keyboard: () => stub.host, registry });

    stub.resolveTo(command(stub.executed, "first", 20));
    press(editor.textarea, "a");
    stub.resolveTo(command(stub.executed, "second"));
    press(editor.textarea, "b");

    expect(stub.executed).toEqual([]);
    await vi.waitFor(() => expect(stub.executed).toEqual(["first", "second"]));
  });

  it("waits for the rest of a chord without letting the editor take the key", () => {
    const registry = new EditorRegistry();
    const editor = new FakeEditor();
    mount(registry, "main.tsx", editor);
    const stub = stubHost();
    stub.resolveTo({ kind: "pending" });
    attachExtensionKeyboard({ keyboard: () => stub.host, registry });

    expect(press(editor.textarea, "g").defaultPrevented).toBe(true);
    expect(stub.executed).toEqual([]);
  });

  it("follows the editors the registry mounts and unmounts", () => {
    const registry = new EditorRegistry();
    const stub = stubHost();
    stub.contribute("type");
    attachExtensionKeyboard({ keyboard: () => stub.host, registry });

    const editor = new FakeEditor();
    const unmount = mount(registry, "main.tsx", editor);
    expect(press(editor.textarea, "j").defaultPrevented).toBe(true);

    unmount();
    expect(press(editor.textarea, "j").defaultPrevented).toBe(false);
    editor.dispose();
  });

  it("stops taking keys when it is detached", () => {
    const registry = new EditorRegistry();
    const editor = new FakeEditor();
    mount(registry, "main.tsx", editor);
    const stub = stubHost();
    stub.contribute("type");
    const detach = attachExtensionKeyboard({
      keyboard: () => stub.host,
      registry,
    });

    detach();

    expect(press(editor.textarea, "j").defaultPrevented).toBe(false);
    expect(stub.resolved).toEqual([]);
  });
});
