// Structural mirror of the LSP API the app consumes from
// `@ttyx/ui-kit/monaco` (change add-lsp-editor-integration, tasks 4.1–4.4).
//
// The app depends only on these shapes so the session manager — and its unit
// tests over mock sockets — stay independent of the kit's monaco runtime. The
// shapes are pinned in the change's Lead brief and checked against the real
// export by `kitContract.ts` in this directory once the kit subpath ships; the
// app never re-implements the client behind them.

export interface LspDisposable {
  dispose(): void;
}

/** The three-method transport the kit's client runs JSON-RPC over. */
export interface LspTransport {
  send(message: unknown): void;
  onMessage(listener: (message: unknown) => void): LspDisposable;
  onClose(listener: () => void): LspDisposable;
}

export interface LspClientInfo {
  name: string;
  version?: string;
}

export interface LspInitializeOptions {
  /** `file://` URI of the workspace root the server reported. */
  rootUri: string;
  /** `file://` URIs of the workspace folders. */
  workspaceFolders?: readonly string[];
  /** The preset's catalog `initializationOptions`, forwarded verbatim. */
  initializationOptions?: unknown;
  clientInfo?: LspClientInfo;
}

export interface LspDocumentOptions {
  documentUri: string;
  languageId: string;
  text?: string;
}

export interface LspPosition {
  line: number;
  character: number;
}

export interface LspRange {
  start: LspPosition;
  end: LspPosition;
}

/** One node of the server's `textDocument/documentSymbol` tree. */
export interface LspDocumentSymbol {
  name: string;
  detail?: string;
  kind: number;
  range: LspRange;
  selectionRange: LspRange;
  children?: LspDocumentSymbol[];
}

/** A live document attached to a session's client. */
export interface LspDocumentBinding {
  /** The document's LSP URI; same-file navigation targets compare against it. */
  readonly documentUri: string;
  bind(runtime: unknown, editor: unknown, model: unknown): void;
  unbind(): void;
  readonly bound: boolean;
  notifySaved(): void;
  documentSymbols(): Promise<LspDocumentSymbol[]>;
  onCursorSymbolChange(
    listener: (path: readonly number[]) => void,
  ): LspDisposable;
  revealSymbol(path: readonly number[]): void;
  dispose(): void;
}

/** A server→client notification the kit client does not otherwise handle. */
export interface LspServerMessage {
  method: string;
  params: unknown;
}

/** The kit's JSON-RPC client, initialized once per session. */
export interface LspClient {
  /** Resolves with the server's `initialize` result. */
  readonly ready: Promise<void>;
  document(options: LspDocumentOptions): LspDocumentBinding;
  /** Observes notifications the client ignores (`window/logMessage`, …);
   * delivery stops on subscription or client disposal. */
  onServerMessage(listener: (message: LspServerMessage) => void): LspDisposable;
  /** Releases listeners/providers; does not close the transport. */
  dispose(): void;
}
