/**
 * The extension host's editor port over ttyx's Monaco editors (change
 * add-browser-extension-host, task 6.1). Every document the port reports is
 * one a mounted file editor holds; the port reads Monaco's own objects and
 * turns protocol calls into Monaco operations, so an extension edit lands in
 * the buffer the user sees and the editor's own events reach the host.
 *
 * Two things the port deliberately does not do: it never discards unsaved
 * edits to hide an editor, and it never hands an extension's hover markdown
 * the trusted or HTML-rendering flags.
 */

import type {
  EditorApplyEditsOptions,
  EditorChange,
  EditorContentChangeEvent,
  EditorDocument,
  EditorEdit,
  EditorOpenOptions,
  EditorPort,
  EditorRange,
  EditorSelection,
  EditorShowOptions,
  EditorState,
  EditorView,
  UriComponents,
} from "@ttyx/extension-host";
import type {
  IEditorDecorationsCollection,
  IEditorOptions,
  IMarkdownString,
  IModelDecorationOptions,
  IModelDeltaDecoration,
  ITextModelUpdateOptions,
} from "@ttyx/ui-kit/monaco";
import { DecorationStyles } from "./decorationStyles";
import type { EditorRegistry, RegisteredEditor } from "./editorRegistry";
import { documentUri, pathForDocumentUri } from "./workspaceUri";

/** What the port needs from the dock to show and hide an editor's tab. */
export interface EditorDock {
  /** Opens a path with its configured editor. */
  open(path: string): void;
  /** Brings a path's editor tab to the front. */
  show(path: string): void;
  /** Closes a path's editor tab. */
  hide(path: string): void;
}

export interface EditorPortOptions {
  readonly registry: EditorRegistry;
  /** The workspace folder URI the extension host was initialized with. */
  readonly root: UriComponents;
  readonly dock: EditorDock;
  /** How long to wait for a document's editor to mount. */
  readonly mountTimeoutMs?: number;
}

/** Protocol cursor styles, by the numbers the protocol carries. */
const CURSOR_STYLES: Readonly<Record<number, IEditorOptions["cursorStyle"]>> = {
  1: "line",
  2: "block",
  3: "underline",
  4: "line-thin",
  5: "block-outline",
  6: "underline-thin",
};

/** Protocol line-number modes, by the numbers the protocol carries. */
const LINE_NUMBERS: Readonly<Record<number, IEditorOptions["lineNumbers"]>> = {
  0: "off",
  1: "on",
  2: "relative",
  3: "interval",
};

const record = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === "object"
    ? (value as Record<string, unknown>)
    : {};

const isRange = (value: unknown): value is EditorRange => {
  const candidate = record(value);
  return (
    typeof candidate.startLineNumber === "number" &&
    typeof candidate.startColumn === "number" &&
    typeof candidate.endLineNumber === "number" &&
    typeof candidate.endColumn === "number"
  );
};

/** Hover markdown as plain text: the trusted and HTML flags are never kept. */
function hoverOf(value: unknown): IMarkdownString | IMarkdownString[] | null {
  const one = (entry: unknown): IMarkdownString | null => {
    if (typeof entry === "string") return { value: entry };
    const candidate = record(entry);
    return typeof candidate.value === "string"
      ? { value: candidate.value }
      : null;
  };
  if (Array.isArray(value)) {
    const messages = value.map(one).filter((entry) => entry !== null);
    return messages.length === 0 ? null : messages;
  }
  return one(value);
}

export function createEditorPort({
  registry,
  root,
  dock,
  mountTimeoutMs = 10000,
}: EditorPortOptions): EditorPort {
  const styles = new DecorationStyles();
  const types = new Map<string, unknown>();
  /** Decoration collections by editor id, then by decoration type key. */
  const collections = new Map<
    string,
    Map<string, IEditorDecorationsCollection>
  >();

  const pathOf = (uri: UriComponents): string => {
    const path = pathForDocumentUri(root, uri);
    if (path === null) {
      throw new Error(
        `no workspace document is named by ${uri.scheme}:${uri.path ?? ""}`,
      );
    }
    return path;
  };

  const documentOf = (entry: RegisteredEditor): EditorDocument => {
    const { editor, model, runtime } = entry.handle;
    return {
      uri: documentUri(root, entry.path),
      languageId: model.getLanguageId(),
      versionId: model.getVersionId(),
      eol: model.getEOL(),
      isDirty: entry.isDirty(),
      isReadonly:
        editor.getOption(runtime.editor.EditorOption.readOnly) === true,
      lines: model.getLinesContent(),
    };
  };

  const viewOf = (entry: RegisteredEditor): EditorView => {
    const { editor, model, runtime } = entry.handle;
    const modelOptions = model.getOptions();
    const lineNumbers = editor.getOption(
      runtime.editor.EditorOption.lineNumbers,
    ) as unknown as { renderType: number };
    return {
      id: entry.id,
      document: documentUri(root, entry.path),
      selections: editor.getSelections() ?? [],
      visibleRanges: editor.getVisibleRanges(),
      options: {
        tabSize: modelOptions.tabSize,
        indentSize: modelOptions.indentSize,
        insertSpaces: modelOptions.insertSpaces,
        cursorStyle: editor.getOption(
          runtime.editor.EditorOption.cursorStyle,
        ) as unknown as number,
        // The protocol has no custom line-number renderer; it reads as on.
        lineNumbers: lineNumbers.renderType === 4 ? 1 : lineNumbers.renderType,
      },
    };
  };

  const state = (): EditorState => {
    const documents: EditorDocument[] = [];
    const editors: EditorView[] = [];
    const seen = new Set<string>();
    for (const entry of registry.list()) {
      if (seen.has(entry.path)) continue;
      seen.add(entry.path);
      documents.push(documentOf(entry));
      editors.push(viewOf(entry));
    }
    const active = registry.activeId();
    return {
      documents,
      editors,
      activeEditorId:
        active !== null && editors.some((view) => view.id === active)
          ? active
          : null,
    };
  };

  const mount = async (path: string): Promise<RegisteredEditor> => {
    const existing = registry.forPath(path);
    if (existing) return existing;
    dock.open(path);
    return registry.waitFor(path, mountTimeoutMs);
  };

  /** Forgets the decoration collections of editors that are gone. */
  const pruneCollections = (): void => {
    for (const id of [...collections.keys()]) {
      if (registry.get(id) === null) collections.delete(id);
    }
  };

  const applyOptionsTo = (
    entry: RegisteredEditor,
    options: Readonly<Record<string, unknown>>,
  ): void => {
    const { editor, model } = entry.handle;
    const modelOptions: ITextModelUpdateOptions = {};
    if (typeof options.tabSize === "number")
      modelOptions.tabSize = options.tabSize;
    if (typeof options.indentSize === "number") {
      modelOptions.indentSize = options.indentSize;
    }
    if (typeof options.insertSpaces === "boolean") {
      modelOptions.insertSpaces = options.insertSpaces;
    }
    if (Object.keys(modelOptions).length > 0) model.updateOptions(modelOptions);

    const editorOptions: IEditorOptions = {};
    const cursorStyle = CURSOR_STYLES[options.cursorStyle as number];
    if (cursorStyle !== undefined) editorOptions.cursorStyle = cursorStyle;
    const lineNumbers = LINE_NUMBERS[options.lineNumbers as number];
    if (lineNumbers !== undefined) editorOptions.lineNumbers = lineNumbers;
    if (Object.keys(editorOptions).length > 0)
      editor.updateOptions(editorOptions);
  };

  const setDecorations = (
    id: string,
    key: string,
    ranges: readonly unknown[],
    options: unknown,
  ): void => {
    const entry = registry.get(id);
    if (!entry) return;
    const { editor, runtime } = entry.handle;
    const base = record(options ?? types.get(key));
    const decorations: IModelDeltaDecoration[] = [];
    for (const value of ranges) {
      const item = record(value);
      if (!isRange(item.range)) continue;
      const style = styles.styleFor({ ...base, ...record(item.renderOptions) });
      const decorationOptions: IModelDecorationOptions = {
        inlineClassName: style.inlineClassName || null,
        className: style.isWholeLine ? style.className || null : null,
        isWholeLine: style.isWholeLine,
        overviewRuler:
          style.overviewRulerColor === null
            ? null
            : {
                color: style.overviewRulerColor,
                position: runtime.editor.OverviewRulerLane.Center,
              },
        before: style.before,
        after: style.after,
        hoverMessage: hoverOf(item.hoverMessage),
      };
      decorations.push({ range: item.range, options: decorationOptions });
    }
    const perEditor = collections.get(id) ?? new Map();
    collections.set(id, perEditor);
    const existing = perEditor.get(key);
    if (!existing) {
      if (decorations.length === 0) return;
      perEditor.set(key, editor.createDecorationsCollection());
    }
    perEditor.get(key)?.set(decorations);
  };

  return {
    state,

    async openDocument(uri: UriComponents, _options?: EditorOpenOptions) {
      const path = pathOf(uri);
      await mount(path);
      return documentUri(root, path);
    },

    async saveDocument(uri: UriComponents) {
      const path = pathForDocumentUri(root, uri);
      const entry = path === null ? null : registry.forPath(path);
      if (!entry) return false;
      // The file editor that owns the document reports the save itself, so a
      // save the user started reaches the extension host the same way.
      return entry.save();
    },

    async showTextDocument(uri: UriComponents, options: EditorShowOptions) {
      const path = pathForDocumentUri(root, uri);
      if (path === null) return null;
      let entry: RegisteredEditor;
      try {
        entry = await mount(path);
      } catch {
        return null;
      }
      dock.show(path);
      const { editor } = entry.handle;
      if (options.selection) {
        editor.setSelection(options.selection);
        editor.revealRange(options.selection);
      }
      if (options.preserveFocus !== true) editor.focus();
      return entry.id;
    },

    showEditor(id: string, _viewColumn?: number) {
      const entry = registry.get(id);
      if (!entry) return;
      dock.show(entry.path);
      entry.handle.editor.focus();
    },

    hideEditor(id: string) {
      const entry = registry.get(id);
      if (!entry) return;
      // Closing a tab throws the buffer away, so an extension may only hide an
      // editor whose document has nothing unsaved.
      if (entry.isDirty()) return;
      dock.hide(entry.path);
    },

    applyEdits(
      id: string,
      versionId: number,
      edits: readonly EditorEdit[],
      options: EditorApplyEditsOptions,
    ) {
      const entry = registry.get(id);
      if (!entry) return false;
      const { model, runtime } = entry.handle;
      if (versionId >= 0 && versionId !== model.getVersionId()) return false;
      if (options.undoStopBefore === true) model.pushStackElement();
      if (edits.length > 0) {
        model.pushEditOperations(
          null,
          edits.map((edit) => ({
            range: edit.range,
            text: edit.text,
            forceMoveMarkers: edit.forceMoveMarkers === true,
          })),
          () => null,
        );
      }
      if (options.setEndOfLine === 1 || options.setEndOfLine === 2) {
        model.pushEOL(
          options.setEndOfLine === 2
            ? runtime.editor.EndOfLineSequence.CRLF
            : runtime.editor.EndOfLineSequence.LF,
        );
      }
      if (options.undoStopAfter === true) model.pushStackElement();
      return true;
    },

    setSelections(id: string, selections: readonly EditorSelection[]) {
      const entry = registry.get(id);
      // Monaco holds at least one selection; an empty list names no cursor.
      if (!entry || selections.length === 0) return;
      entry.handle.editor.setSelections(selections);
    },

    revealRange(id: string, range: EditorRange, revealType: number) {
      const entry = registry.get(id);
      if (!entry) return;
      const { editor } = entry.handle;
      if (revealType === 1) editor.revealRangeInCenter(range);
      else if (revealType === 2)
        editor.revealRangeInCenterIfOutsideViewport(range);
      else if (revealType === 3) editor.revealRangeAtTop(range);
      else editor.revealRange(range);
    },

    setOptions(id: string, options: Readonly<Record<string, unknown>>) {
      const entry = registry.get(id);
      if (entry) applyOptionsTo(entry, options);
    },

    setDecorations,

    registerDecorationType(key: string, options: unknown) {
      const previous = types.get(key);
      if (previous !== undefined) styles.release(previous);
      types.set(key, options);
      styles.retain(options);
    },

    removeDecorationType(key: string) {
      const options = types.get(key);
      if (options === undefined) return;
      types.delete(key);
      styles.release(options);
      for (const perEditor of collections.values()) {
        perEditor.get(key)?.set([]);
        perEditor.delete(key);
      }
    },

    diffInformation(_id: string) {
      // A standalone editor has no diff to report.
      return [];
    },

    onDidChange(listener: (change: EditorChange) => void) {
      return registry.onDidChange((change) => {
        if (change.kind === "state") {
          pruneCollections();
          listener({ kind: "state" });
          return;
        }
        const entry = registry.get(change.id);
        if (!entry) return;
        const uri = documentUri(root, entry.path);
        if (change.kind === "saved") {
          listener({ kind: "saved", uri });
          return;
        }
        listener({
          kind: "content",
          uri,
          event: change.event as EditorContentChangeEvent,
          isDirty: entry.isDirty(),
        });
      });
    },
  };
}
