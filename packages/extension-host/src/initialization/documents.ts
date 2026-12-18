import { type UriComponents, uriKey } from "../uri.js";

/** A selection as the protocol carries it, in one-based editor coordinates. */
export interface SelectionData {
  readonly selectionStartLineNumber: number;
  readonly selectionStartColumn: number;
  readonly positionLineNumber: number;
  readonly positionColumn: number;
}

export interface RangeData {
  readonly startLineNumber: number;
  readonly startColumn: number;
  readonly endLineNumber: number;
  readonly endColumn: number;
}

export interface DocumentData {
  readonly uri: UriComponents;
  readonly lines: readonly string[];
  readonly eol: string;
  readonly versionId: number;
  readonly languageId: string;
  readonly isDirty: boolean;
  readonly encoding: string;
  readonly isReadonly?: boolean;
}

export interface TextEditorData {
  readonly id: string;
  readonly documentUri: UriComponents;
  readonly selections: readonly SelectionData[];
  readonly options: Readonly<Record<string, unknown>>;
  readonly visibleRanges: readonly RangeData[];
  readonly editorPosition?: number;
}

export interface DocumentsDeltaInput {
  readonly documents: readonly DocumentData[];
  readonly editors?: readonly TextEditorData[];
  readonly activeEditorId?: string | null;
}

/** What `$acceptDocumentsAndEditorsDelta` is handed for the opening state. */
export interface DocumentsAndEditorsDelta {
  readonly addedDocuments: readonly {
    readonly uri: UriComponents;
    readonly lines: readonly string[];
    readonly EOL: string;
    readonly versionId: number;
    readonly languageId: string;
    readonly isDirty: boolean;
    readonly encoding: string;
    readonly isReadonly: boolean;
  }[];
  readonly addedEditors: readonly {
    readonly id: string;
    readonly documentUri: UriComponents;
    readonly selections: readonly SelectionData[];
    readonly options: Readonly<Record<string, unknown>>;
    readonly visibleRanges: readonly RangeData[];
    readonly editorPosition?: number;
  }[];
  readonly newActiveEditor: string | null;
}

export function authorDocumentsDelta(
  input: DocumentsDeltaInput,
): DocumentsAndEditorsDelta {
  const documents = new Set(
    input.documents.map((document) => uriKey(document.uri)),
  );
  for (const editor of input.editors ?? []) {
    // The runtime refuses an editor whose document the delta does not carry.
    if (!documents.has(uriKey(editor.documentUri))) {
      throw new Error(
        `editor ${editor.id} refers to a document the delta does not carry`,
      );
    }
  }
  return {
    addedDocuments: input.documents.map((document) => ({
      uri: document.uri,
      lines: [...document.lines],
      EOL: document.eol,
      versionId: document.versionId,
      languageId: document.languageId,
      isDirty: document.isDirty,
      encoding: document.encoding,
      isReadonly: document.isReadonly ?? false,
    })),
    addedEditors: (input.editors ?? []).map((editor) => ({
      id: editor.id,
      documentUri: editor.documentUri,
      selections: [...editor.selections],
      options: editor.options,
      visibleRanges: [...editor.visibleRanges],
      editorPosition: editor.editorPosition,
    })),
    newActiveEditor: input.activeEditorId ?? null,
  };
}
