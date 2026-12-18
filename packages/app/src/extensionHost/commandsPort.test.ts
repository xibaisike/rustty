import type { CodeEditorHandle } from "@ttyx/ui-kit/monaco";
import { describe, expect, it } from "vitest";
import { createCommandsPort } from "./commandsPort";
import { EditorRegistry } from "./editorRegistry";

class FakeAction {
  ran = 0;
  args: unknown = undefined;

  constructor(readonly id: string) {}

  async run(args?: unknown): Promise<void> {
    this.ran += 1;
    this.args = args;
  }
}

class FakeEditor {
  readonly actions = new Map<string, FakeAction>();
  readonly triggered: { handlerId: string; payload: unknown }[] = [];
  #focusListeners: (() => void)[] = [];

  constructor(...ids: string[]) {
    for (const id of ids) this.actions.set(id, new FakeAction(id));
  }

  getAction(id: string): FakeAction | null {
    return this.actions.get(id) ?? null;
  }

  trigger(_source: string, handlerId: string, payload: unknown): void {
    this.triggered.push({ handlerId, payload });
  }

  onDidChangeCursorSelection() {
    return { dispose: () => undefined };
  }

  onDidScrollChange() {
    return { dispose: () => undefined };
  }

  onDidFocusEditorText(listener: () => void) {
    this.#focusListeners.push(listener);
    return { dispose: () => undefined };
  }

  /** The editor the user put the caret in. */
  focus(): void {
    for (const listener of [...this.#focusListeners]) listener();
  }
}

class FakeModel {
  onDidChangeContent() {
    return { dispose: () => undefined };
  }
}

/** Mounts an editor in the registry, the way a file editor does. */
function mount(
  registry: EditorRegistry,
  path: string,
  editor: FakeEditor,
): void {
  registry.register({
    path,
    handle: {
      runtime: {},
      editor,
      model: new FakeModel(),
    } as unknown as CodeEditorHandle,
    isDirty: () => false,
    save: async () => true,
  });
}

describe("command port", () => {
  it("runs the editor action a mounted editor has", async () => {
    const registry = new EditorRegistry();
    const editor = new FakeEditor("editor.action.wordHighlight.trigger");
    mount(registry, "main.tsx", editor);
    const port = createCommandsPort(registry);

    expect(port.supports?.("editor.action.wordHighlight.trigger")).toBe(true);
    await port.execute("editor.action.wordHighlight.trigger", []);

    expect(editor.actions.get("editor.action.wordHighlight.trigger")?.ran).toBe(
      1,
    );
  });

  it("names the commands nobody implements", async () => {
    const registry = new EditorRegistry();
    mount(registry, "main.tsx", new FakeEditor());
    const port = createCommandsPort(registry);

    expect(port.supports?.("editor.action.wordHighlight.trigger")).toBe(false);
    await expect(
      port.execute("editor.action.wordHighlight.trigger", []),
    ).rejects.toThrow(/ttyx implements no command/);
  });

  it("runs the action on the editor the user focused", async () => {
    const registry = new EditorRegistry();
    const first = new FakeEditor("editor.action.commentLine");
    const second = new FakeEditor("editor.action.commentLine");
    mount(registry, "first.tsx", first);
    mount(registry, "second.tsx", second);
    const port = createCommandsPort(registry);

    first.focus();
    await port.execute("editor.action.commentLine", []);

    expect(first.actions.get("editor.action.commentLine")?.ran).toBe(1);
    expect(second.actions.get("editor.action.commentLine")?.ran).toBe(0);
  });

  it("still runs a palette command", async () => {
    const registry = new EditorRegistry();
    mount(registry, "main.tsx", new FakeEditor());
    const port = createCommandsPort(registry);

    expect(port.list()).toContain("settings.open");
    await expect(port.execute("settings.open", [])).resolves.toBeUndefined();
  });

  it("runs an editor action with the arguments the caller passed", async () => {
    const registry = new EditorRegistry();
    const editor = new FakeEditor("cursorMove");
    mount(registry, "main.tsx", editor);
    const port = createCommandsPort(registry);

    await port.execute("cursorMove", [{ to: "left", by: "character" }]);

    expect(editor.actions.get("cursorMove")?.args).toEqual({
      to: "left",
      by: "character",
    });
  });

  it("hands a key back through the editor's own type handler", async () => {
    const registry = new EditorRegistry();
    const editor = new FakeEditor();
    mount(registry, "main.tsx", editor);
    const port = createCommandsPort(registry);

    expect(port.supports?.("default:type")).toBe(true);
    await port.execute("default:type", [{ text: "j" }]);

    expect(editor.triggered).toEqual([
      { handlerId: "type", payload: { text: "j" } },
    ]);
  });

  it("names a handler the editor does not implement", async () => {
    const registry = new EditorRegistry();
    mount(registry, "main.tsx", new FakeEditor());
    const port = createCommandsPort(registry);

    expect(port.supports?.("default:format")).toBe(false);
    await expect(port.execute("default:format", [])).rejects.toThrow(
      /ttyx implements no command/,
    );
  });

  it("names the editor a command needs when none is mounted", async () => {
    const port = createCommandsPort(new EditorRegistry());

    await expect(port.execute("default:type", [{ text: "j" }])).rejects.toThrow(
      /no editor mounted/,
    );
  });
});
