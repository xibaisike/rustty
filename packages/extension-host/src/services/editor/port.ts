import type { UriComponents } from "../../uri.js";

/**
 * What the host needs from ttyx's editor: the documents it holds, the editors
 * showing them, and the operations an extension can perform on both. The
 * shapes are Monaco's — one-based line numbers and columns, `IRange`,
 * `ISelection`, `IModelContentChangedEvent` — so an adapter can hand Monaco's
 * own objects through; the strings the protocol carries (`eol`, document
 * lines) are what the host reads off a snapshot.
 */

/** A range in one-based editor coordinates, as Monaco's `IRange`. */
export interface EditorRange {
  readonly startLineNumber: number;
  readonly startColumn: number;
  readonly endLineNumber: number;
  readonly endColumn: number;
}

/** A selection in one-based editor coordinates, as Monaco's `ISelection`. */
export interface EditorSelection extends EditorRange {
  readonly selectionStartLineNumber: number;
  readonly selectionStartColumn: number;
  readonly positionLineNumber: number;
  readonly positionColumn: number;
}

/** One change to a document, as Monaco's `IModelContentChange`. */
export interface EditorContentChange {
  readonly range: EditorRange;
  readonly rangeOffset: number;
  readonly rangeLength: number;
  readonly text: string;
}

/** What changed in a document, as Monaco's `IModelContentChangedEvent`. */
export interface EditorContentChangeEvent {
  readonly changes: readonly EditorContentChange[];
  /** `"\n"` or `"\r\n"`, which is what the protocol carries. */
  readonly eol: string;
  readonly versionId: number;
  readonly isUndoing: boolean;
  readonly isRedoing: boolean;
}

/** A document the editor holds, as of the moment the port was read. */
export interface EditorDocument {
  readonly uri: UriComponents;
  readonly languageId: string;
  readonly versionId: number;
  readonly eol: string;
  readonly isDirty: boolean;
  readonly isReadonly: boolean;
  readonly lines: readonly string[];
}

/** An editor showing a document, as of the moment the port was read. */
export interface EditorView {
  /** Stable for as long as the editor exists; the host reports it as the editor id. */
  readonly id: string;
  readonly document: UriComponents;
  /** The protocol's `ViewColumn`, or undefined when the editor has no column. */
  readonly viewColumn?: number;
  readonly selections: readonly EditorSelection[];
  readonly visibleRanges: readonly EditorRange[];
  /** The protocol's `ITextEditorConfiguration`. */
  readonly options: Readonly<Record<string, unknown>>;
}

export interface EditorState {
  readonly documents: readonly EditorDocument[];
  readonly editors: readonly EditorView[];
  readonly activeEditorId: string | null;
}

/** One edit an extension applied, in the protocol's shape. */
export interface EditorEdit {
  readonly range: EditorRange;
  readonly text: string;
  readonly forceMoveMarkers?: boolean;
}

export interface EditorApplyEditsOptions {
  /** The protocol's `EndOfLine`: 1 for LF, 2 for CRLF. */
  readonly setEndOfLine?: number;
  readonly undoStopBefore?: boolean;
  readonly undoStopAfter?: boolean;
}

/** The protocol's `ITextEditorShowOptions`. */
export interface EditorShowOptions {
  readonly position?: number;
  readonly preserveFocus?: boolean;
  readonly selection?: EditorRange;
  readonly pinned?: boolean;
}

export interface EditorOpenOptions {
  readonly encoding?: string;
}

/** What the editor reports between reads of its state. */
export type EditorChange =
  | {
      readonly kind: "content";
      readonly uri: UriComponents;
      readonly event: EditorContentChangeEvent;
      readonly isDirty: boolean;
    }
  | { readonly kind: "saved"; readonly uri: UriComponents }
  /** Documents, editors or the active editor may have changed. */
  | { readonly kind: "state" };

export interface EditorPort {
  /** The editor's current documents, editors and active editor. */
  state(): EditorState;
  /** Opens the document behind a URI, and answers with the URI it is known by. */
  openDocument(
    uri: UriComponents,
    options?: EditorOpenOptions,
  ): Promise<UriComponents>;
  /** Saves the document behind a URI; false when there was nothing to save. */
  saveDocument(uri: UriComponents): Promise<boolean>;
  /** Shows a document in an editor and answers with that editor's id. */
  showTextDocument(
    uri: UriComponents,
    options: EditorShowOptions,
  ): Promise<string | null>;
  showEditor(id: string, viewColumn: number | undefined): void;
  hideEditor(id: string): void;
  /** Applies edits to the editor's document; false when the version is stale. */
  applyEdits(
    id: string,
    versionId: number,
    edits: readonly EditorEdit[],
    options: EditorApplyEditsOptions,
  ): boolean;
  setSelections(id: string, selections: readonly EditorSelection[]): void;
  revealRange(id: string, range: EditorRange, revealType: number): void;
  setOptions(id: string, options: Readonly<Record<string, unknown>>): void;
  /** Replaces the decorations an editor carries under a decoration type,
   * with the options the type was registered with. */
  setDecorations(
    id: string,
    key: string,
    ranges: readonly unknown[],
    options: unknown,
  ): void;
  registerDecorationType(key: string, options: unknown): void;
  removeDecorationType(key: string): void;
  diffInformation(id: string): unknown;
  /** Subscribes to editor changes; the returned function unsubscribes. */
  onDidChange(listener: (change: EditorChange) => void): () => void;
}
