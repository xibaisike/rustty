import type {
  EditorApplyEditsOptions,
  EditorChange,
  EditorContentChange,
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
} from "../../src/services/editor/port.js";
import { type UriComponents, uriKey } from "../../src/uri.js";

interface FakeDocument {
  uri: UriComponents;
  languageId: string;
  text: string;
  eol: string;
  versionId: number;
  isDirty: boolean;
  isReadonly: boolean;
}

interface FakeEditor {
  id: string;
  document: UriComponents;
  viewColumn: number | undefined;
  selections: EditorSelection[];
  visibleRanges: EditorRange[];
  options: Record<string, unknown>;
}

export interface FakeDocumentInput {
  uri: UriComponents;
  text?: string;
  languageId?: string;
  eol?: string;
  versionId?: number;
  isDirty?: boolean;
  isReadonly?: boolean;
}

/** A file URI, as the host mints one for a workspace path. */
export const fileUri = (path: string): UriComponents => ({
  $mid: 1,
  scheme: "file",
  authority: "",
  path,
  query: "",
  fragment: "",
});

function offsetAt(
  text: string,
  eol: string,
  lineNumber: number,
  column: number,
): number {
  let offset = 0;
  for (let line = 1; line < lineNumber; line++) {
    const next = text.indexOf(eol, offset);
    if (next === -1) return text.length;
    offset = next + eol.length;
  }
  return Math.min(offset + column - 1, text.length);
}

/** An editor port over documents and editors held in memory. */
export class FakeEditorPort implements EditorPort {
  readonly documents = new Map<string, FakeDocument>();
  readonly editors = new Map<string, FakeEditor>();
  activeEditorId: string | null = null;
  readonly decorationTypes = new Map<string, unknown>();
  readonly decorations = new Map<
    string,
    { ranges: readonly unknown[]; options: unknown }
  >();
  readonly revealed: { id: string; range: EditorRange; revealType: number }[] =
    [];

  #listeners: ((change: EditorChange) => void)[] = [];
  #nextEditorId = 0;

  addDocument(input: FakeDocumentInput): void {
    this.documents.set(uriKey(input.uri), {
      uri: input.uri,
      text: input.text ?? "",
      languageId: input.languageId ?? "plaintext",
      eol: input.eol ?? "\n",
      versionId: input.versionId ?? 1,
      isDirty: input.isDirty ?? false,
      isReadonly: input.isReadonly ?? false,
    });
  }

  addEditor(
    id: string,
    document: UriComponents,
    {
      viewColumn = 1,
      selections = [],
      visibleRanges = [],
      options = {},
    }: {
      viewColumn?: number;
      selections?: EditorSelection[];
      visibleRanges?: EditorRange[];
      options?: Record<string, unknown>;
    } = {},
  ): void {
    this.editors.set(id, {
      id,
      document,
      viewColumn,
      selections,
      visibleRanges,
      options,
    });
  }

  textOf(uri: UriComponents): string {
    return this.documents.get(uriKey(uri))?.text ?? "";
  }

  versionOf(uri: UriComponents): number {
    return this.documents.get(uriKey(uri))?.versionId ?? 0;
  }

  /** An edit the user made, reported the way the editor reports one. */
  userEdit(uri: UriComponents, change: EditorContentChange): void {
    this.#applyEdits(uri, [change]);
  }

  userSelect(id: string, selections: EditorSelection[]): void {
    const editor = this.editors.get(id);
    if (!editor) return;
    editor.selections = selections;
    this.#emit({ kind: "state" });
  }

  state(): EditorState {
    const documents: EditorDocument[] = [...this.documents.values()].map(
      (document) => ({
        uri: document.uri,
        languageId: document.languageId,
        versionId: document.versionId,
        eol: document.eol,
        isDirty: document.isDirty,
        isReadonly: document.isReadonly,
        lines: document.text.split(document.eol),
      }),
    );
    const editors: EditorView[] = [...this.editors.values()].map((editor) => ({
      id: editor.id,
      document: editor.document,
      viewColumn: editor.viewColumn,
      selections: editor.selections,
      visibleRanges: editor.visibleRanges,
      options: editor.options,
    }));
    return { documents, editors, activeEditorId: this.activeEditorId };
  }

  async openDocument(
    uri: UriComponents,
    _options?: EditorOpenOptions,
  ): Promise<UriComponents> {
    if (!this.documents.has(uriKey(uri))) this.addDocument({ uri });
    // Opening a document mounts an editor for it, the way the app's port
    // opens a tab and waits for the editor to mount.
    if (
      ![...this.editors.values()].some(
        (editor) => uriKey(editor.document) === uriKey(uri),
      )
    ) {
      const id = `editor-${++this.#nextEditorId}`;
      this.addEditor(id, uri);
      this.#emit({ kind: "state" });
    }
    return uri;
  }

  async saveDocument(uri: UriComponents): Promise<boolean> {
    const document = this.documents.get(uriKey(uri));
    if (!document) return false;
    document.isDirty = false;
    this.#emit({ kind: "saved", uri: document.uri });
    return true;
  }

  async showTextDocument(
    uri: UriComponents,
    _options: EditorShowOptions,
  ): Promise<string | null> {
    if (!this.documents.has(uriKey(uri))) this.addDocument({ uri });
    const id = `editor-${++this.#nextEditorId}`;
    this.addEditor(id, uri);
    this.activeEditorId = id;
    this.#emit({ kind: "state" });
    return id;
  }

  showEditor(id: string, viewColumn: number | undefined): void {
    const editor = this.editors.get(id);
    if (!editor) return;
    editor.viewColumn = viewColumn;
    this.activeEditorId = id;
    this.#emit({ kind: "state" });
  }

  hideEditor(id: string): void {
    if (!this.editors.delete(id)) return;
    if (this.activeEditorId === id) this.activeEditorId = null;
    this.#emit({ kind: "state" });
  }

  applyEdits(
    id: string,
    versionId: number,
    edits: readonly EditorEdit[],
    _options: EditorApplyEditsOptions,
  ): boolean {
    const editor = this.editors.get(id);
    const document = editor
      ? this.documents.get(uriKey(editor.document))
      : undefined;
    if (!document) return false;
    // A version the call does not carry matches any document.
    if (versionId >= 0 && versionId !== document.versionId) return false;
    this.#applyEdits(
      document.uri,
      edits.map((edit) => ({
        range: edit.range,
        rangeOffset: offsetAt(
          document.text,
          document.eol,
          edit.range.startLineNumber,
          edit.range.startColumn,
        ),
        rangeLength:
          offsetAt(
            document.text,
            document.eol,
            edit.range.endLineNumber,
            edit.range.endColumn,
          ) -
          offsetAt(
            document.text,
            document.eol,
            edit.range.startLineNumber,
            edit.range.startColumn,
          ),
        text: edit.text,
      })),
    );
    return true;
  }

  setSelections(id: string, selections: readonly EditorSelection[]): void {
    const editor = this.editors.get(id);
    if (!editor) return;
    editor.selections = [...selections];
    this.#emit({ kind: "state" });
  }

  revealRange(id: string, range: EditorRange, revealType: number): void {
    const editor = this.editors.get(id);
    if (!editor) return;
    this.revealed.push({ id, range, revealType });
    editor.visibleRanges = [range];
    this.#emit({ kind: "state" });
  }

  setOptions(id: string, options: Readonly<Record<string, unknown>>): void {
    const editor = this.editors.get(id);
    if (!editor) return;
    editor.options = { ...editor.options, ...options };
    this.#emit({ kind: "state" });
  }

  setDecorations(
    id: string,
    key: string,
    ranges: readonly unknown[],
    options: unknown,
  ): void {
    this.decorations.set(`${id}:${key}`, { ranges, options });
  }

  registerDecorationType(key: string, options: unknown): void {
    this.decorationTypes.set(key, options);
  }

  removeDecorationType(key: string): void {
    this.decorationTypes.delete(key);
  }

  diffInformation(_id: string): unknown {
    return [];
  }

  onDidChange(listener: (change: EditorChange) => void): () => void {
    this.#listeners.push(listener);
    return () => {
      this.#listeners = this.#listeners.filter((entry) => entry !== listener);
    };
  }

  #applyEdits(uri: UriComponents, changes: EditorContentChange[]): void {
    const document = this.documents.get(uriKey(uri));
    if (!document) return;
    const applied: EditorContentChange[] = [];
    // Later ranges first, so an earlier offset stays valid while applying.
    for (const change of [...changes].sort(
      (left, right) => right.rangeOffset - left.rangeOffset,
    )) {
      document.text =
        document.text.slice(0, change.rangeOffset) +
        change.text +
        document.text.slice(change.rangeOffset + change.rangeLength);
      applied.unshift(change);
    }
    document.versionId += 1;
    document.isDirty = true;
    const event: EditorContentChangeEvent = {
      changes: applied,
      eol: document.eol,
      versionId: document.versionId,
      isUndoing: false,
      isRedoing: false,
    };
    this.#emit({
      kind: "content",
      uri: document.uri,
      event,
      isDirty: document.isDirty,
    });
  }

  #emit(change: EditorChange): void {
    for (const listener of [...this.#listeners]) listener(change);
  }
}
