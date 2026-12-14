// Session-level LSP client and per-document bindings.
//
// One `LspClient` rides on the app's transport (a WebSocket in production) and
// owns the initialize handshake, the server→client request shim, diagnostics
// dispatch, incremental document sync, and the monaco provider bridge for each
// bound document. The kit never fetches, spawns, or persists anything: the app
// creates documents, hands bindings to editors, and owns the transport.
//
// Lifecycle guarantees relied on by the app (session manager publishes a null
// binding on exit while teardown can run in either order):
//   - `unbind()`/`dispose()` are idempotent and safe after each other,
//   - `bind()` after `unbind()` (non-disposed) re-opens the document,
//   - everything is a no-op once disposed, and never throws into app code,
//   - `LspClient.dispose()` disposes bindings but never closes the transport.

import type { MonacoRuntime } from "../loader";
import type {
  IModelContentChangeEvent,
  IStandaloneCodeEditor,
  ITextModel,
} from "../monaco-runtime";
import { JsonRpcConnection } from "./jsonrpc";
import { registerImportLinkProvider } from "./links";
import { acquireSemanticMute } from "./mute";
import {
  normalizeDocumentSymbols,
  registerLspProviders,
  toLspRange,
  toMonacoMarkers,
} from "./providers";
import type {
  LspDiagnostic,
  LspDisposable,
  LspDocumentBinding,
  LspDocumentOptions,
  LspDocumentSymbol,
  LspInitializeOptions,
  LspPosition,
  LspServerMessage,
  LspTransport,
} from "./types";

const CLIENT_CAPABILITIES = {
  workspace: {
    configuration: true,
    workspaceFolders: true,
  },
  textDocument: {
    synchronization: { dynamicRegistration: false },
    publishDiagnostics: { relatedInformation: true },
    completion: {
      dynamicRegistration: false,
      contextSupport: true,
      completionItem: {
        snippetSupport: false,
        documentationFormat: ["markdown", "plaintext"],
        insertReplaceSupport: true,
        resolveSupport: {
          properties: ["documentation", "detail", "additionalTextEdits"],
        },
      },
    },
    hover: { contentFormat: ["markdown", "plaintext"] },
    signatureHelp: {
      signatureInformation: {
        documentationFormat: ["markdown", "plaintext"],
        parameterInformation: { labelOffsetSupport: false },
      },
    },
    definition: { linkSupport: true },
    references: {},
    formatting: {},
    documentSymbol: { hierarchicalDocumentSymbolSupport: true },
  },
} as const;

const SHIMMED_NULL_REQUESTS = [
  "window/workDoneProgress/create",
  "client/registerCapability",
  "client/unregisterCapability",
  "window/showMessageRequest",
] as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/** Human-readable name for a workspace folder URI (`file:///a/proj` → `proj`). */
function lastPathSegment(uri: string): string {
  const withoutSuffix = uri.split(/[?#]/, 1)[0] ?? uri;
  const segments = withoutSuffix.split("/").filter(Boolean);
  const last = segments[segments.length - 1];
  if (!last) return uri;
  try {
    return decodeURIComponent(last);
  } catch {
    return last;
  }
}

function comparePositions(a: LspPosition, b: LspPosition): number {
  if (a.line !== b.line) return a.line - b.line;
  return a.character - b.character;
}

function rangeContains(
  range: { start: LspPosition; end: LspPosition },
  position: LspPosition,
): boolean {
  return (
    comparePositions(range.start, position) <= 0 &&
    comparePositions(position, range.end) <= 0
  );
}

/** Index path of the cursor-enclosing symbol (root first), or [] outside. */
function cursorSymbolPath(
  symbols: readonly LspDocumentSymbol[],
  position: LspPosition,
): number[] {
  const path: number[] = [];
  let level: readonly LspDocumentSymbol[] = symbols;
  for (;;) {
    let match = -1;
    for (let index = level.length - 1; index >= 0; index -= 1) {
      if (rangeContains(level[index].range, position)) {
        match = index;
        break;
      }
    }
    if (match < 0) break;
    path.push(match);
    const children: readonly LspDocumentSymbol[] = level[match].children ?? [];
    if (children.length === 0) break;
    level = children;
  }
  return path;
}

function symbolAtPath(
  symbols: readonly LspDocumentSymbol[] | null,
  path: readonly number[],
): LspDocumentSymbol | null {
  let level: readonly LspDocumentSymbol[] | undefined = symbols ?? [];
  let current: LspDocumentSymbol | null = null;
  for (const index of path) {
    const next: LspDocumentSymbol | undefined = level?.[index];
    if (!next) return null;
    current = next;
    level = next.children;
  }
  return current;
}

function samePath(a: readonly number[], b: readonly number[]): boolean {
  if (a.length !== b.length) return false;
  return a.every((value, index) => value === b[index]);
}

type ContentChange =
  | { text: string }
  | {
      range: {
        start: { line: number; character: number };
        end: { line: number; character: number };
      };
      text: string;
    };

function contentChanges(
  event: IModelContentChangeEvent,
  model: ITextModel,
): ContentChange[] {
  const changes = event.changes;
  const incremental =
    !event.isFlush &&
    Array.isArray(changes) &&
    changes.length > 0 &&
    changes.every((change) => change.range && typeof change.text === "string");
  if (!incremental || !changes) {
    return [{ text: model.getValue() }];
  }
  return changes.map((change) => ({
    range: toLspRange(change.range),
    text: change.text,
  }));
}

/** Internal view of the client a binding may use. */
interface DocumentClient {
  request(method: string, params: unknown): Promise<unknown>;
  notify(method: string, params: unknown): void;
  whenReady(): Promise<boolean>;
  forget(binding: LspDocumentBindingImpl): void;
}

interface BoundState {
  runtime: MonacoRuntime;
  editor: IStandaloneCodeEditor;
  model: ITextModel;
}

class LspDocumentBindingImpl implements LspDocumentBinding {
  private state: BoundState | null = null;
  private disposed = false;
  private generation = 0;
  private opened = false;
  private version = 0;
  private savedPending = false;
  private diagnostics: LspDiagnostic[] | null = null;
  private providerSubscriptions: LspDisposable[] = [];
  private muteHandle: LspDisposable | null = null;
  private contentSubscription: LspDisposable | null = null;
  private cursorSubscription: LspDisposable | null = null;
  private symbols: LspDocumentSymbol[] | null = null;
  private symbolsDirty = true;
  private symbolsRequest: Promise<LspDocumentSymbol[]> | null = null;
  private cursorPath: readonly number[] = [];
  private readonly cursorListeners = new Set<
    (path: readonly number[]) => void
  >();

  constructor(
    private readonly client: DocumentClient,
    private readonly options: LspDocumentOptions,
  ) {}

  get bound(): boolean {
    return this.state !== null;
  }

  get documentUri(): string {
    return this.options.documentUri;
  }

  bind(
    runtime: MonacoRuntime,
    editor: IStandaloneCodeEditor,
    model: ITextModel,
  ): void {
    if (this.disposed || this.state !== null) return;
    this.state = { runtime, editor, model };
    const isActive = () => !this.disposed && this.state !== null;
    const providerContext = {
      runtime,
      model,
      documentUri: this.options.documentUri,
      isActive,
      request: (method: string, params: unknown) =>
        this.client.request(method, params),
      onSymbols: (symbols: LspDocumentSymbol[]) => this.cacheSymbols(symbols),
    };
    this.providerSubscriptions = [
      ...registerLspProviders(providerContext),
      registerImportLinkProvider(providerContext),
    ];
    this.muteHandle = acquireSemanticMute(runtime, model.getLanguageId());
    this.contentSubscription = model.onDidChangeContent((event) =>
      this.handleContentChange(event),
    );
    this.cursorSubscription = editor.onDidChangeCursorPosition(() =>
      this.handleCursorChange(),
    );
    if (this.diagnostics) this.applyDiagnostics(this.diagnostics);
    const generation = this.generation + 1;
    this.generation = generation;
    void this.client.whenReady().then((ready) => {
      if (
        !ready ||
        this.disposed ||
        this.state === null ||
        generation !== this.generation
      ) {
        return;
      }
      this.openDocument();
    });
  }

  unbind(): void {
    this.teardown();
  }

  notifySaved(): void {
    if (this.disposed) return;
    if (this.opened) {
      this.sendSaved();
      return;
    }
    if (this.state !== null) this.savedPending = true;
  }

  async documentSymbols(): Promise<LspDocumentSymbol[]> {
    if (this.disposed) return [];
    const ready = await this.client.whenReady();
    if (!ready || this.disposed || !this.opened) {
      return this.symbols ?? [];
    }
    try {
      return await this.requestSymbols();
    } catch {
      return this.symbols ?? [];
    }
  }

  onCursorSymbolChange(
    listener: (path: readonly number[]) => void,
  ): LspDisposable {
    if (this.disposed) return { dispose: () => {} };
    this.cursorListeners.add(listener);
    if (this.state !== null) {
      this.refreshSymbolsIfDirty();
      this.emitCursorPath();
    }
    return {
      dispose: () => {
        this.cursorListeners.delete(listener);
      },
    };
  }

  revealSymbol(path: readonly number[]): void {
    if (this.disposed) return;
    const reveal = () => {
      const state = this.state;
      const symbol = symbolAtPath(this.symbols, path);
      if (!state || !symbol) return;
      const start = symbol.selectionRange.start;
      const position = new state.runtime.Position(
        start.line + 1,
        start.character + 1,
      );
      state.editor.setPosition(position);
      state.editor.revealPositionInCenter(position);
      state.editor.focus();
    };
    if (this.symbols === null || this.symbolsDirty) {
      void this.requestSymbols()
        .then(() => reveal())
        .catch(() => {});
      return;
    }
    reveal();
  }

  dispose(): void {
    if (this.disposed) return;
    this.unbind();
    this.disposed = true;
    this.cursorListeners.clear();
    this.client.forget(this);
  }

  /** Client dispatch for `textDocument/publishDiagnostics`. */
  receiveDiagnostics(diagnostics: LspDiagnostic[]): void {
    if (this.disposed) return;
    this.diagnostics = diagnostics;
    if (this.state !== null) this.applyDiagnostics(diagnostics);
  }

  private openDocument(): void {
    const state = this.state;
    if (!state || this.opened) return;
    const initial =
      this.version === 0 && this.options.text !== undefined
        ? this.options.text
        : state.model.getValue();
    this.version += 1;
    this.client.notify("textDocument/didOpen", {
      textDocument: {
        uri: this.options.documentUri,
        languageId: this.options.languageId,
        version: this.version,
        text: initial,
      },
    });
    this.opened = true;
    if (this.diagnostics) this.applyDiagnostics(this.diagnostics);
    if (this.savedPending) {
      this.savedPending = false;
      this.sendSaved();
    }
    this.refreshSymbolsIfDirty();
  }

  private sendSaved(): void {
    this.client.notify("textDocument/didSave", {
      textDocument: { uri: this.options.documentUri },
    });
  }

  private handleContentChange(event: IModelContentChangeEvent): void {
    const state = this.state;
    if (this.disposed || !this.opened || !state) return;
    this.version += 1;
    this.client.notify("textDocument/didChange", {
      textDocument: {
        uri: this.options.documentUri,
        version: this.version,
      },
      contentChanges: contentChanges(event, state.model),
    });
    this.symbolsDirty = true;
  }

  private handleCursorChange(): void {
    if (this.disposed || !this.state) return;
    this.refreshSymbolsIfDirty();
    this.emitCursorPath();
  }

  private cacheSymbols(symbols: LspDocumentSymbol[]): void {
    if (this.disposed) return;
    this.symbols = symbols;
    this.symbolsDirty = false;
    this.emitCursorPath();
  }

  private refreshSymbolsIfDirty(): void {
    if (this.disposed || !this.symbolsDirty || !this.opened) return;
    if (this.symbolsRequest) return;
    void this.requestSymbols().catch(() => {
      // A server without documentSymbol support must not be retried on every
      // cursor move; the next edit marks the cache dirty again.
      this.symbolsDirty = false;
    });
  }

  private requestSymbols(): Promise<LspDocumentSymbol[]> {
    if (this.disposed || !this.opened || this.state === null) {
      return Promise.resolve(this.symbols ?? []);
    }
    if (this.symbolsRequest) return this.symbolsRequest;
    const request = this.client
      .request("textDocument/documentSymbol", {
        textDocument: { uri: this.options.documentUri },
      })
      .then((result) => {
        const symbols = normalizeDocumentSymbols(result);
        if (!this.disposed && this.opened) this.cacheSymbols(symbols);
        return symbols;
      })
      .finally(() => {
        if (this.symbolsRequest === request) this.symbolsRequest = null;
      });
    this.symbolsRequest = request;
    return request;
  }

  private emitCursorPath(): void {
    if (this.disposed) return;
    const state = this.state;
    const position = state?.editor.getPosition();
    const path = position
      ? cursorSymbolPath(this.symbols ?? [], {
          line: position.lineNumber - 1,
          character: position.column - 1,
        })
      : [];
    this.setCursorPath(path);
  }

  private setCursorPath(path: readonly number[]): void {
    if (samePath(this.cursorPath, path)) return;
    this.cursorPath = [...path];
    for (const listener of [...this.cursorListeners]) {
      try {
        listener(this.cursorPath);
      } catch {
        // A throwing subscriber must not stop the others.
      }
    }
  }

  private applyDiagnostics(diagnostics: LspDiagnostic[]): void {
    const state = this.state;
    if (!state) return;
    state.runtime.editor.setModelMarkers(
      state.model,
      "lsp",
      toMonacoMarkers(state.runtime, diagnostics),
    );
  }

  private teardown(): void {
    if (this.disposed) return;
    this.generation += 1;
    const state = this.state;
    for (const subscription of this.providerSubscriptions)
      subscription.dispose();
    this.providerSubscriptions = [];
    this.muteHandle?.dispose();
    this.muteHandle = null;
    this.contentSubscription?.dispose();
    this.contentSubscription = null;
    this.cursorSubscription?.dispose();
    this.cursorSubscription = null;
    if (this.opened) {
      this.opened = false;
      this.client.notify("textDocument/didClose", {
        textDocument: { uri: this.options.documentUri },
      });
    }
    if (state) {
      state.runtime.editor.setModelMarkers(state.model, "lsp", []);
    }
    this.state = null;
    this.diagnostics = null;
    this.savedPending = false;
    this.symbols = null;
    this.symbolsDirty = true;
    this.symbolsRequest = null;
    this.setCursorPath([]);
  }
}

/** One client per transport/session; documents share it. */
export class LspClient {
  /** Resolves once the server answered `initialize` and `initialized` was
   * sent. Rejects if the handshake fails or the transport closes first. */
  readonly ready: Promise<void>;

  private readonly connection: JsonRpcConnection;
  private readonly documents = new Map<string, LspDocumentBindingImpl>();
  private readonly serverMessageListeners = new Set<
    (message: LspServerMessage) => void
  >();
  private serverMessageSubscription: LspDisposable | null = null;
  private disposed = false;

  constructor(
    transport: LspTransport,
    private readonly options: LspInitializeOptions,
  ) {
    this.connection = new JsonRpcConnection(transport);
    this.registerServerRequestShims();
    this.connection.onNotification(
      "textDocument/publishDiagnostics",
      (params) => this.receiveDiagnostics(params),
    );
    this.ready = this.initialize();
    // Callers may never attach a rejection handler (an editor that fails to
    // attach); keep that from surfacing as an unhandled rejection.
    void this.ready.catch(() => {});
  }

  /** Registers a new document, or returns the live binding for that URI. */
  document(options: LspDocumentOptions): LspDocumentBinding {
    const existing = this.documents.get(options.documentUri);
    if (existing) return existing;
    const binding = new LspDocumentBindingImpl(
      {
        request: (method, params) => this.request(method, params),
        notify: (method, params) => this.notify(method, params),
        whenReady: () => this.whenReady(),
        forget: (target) => this.forget(target),
      },
      options,
    );
    if (this.disposed) {
      binding.dispose();
      return binding;
    }
    this.documents.set(options.documentUri, binding);
    return binding;
  }

  /** Subscribes to the server→client notifications this client does not
   * otherwise handle — `window/logMessage`, `window/showMessage`, and any
   * other method without a handler of its own. Delivery stops when the
   * subscription or the client is disposed; disposing twice is a no-op. */
  onServerMessage(
    listener: (message: LspServerMessage) => void,
  ): LspDisposable {
    if (this.disposed) return { dispose: () => {} };
    this.serverMessageListeners.add(listener);
    this.serverMessageSubscription ??= this.connection.onUnhandledNotification(
      (method, params) => this.emitServerMessage(method, params),
    );
    return {
      dispose: () => {
        this.serverMessageListeners.delete(listener);
        if (this.serverMessageListeners.size > 0) return;
        this.serverMessageSubscription?.dispose();
        this.serverMessageSubscription = null;
      },
    };
  }

  /** Disposes every document binding and the transport subscriptions. The
   * transport itself stays open — the app owns the socket. Idempotent. */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const binding of [...this.documents.values()]) binding.dispose();
    this.documents.clear();
    this.serverMessageSubscription?.dispose();
    this.serverMessageSubscription = null;
    this.serverMessageListeners.clear();
    this.connection.dispose();
  }

  private async initialize(): Promise<void> {
    await this.connection.request("initialize", this.initializeParams());
    this.connection.notify("initialized", {});
  }

  private initializeParams(): Record<string, unknown> {
    const params: Record<string, unknown> = {
      processId: null,
      rootUri: this.options.rootUri,
      capabilities: CLIENT_CAPABILITIES,
    };
    if (this.options.clientInfo) params.clientInfo = this.options.clientInfo;
    if (this.options.workspaceFolders) {
      params.workspaceFolders = this.options.workspaceFolders.map((uri) => ({
        uri,
        name: lastPathSegment(uri),
      }));
    }
    if (this.options.initializationOptions !== undefined) {
      params.initializationOptions = this.options.initializationOptions;
    }
    return params;
  }

  /** Answers the server→client requests a language server may stall without.
   * Unknown methods are answered by the engine with JSON-RPC -32601. */
  private registerServerRequestShims(): void {
    this.connection.onRequest("workspace/configuration", (params) => {
      const items =
        isRecord(params) && Array.isArray(params.items) ? params.items : [];
      return items.map(() => null);
    });
    for (const method of SHIMMED_NULL_REQUESTS) {
      this.connection.onRequest(method, () => null);
    }
    this.connection.onRequest("workspace/workspaceFolders", () => {
      if (!this.options.rootUri) return null;
      const uri = this.options.rootUri;
      return [{ uri, name: lastPathSegment(uri) }];
    });
  }

  private async request(method: string, params: unknown): Promise<unknown> {
    if (this.disposed) {
      throw new Error("[ui-kit/monaco] LSP client disposed");
    }
    await this.ready;
    if (this.disposed) {
      throw new Error("[ui-kit/monaco] LSP client disposed");
    }
    return this.connection.request(method, params);
  }

  private notify(method: string, params: unknown): void {
    // Deliberately not gated on `disposed`: during `dispose()` the bindings
    // unbind first (so didClose can still reach an open socket); the engine
    // ignores writes once its own connection is disposed.
    this.connection.notify(method, params);
  }

  private whenReady(): Promise<boolean> {
    return this.ready.then(
      () => true,
      () => false,
    );
  }

  private forget(binding: LspDocumentBindingImpl): void {
    for (const [uri, current] of this.documents) {
      if (current === binding) this.documents.delete(uri);
    }
  }

  private emitServerMessage(method: string, params: unknown): void {
    if (this.disposed) return;
    for (const listener of [...this.serverMessageListeners]) {
      try {
        listener({ method, params });
      } catch {
        // A throwing subscriber must not stop the others.
      }
    }
  }

  private receiveDiagnostics(params: unknown): void {
    if (this.disposed || !isRecord(params)) return;
    const { uri } = params;
    if (typeof uri !== "string") return;
    const binding = this.documents.get(uri);
    if (!binding) return;
    const diagnostics = Array.isArray(params.diagnostics)
      ? (params.diagnostics as LspDiagnostic[])
      : [];
    binding.receiveDiagnostics(diagnostics);
  }
}
