// Public and internal shapes of the kit's transport-agnostic LSP client.
// The public half of this file is the pinned API of the `lsp` submodule (see
// openspec/changes/add-lsp-editor-integration/specs/ui-kit/spec.md): the app
// implements `LspTransport` over a WebSocket and names documents on a shared
// `LspClient`; nothing here knows about files, sockets, or ttyd.
//
// The internal half (`Lsp*` wire shapes) is a hand-written minimal subset of
// the LSP v1 feature set. It exists so the provider bridge can convert
// protocol payloads into monaco shapes without an npm dependency on
// `vscode-languageserver-protocol`.

import type { MonacoRuntime } from "../loader";
import type { IStandaloneCodeEditor, ITextModel } from "../monaco-runtime";

/** Minimal disposable; matches monaco's `IDisposable` structurally. */
export interface LspDisposable {
  dispose(): void;
}

/**
 * Three-method transport the app implements over its own socket/channel.
 * Messages are parsed JSON-RPC values (objects), not strings.
 */
export interface LspTransport {
  send(message: unknown): void;
  onMessage(listener: (message: unknown) => void): LspDisposable;
  onClose(listener: () => void): LspDisposable;
}

/** A server→client notification the client does not otherwise handle, as
 * `LspClient.onServerMessage` delivers it (`window/logMessage`, …). */
export interface LspServerMessage {
  method: string;
  params: unknown;
}

/** Options of the one session-level `initialize` exchange. */
export interface LspInitializeOptions {
  rootUri: string;
  workspaceFolders?: readonly string[];
  initializationOptions?: unknown;
  clientInfo?: { name: string; version?: string };
}

/** Options naming one document riding on a session. */
export interface LspDocumentOptions {
  documentUri: string;
  /** LSP language id (`typescriptreact`, `shellscript`, ...); may differ
   * from the monaco language id the model was created with. */
  languageId: string;
  /** Initial text; defaults to the bound model's value. */
  text?: string;
}

/** Zero-based LSP position. */
export interface LspPosition {
  line: number;
  character: number;
}

export interface LspRange {
  start: LspPosition;
  end: LspPosition;
}

/** Symbol tree node as returned by `documentSymbols()` (normalized: flat
 * `SymbolInformation` answers become a one-level list). */
export interface LspDocumentSymbol {
  name: string;
  detail?: string;
  /** LSP `SymbolKind`. */
  kind: number;
  range: LspRange;
  selectionRange: LspRange;
  children?: LspDocumentSymbol[];
}

/** One document riding on a session-level client. */
export interface LspDocumentBinding {
  /** The document's LSP URI; the navigation seam recognizes same-file
   * locations by comparing against it. */
  readonly documentUri: string;
  /** Register monaco providers for this document against the given runtime,
   * send didOpen, start incremental sync. No-op if already bound. */
  bind(
    runtime: MonacoRuntime,
    editor: IStandaloneCodeEditor,
    model: ITextModel,
  ): void;
  /** Dispose providers, clear the model's markers, send didClose. Idempotent. */
  unbind(): void;
  readonly bound: boolean;
  /** textDocument/didSave notification. */
  notifySaved(): void;
  /** textDocument/documentSymbol; resolves after initialize and didOpen. */
  documentSymbols(): Promise<LspDocumentSymbol[]>;
  /** Cursor-enclosing symbol trail as index paths into the documentSymbols()
   * tree (root-first). Fires when the trail changes; returns a disposer. */
  onCursorSymbolChange(
    listener: (path: readonly number[]) => void,
  ): LspDisposable;
  /** Reveal+focus the symbol addressed by an index path from documentSymbols(). */
  revealSymbol(path: readonly number[]): void;
  /** Release everything this binding holds. Idempotent. */
  dispose(): void;
}

// ---------------------------------------------------------------------------
// Internal protocol shapes (not re-exported from the public subpath).
// ---------------------------------------------------------------------------

export interface LspErrorObject {
  code: number;
  message: string;
  data?: unknown;
}

export interface LspResponseMessage {
  jsonrpc: "2.0";
  id: number;
  result?: unknown;
  error?: LspErrorObject;
}

export interface LspDiagnostic {
  range: LspRange;
  severity?: number;
  code?: string | number;
  source?: string;
  message: string;
  relatedInformation?: unknown[];
  tags?: readonly number[];
}

export interface LspMarkupContent {
  kind: string;
  value: string;
}

export interface LspCompletionItem {
  label: string | { label: string };
  kind?: number;
  detail?: string;
  documentation?: string | LspMarkupContent;
  sortText?: string;
  filterText?: string;
  preselect?: boolean;
  insertText?: string;
  insertTextFormat?: number;
  range?: LspRange;
  textEdit?: LspTextEdit | LspInsertReplaceEdit;
  additionalTextEdits?: LspTextEdit[];
  commitCharacters?: string[];
  deprecated?: boolean;
  tags?: readonly number[];
  data?: unknown;
}

export interface LspCompletionList {
  isIncomplete?: boolean;
  items?: LspCompletionItem[];
}

export interface LspTextEdit {
  range: LspRange;
  newText: string;
}

export interface LspInsertReplaceEdit {
  newText: string;
  insert: LspRange;
  replace: LspRange;
}

export interface LspHover {
  contents: unknown;
  range?: LspRange;
}

export interface LspParameterInformation {
  label: string | [number, number];
  documentation?: string | LspMarkupContent;
}

export interface LspSignatureInformation {
  label: string;
  documentation?: string | LspMarkupContent;
  parameters?: LspParameterInformation[];
  activeParameter?: number;
}

export interface LspSignatureHelp {
  signatures: LspSignatureInformation[];
  activeSignature?: number;
  activeParameter?: number;
}

export interface LspLocation {
  uri: string;
  range: LspRange;
}

export interface LspLocationLink {
  targetUri: string;
  targetRange: LspRange;
  targetSelectionRange?: LspRange;
  originSelectionRange?: LspRange;
}

/** Raw `documentSymbol` answer: hierarchical symbols, flat `SymbolInformation`
 * entries, or a mixture the normalizer reconciles. */
export interface LspRawDocumentSymbol {
  name?: unknown;
  detail?: unknown;
  kind?: unknown;
  range?: unknown;
  selectionRange?: unknown;
  location?: unknown;
  children?: unknown;
}
