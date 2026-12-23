import type { EditorChange, UriComponents } from "@ttyx/extension-host";
import type { CodeEditorHandle } from "@ttyx/ui-kit/monaco";
import { beforeEach, describe, expect, it } from "vitest";
import { createEditorPort, type EditorDock } from "./editorPort";
import { EditorRegistry } from "./editorRegistry";

const root: UriComponents = {
  $mid: 1,
  scheme: "vscode-remote",
  authority: "ttyx",
  path: "/workspace",
  query: "",
  fragment: "",
};

const uriOf = (path: string): UriComponents => ({
  $mid: 1,
  scheme: "vscode-remote",
  authority: "ttyx",
  path: `/workspace/${path}`,
  query: "",
  fragment: "",
});

/** The option ids the port reads, standing in for Monaco's enum. */
const EditorOption = { readOnly: 1, cursorStyle: 2, lineNumbers: 3 };

const runtime = {
  editor: {
    EditorOption,
    EndOfLineSequence: { LF: 0, CRLF: 1 },
    OverviewRulerLane: { Left: 1, Center: 2, Right: 4, Full: 7 },
  },
};

interface FakeRange {
  startLineNumber: number;
  startColumn: number;
  endLineNumber: number;
  endColumn: number;
}

class FakeModel {
  versionId = 1;
  eol = "\n";
  languageId = "typescript";
  options = { tabSize: 4, indentSize: 4, insertSpaces: true };
  stackElements = 0;
  eols: number[] = [];
  #lines: string[];
  #listeners: ((event: unknown) => void)[] = [];

  constructor(text: string) {
    this.#lines = text.split("\n");
  }

  getVersionId(): number {
    return this.versionId;
  }

  getLinesContent(): string[] {
    return [...this.#lines];
  }

  getValue(): string {
    return this.#lines.join("\n");
  }

  getEOL(): string {
    return this.eol;
  }

  getLanguageId(): string {
    return this.languageId;
  }

  getOptions() {
    return this.options;
  }

  updateOptions(next: Record<string, unknown>): void {
    Object.assign(this.options, next);
  }

  onDidChangeContent(listener: (event: unknown) => void) {
    this.#listeners.push(listener);
    return {
      dispose: () => {
        this.#listeners = this.#listeners.filter((entry) => entry !== listener);
      },
    };
  }

  pushStackElement(): void {
    this.stackElements += 1;
  }

  pushEOL(eol: number): void {
    this.eols.push(eol);
    this.eol = eol === 1 ? "\r\n" : "\n";
  }

  pushEditOperations(
    _before: unknown,
    operations: readonly { range: FakeRange; text: string }[],
    _computer: unknown,
  ): null {
    const text = this.getValue();
    const changes = operations.map((operation) => {
      const start = this.#offsetAt(
        operation.range.startLineNumber,
        operation.range.startColumn,
      );
      const end = this.#offsetAt(
        operation.range.endLineNumber,
        operation.range.endColumn,
      );
      this.#lines = (
        text.slice(0, start) +
        operation.text +
        text.slice(end)
      ).split("\n");
      return {
        range: operation.range,
        rangeOffset: start,
        rangeLength: end - start,
        text: operation.text,
      };
    });
    this.versionId += 1;
    for (const listener of [...this.#listeners]) {
      listener({
        changes,
        eol: this.eol,
        versionId: this.versionId,
        isUndoing: false,
        isRedoing: false,
      });
    }
    return null;
  }

  #offsetAt(line: number, column: number): number {
    let offset = 0;
    for (let index = 1; index < line; index += 1) {
      offset += this.#lines[index - 1].length + 1;
    }
    return offset + (column - 1);
  }
}

interface FakeCollection {
  decorations: { range: FakeRange; options: Record<string, unknown> }[];
  set(
    decorations: readonly {
      range: FakeRange;
      options: Record<string, unknown>;
    }[],
  ): void;
}

class FakeEditor {
  selections: Record<string, number>[] = [
    {
      selectionStartLineNumber: 1,
      selectionStartColumn: 1,
      positionLineNumber: 1,
      positionColumn: 1,
      startLineNumber: 1,
      startColumn: 1,
      endLineNumber: 1,
      endColumn: 1,
    },
  ];
  visibleRanges: FakeRange[] = [
    { startLineNumber: 1, startColumn: 1, endLineNumber: 2, endColumn: 1 },
  ];
  cursorStyle = 1;
  lineNumbers = 1;
  readOnly = false;
  focused = 0;
  revealed: string[] = [];
  collections: FakeCollection[] = [];
  updated: Record<string, unknown>[] = [];
  #focusListeners: (() => void)[] = [];

  getSelections() {
    return this.selections;
  }

  getVisibleRanges() {
    return this.visibleRanges;
  }

  getOption(id: number): unknown {
    if (id === EditorOption.readOnly) return this.readOnly;
    if (id === EditorOption.cursorStyle) return this.cursorStyle;
    return { renderType: this.lineNumbers, renderFn: null };
  }

  setSelection(range: FakeRange): void {
    this.selections = [
      {
        ...range,
        selectionStartLineNumber: range.startLineNumber,
        selectionStartColumn: range.startColumn,
        positionLineNumber: range.endLineNumber,
        positionColumn: range.endColumn,
      },
    ];
  }

  setSelections(selections: readonly Record<string, number>[]): void {
    this.selections = [...selections];
  }

  revealRange(): void {
    this.revealed.push("default");
  }

  revealRangeInCenter(): void {
    this.revealed.push("center");
  }

  revealRangeInCenterIfOutsideViewport(): void {
    this.revealed.push("center-if-outside");
  }

  revealRangeAtTop(): void {
    this.revealed.push("top");
  }

  focus(): void {
    this.focused += 1;
    for (const listener of [...this.#focusListeners]) listener();
  }

  updateOptions(options: Record<string, unknown>): void {
    this.updated.push(options);
    if (typeof options.cursorStyle === "string") {
      this.cursorStyle = {
        line: 1,
        block: 2,
        underline: 3,
        "line-thin": 4,
        "block-outline": 5,
        "underline-thin": 6,
      }[options.cursorStyle] as number;
    }
    if (typeof options.lineNumbers === "string") {
      this.lineNumbers = { off: 0, on: 1, relative: 2, interval: 3 }[
        options.lineNumbers
      ] as number;
    }
  }

  createDecorationsCollection(): FakeCollection {
    const collection: FakeCollection = {
      decorations: [],
      set(decorations) {
        this.decorations = [...decorations];
      },
    };
    this.collections.push(collection);
    return collection;
  }

  onDidChangeCursorSelection() {
    return { dispose: () => {} };
  }

  onDidScrollChange() {
    return { dispose: () => {} };
  }

  onDidFocusEditorText(listener: () => void) {
    this.#focusListeners.push(listener);
    return {
      dispose: () => {
        this.#focusListeners = this.#focusListeners.filter(
          (entry) => entry !== listener,
        );
      },
    };
  }
}

interface Mounted {
  path: string;
  id: string;
  model: FakeModel;
  editor: FakeEditor;
  setDirty(value: boolean): void;
  unregister(): void;
}

function mount(registry: EditorRegistry, path: string, text: string): Mounted {
  const model = new FakeModel(text);
  const editor = new FakeEditor();
  let dirty = false;
  const unregister = registry.register({
    path,
    handle: { runtime, editor, model } as unknown as CodeEditorHandle,
    isDirty: () => dirty,
    save: async () => {
      dirty = false;
      registry.notifySavedForPath(path);
      return true;
    },
  });
  return {
    path,
    id: registry.forPath(path)?.id ?? "",
    model,
    editor,
    setDirty: (value: boolean) => {
      dirty = value;
    },
    unregister,
  };
}

let registry: EditorRegistry;
let dock: EditorDock & {
  opened: string[];
  shown: string[];
  hidden: string[];
  mounted: Mounted[];
};

beforeEach(() => {
  registry = new EditorRegistry();
  dock = {
    opened: [],
    shown: [],
    hidden: [],
    mounted: [],
    open(path) {
      dock.opened.push(path);
      dock.mounted.push(mount(registry, path, "fresh"));
    },
    show(path) {
      dock.shown.push(path);
    },
    hide(path) {
      dock.hidden.push(path);
    },
  };
  document.head
    .querySelector("style[data-ttyx-extension-decorations]")
    ?.remove();
});

const port = () => createEditorPort({ registry, root, dock });

describe("the editor port over Monaco", () => {
  it("reports the mounted documents and editors", () => {
    const entry = mount(registry, "src/a.ts", "one\ntwo");
    const state = port().state();
    expect(state.documents).toHaveLength(1);
    expect(state.documents[0]).toMatchObject({
      uri: uriOf("src/a.ts"),
      languageId: "typescript",
      versionId: 1,
      eol: "\n",
      isDirty: false,
      isReadonly: false,
      lines: ["one", "two"],
    });
    expect(state.editors[0].id).toBe(entry.id);
    expect(state.editors[0].options).toMatchObject({
      tabSize: 4,
      insertSpaces: true,
      cursorStyle: 1,
      lineNumbers: 1,
    });
    expect(state.activeEditorId).toBe(entry.id);
  });

  it("puts an extension's edit in the editor's buffer and reports it", () => {
    const entry = mount(registry, "src/a.ts", "one\ntwo");
    const editor = port();
    const changes: EditorChange[] = [];
    editor.onDidChange((change) => changes.push(change));

    const applied = editor.applyEdits(
      entry.id,
      1,
      [
        {
          range: {
            startLineNumber: 1,
            startColumn: 4,
            endLineNumber: 1,
            endColumn: 4,
          },
          text: "!",
        },
      ],
      { undoStopBefore: true },
    );

    expect(applied).toBe(true);
    expect(entry.model.getValue()).toBe("one!\ntwo");
    expect(entry.model.stackElements).toBe(1);
    expect(changes).toHaveLength(1);
    expect(changes[0]).toMatchObject({ kind: "content" });
    const change = changes[0] as Extract<EditorChange, { kind: "content" }>;
    expect(change.uri).toEqual(uriOf("src/a.ts"));
    expect(change.event.versionId).toBe(2);
    expect(change.event.changes[0]).toMatchObject({
      rangeOffset: 3,
      rangeLength: 0,
      text: "!",
    });
  });

  it("refuses edits against a version the document no longer has", () => {
    const entry = mount(registry, "src/a.ts", "one");
    const editor = port();
    const applied = editor.applyEdits(
      entry.id,
      99,
      [
        {
          range: {
            startLineNumber: 1,
            startColumn: 1,
            endLineNumber: 1,
            endColumn: 1,
          },
          text: "x",
        },
      ],
      {},
    );
    expect(applied).toBe(false);
    expect(entry.model.getValue()).toBe("one");
  });

  it("saves through the file editor that owns the document", async () => {
    const entry = mount(registry, "src/a.ts", "one");
    entry.setDirty(true);
    const editor = port();
    const changes: EditorChange[] = [];
    editor.onDidChange((change) => changes.push(change));

    expect(await editor.saveDocument(uriOf("src/a.ts"))).toBe(true);
    expect(changes).toEqual([{ kind: "saved", uri: uriOf("src/a.ts") }]);
    expect(await editor.saveDocument(uriOf("src/missing.ts"))).toBe(false);
  });

  it("opens a document by mounting its editor", async () => {
    const editor = port();
    const uri = await editor.openDocument(uriOf("src/b.ts"));
    expect(uri).toEqual(uriOf("src/b.ts"));
    expect(dock.opened).toEqual(["src/b.ts"]);
    expect(editor.state().documents).toHaveLength(1);
  });

  it("refuses a URI that names no workspace document", async () => {
    const editor = port();
    await expect(
      editor.openDocument({ ...uriOf("src/a.ts"), path: "/etc/passwd" }),
    ).rejects.toThrow(/no workspace document/);
    expect(dock.opened).toEqual([]);
  });

  it("confines documents to the project's root and refuses another project's", async () => {
    const editor = createEditorPort({
      registry,
      root: { ...root, path: "/srv/docs" },
      dock,
    });

    // A document under the port's own root resolves to its relative path.
    const uri = await editor.openDocument({
      ...uriOf("src/a.ts"),
      path: "/srv/docs/src/a.ts",
    });
    expect(uri.path).toBe("/srv/docs/src/a.ts");
    expect(dock.opened).toEqual(["src/a.ts"]);

    // Another project's root names no document here, and neither does a path
    // that only shares the prefix or climbs out of the root: each is refused
    // rather than rewritten into this project's tree.
    for (const path of [
      "/srv/project/src/a.ts",
      "/srv/docs-other/src/a.ts",
      "/srv/docs/../project/src/a.ts",
    ]) {
      await expect(
        editor.openDocument({ ...uriOf("src/a.ts"), path }),
      ).rejects.toThrow(/no workspace document/);
    }
    expect(dock.opened).toEqual(["src/a.ts"]);
  });

  it("shows a document, selects what the call asks for, and focuses it", async () => {
    const editor = port();
    const id = await editor.showTextDocument(uriOf("src/b.ts"), {
      selection: {
        startLineNumber: 1,
        startColumn: 2,
        endLineNumber: 1,
        endColumn: 3,
      },
    });
    expect(id).toBe(registry.forPath("src/b.ts")?.id);
    expect(dock.shown).toEqual(["src/b.ts"]);
    const mounted = dock.mounted[0];
    expect(mounted.editor.focused).toBe(1);
    expect(mounted.editor.selections[0]).toMatchObject({
      selectionStartColumn: 2,
      positionColumn: 3,
    });
    expect(editor.state().activeEditorId).toBe(id);
  });

  it("leaves focus alone when the show call preserves it", async () => {
    const editor = port();
    await editor.showTextDocument(uriOf("src/b.ts"), { preserveFocus: true });
    expect(dock.mounted[0].editor.focused).toBe(0);
  });

  it("answers null when a document cannot be shown", async () => {
    const editor = port();
    expect(
      await editor.showTextDocument(
        { ...uriOf("src/a.ts"), path: "/etc/hosts" },
        {},
      ),
    ).toBeNull();
  });

  it("brings an editor's tab to the front and focuses it", () => {
    const entry = mount(registry, "src/a.ts", "one");
    port().showEditor(entry.id, undefined);
    expect(dock.shown).toEqual(["src/a.ts"]);
    expect(entry.editor.focused).toBe(1);
  });

  it("hides a clean editor and leaves a dirty one alone", () => {
    const entry = mount(registry, "src/a.ts", "one");
    const editor = port();
    entry.setDirty(true);
    editor.hideEditor(entry.id);
    expect(dock.hidden).toEqual([]);
    entry.setDirty(false);
    editor.hideEditor(entry.id);
    expect(dock.hidden).toEqual(["src/a.ts"]);
  });

  it("maps the protocol's editor options onto Monaco", () => {
    const entry = mount(registry, "src/a.ts", "one");
    const editor = port();
    editor.setOptions(entry.id, {
      tabSize: 2,
      insertSpaces: false,
      cursorStyle: 2,
      lineNumbers: 2,
    });
    expect(entry.model.options).toMatchObject({
      tabSize: 2,
      insertSpaces: false,
    });
    expect(entry.editor.cursorStyle).toBe(2);
    expect(entry.editor.lineNumbers).toBe(2);
    expect(editor.state().editors[0].options).toMatchObject({
      tabSize: 2,
      insertSpaces: false,
      cursorStyle: 2,
      lineNumbers: 2,
    });
  });

  it("reveals a range the way the protocol's reveal type asks", () => {
    const entry = mount(registry, "src/a.ts", "one");
    const editor = port();
    const range = {
      startLineNumber: 1,
      startColumn: 1,
      endLineNumber: 1,
      endColumn: 1,
    };
    editor.revealRange(entry.id, range, 1);
    editor.revealRange(entry.id, range, 2);
    editor.revealRange(entry.id, range, 3);
    editor.revealRange(entry.id, range, 0);
    expect(entry.editor.revealed).toEqual([
      "center",
      "center-if-outside",
      "top",
      "default",
    ]);
  });

  it("sets selections and answers no diff information", () => {
    const entry = mount(registry, "src/a.ts", "one");
    const editor = port();
    editor.setSelections(entry.id, [
      {
        selectionStartLineNumber: 1,
        selectionStartColumn: 1,
        positionLineNumber: 1,
        positionColumn: 2,
        startLineNumber: 1,
        startColumn: 1,
        endLineNumber: 1,
        endColumn: 2,
      },
    ]);
    expect(entry.editor.selections[0]).toMatchObject({ positionColumn: 2 });
    expect(editor.diffInformation(entry.id)).toEqual([]);
  });

  it("renders a decoration type's style and keeps hover text untrusted", () => {
    const entry = mount(registry, "src/a.ts", "one");
    const editor = port();
    editor.registerDecorationType("type-1", {
      backgroundColor: "rgba(1, 2, 3, 0.5)",
      isWholeLine: true,
      overviewRulerColor: "#ff0000",
      after: { contentText: " <-", color: "#00ff00" },
    });
    editor.setDecorations(
      entry.id,
      "type-1",
      [
        {
          range: {
            startLineNumber: 1,
            startColumn: 1,
            endLineNumber: 1,
            endColumn: 2,
          },
          hoverMessage: { value: "hi", supportHtml: true, isTrusted: true },
        },
      ],
      undefined,
    );

    const collection = entry.editor.collections[0];
    expect(collection.decorations).toHaveLength(1);
    const options = collection.decorations[0].options;
    expect(options.isWholeLine).toBe(true);
    expect(options.hoverMessage).toEqual({ value: "hi" });
    expect(options.after).toMatchObject({ content: " <-" });
    expect(options.overviewRuler).toMatchObject({ color: "#ff0000" });
    const css =
      document.head.querySelector("style[data-ttyx-extension-decorations]")
        ?.textContent ?? "";
    expect(css).toContain("background-color:rgba(1, 2, 3, 0.5)");
    expect(css).toContain("color:#00ff00");

    editor.removeDecorationType("type-1");
    expect(collection.decorations).toEqual([]);
    expect(
      document.head.querySelector("style[data-ttyx-extension-decorations]"),
    ).toBeNull();
  });

  it("drops a decoration value that could break out of its rule", () => {
    const entry = mount(registry, "src/a.ts", "one");
    const editor = port();
    editor.registerDecorationType("type-1", {
      backgroundColor: "red}body{display:none",
    });
    editor.setDecorations(
      entry.id,
      "type-1",
      [
        {
          range: {
            startLineNumber: 1,
            startColumn: 1,
            endLineNumber: 1,
            endColumn: 1,
          },
        },
      ],
      undefined,
    );
    const css =
      document.head.querySelector("style[data-ttyx-extension-decorations]")
        ?.textContent ?? "";
    expect(css).not.toContain("display:none");
    expect(entry.editor.collections[0].decorations[0].options).toMatchObject({
      inlineClassName: null,
    });
  });

  it("stops reporting once the listener unsubscribes", () => {
    const entry = mount(registry, "src/a.ts", "one");
    const editor = port();
    const changes: EditorChange[] = [];
    const stop = editor.onDidChange((change) => changes.push(change));
    entry.model.pushEditOperations(
      null,
      [
        {
          range: {
            startLineNumber: 1,
            startColumn: 1,
            endLineNumber: 1,
            endColumn: 1,
          },
          text: "x",
        },
      ],
      null,
    );
    expect(changes).toHaveLength(1);
    stop();
    entry.model.pushEditOperations(
      null,
      [
        {
          range: {
            startLineNumber: 1,
            startColumn: 1,
            endLineNumber: 1,
            endColumn: 1,
          },
          text: "y",
        },
      ],
      null,
    );
    expect(changes).toHaveLength(1);
  });

  it("forgets an editor's decorations once it is gone", () => {
    const entry = mount(registry, "src/a.ts", "one");
    const editor = port();
    editor.registerDecorationType("type-1", { backgroundColor: "red" });
    editor.setDecorations(
      entry.id,
      "type-1",
      [
        {
          range: {
            startLineNumber: 1,
            startColumn: 1,
            endLineNumber: 1,
            endColumn: 1,
          },
        },
      ],
      undefined,
    );
    entry.unregister();
    expect(editor.state().documents).toEqual([]);
    expect(editor.state().activeEditorId).toBeNull();
  });
});
