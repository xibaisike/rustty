import { type UriComponents, uriKey } from "../../uri.js";
import type { EditorDocument, EditorState, EditorView } from "./port.js";

/** A document as the host last reported it. */
export interface MirrorDocument {
  readonly uri: UriComponents;
  readonly key: string;
  languageId: string;
  versionId: number;
  eol: string;
  isDirty: boolean;
}

/** An editor as the host last reported it; its state is kept comparable. */
export interface MirrorEditor {
  readonly id: string;
  readonly documentKey: string;
  viewColumn: number | undefined;
  selections: string;
  visibleRanges: string;
  options: string;
}

export interface ChangedDocument {
  readonly document: EditorDocument;
  readonly languageChanged: boolean;
  readonly dirtyChanged: boolean;
}

export interface ChangedEditor {
  readonly editor: EditorView;
  readonly selectionsChanged: boolean;
  readonly visibleRangesChanged: boolean;
  readonly optionsChanged: boolean;
}

/** What the editor state changed since the host last reported it. */
export interface EditorDiff {
  readonly addedDocuments: readonly EditorDocument[];
  readonly removedDocuments: readonly UriComponents[];
  readonly addedEditors: readonly EditorView[];
  readonly removedEditors: readonly string[];
  readonly changedDocuments: readonly ChangedDocument[];
  readonly changedEditors: readonly ChangedEditor[];
  /** The active editor, when it changed; null means no editor is active. */
  readonly activeEditor: { readonly id: string | null } | null;
}

const comparable = (value: unknown): string => JSON.stringify(value) ?? "null";

/**
 * What the extension host has been told about the editor, so the host can tell
 * it what changed instead of resending it: the runtime refuses a document it
 * already holds, so an open document is reported once and its edits travel as
 * change events.
 */
export class EditorMirror {
  #documents = new Map<string, MirrorDocument>();
  #editors = new Map<string, MirrorEditor>();
  #activeEditorId: string | null = null;

  hasDocument(uri: UriComponents): boolean {
    return this.#documents.has(uriKey(uri));
  }

  document(uri: UriComponents): MirrorDocument | undefined {
    return this.#documents.get(uriKey(uri));
  }

  /** An edit reached the document outside a state read. */
  noteContent(
    uri: UriComponents,
    versionId: number,
    eol: string,
    isDirty: boolean,
  ): void {
    const document = this.#documents.get(uriKey(uri));
    if (!document) return;
    document.versionId = versionId;
    document.eol = eol;
    document.isDirty = isDirty;
  }

  noteSaved(uri: UriComponents): void {
    const document = this.#documents.get(uriKey(uri));
    if (document) document.isDirty = false;
  }

  apply(state: EditorState): EditorDiff {
    const documents = new Map<string, EditorDocument>();
    for (const document of state.documents) {
      documents.set(uriKey(document.uri), document);
    }
    const editors = new Map<string, EditorView>();
    for (const editor of state.editors) {
      // An editor whose document the editor does not hold cannot be reported:
      // the runtime refuses an editor for a document it has not been given.
      if (documents.has(uriKey(editor.document)))
        editors.set(editor.id, editor);
    }

    const addedDocuments: EditorDocument[] = [];
    const removedDocuments: UriComponents[] = [];
    const changedDocuments: ChangedDocument[] = [];
    for (const [key, document] of documents) {
      const known = this.#documents.get(key);
      if (!known) {
        addedDocuments.push(document);
        this.#documents.set(key, {
          uri: document.uri,
          key,
          languageId: document.languageId,
          versionId: document.versionId,
          eol: document.eol,
          isDirty: document.isDirty,
        });
        continue;
      }
      const languageChanged = known.languageId !== document.languageId;
      const dirtyChanged = known.isDirty !== document.isDirty;
      if (languageChanged || dirtyChanged) {
        changedDocuments.push({ document, languageChanged, dirtyChanged });
      }
      known.languageId = document.languageId;
      known.versionId = document.versionId;
      known.eol = document.eol;
      known.isDirty = document.isDirty;
    }
    for (const [key, known] of [...this.#documents]) {
      if (documents.has(key)) continue;
      removedDocuments.push(known.uri);
      this.#documents.delete(key);
    }

    const addedEditors: EditorView[] = [];
    const removedEditors: string[] = [];
    const changedEditors: ChangedEditor[] = [];
    for (const [id, editor] of editors) {
      const documentKey = uriKey(editor.document);
      const selections = comparable(editor.selections);
      const visibleRanges = comparable(editor.visibleRanges);
      const options = comparable(editor.options);
      const known = this.#editors.get(id);
      if (!known || known.documentKey !== documentKey) {
        if (known) removedEditors.push(id);
        addedEditors.push(editor);
        this.#editors.set(id, {
          id,
          documentKey,
          viewColumn: editor.viewColumn,
          selections,
          visibleRanges,
          options,
        });
        continue;
      }
      const selectionsChanged = known.selections !== selections;
      const visibleRangesChanged = known.visibleRanges !== visibleRanges;
      const optionsChanged = known.options !== options;
      if (selectionsChanged || visibleRangesChanged || optionsChanged) {
        changedEditors.push({
          editor,
          selectionsChanged,
          visibleRangesChanged,
          optionsChanged,
        });
      }
      known.viewColumn = editor.viewColumn;
      known.selections = selections;
      known.visibleRanges = visibleRanges;
      known.options = options;
    }
    for (const [id, known] of [...this.#editors]) {
      const editor = editors.get(id);
      if (editor && known.documentKey === uriKey(editor.document)) continue;
      if (!removedEditors.includes(id)) removedEditors.push(id);
      this.#editors.delete(id);
    }

    const activeEditorId = state.activeEditorId;
    // The runtime refuses an active editor it has not been given, so an id the
    // state does not carry is not reported.
    const activeKnown =
      activeEditorId === null || this.#editors.has(activeEditorId);
    const activeEditor =
      activeKnown && activeEditorId !== this.#activeEditorId
        ? { id: activeEditorId }
        : null;
    if (activeKnown) this.#activeEditorId = activeEditorId;

    return {
      addedDocuments,
      removedDocuments,
      addedEditors,
      removedEditors,
      changedDocuments,
      changedEditors,
      activeEditor,
    };
  }
}
