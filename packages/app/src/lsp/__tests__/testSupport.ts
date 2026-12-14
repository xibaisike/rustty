// Shared fakes for the lsp/ unit tests: a scriptable socket and a scripted
// client that mirrors the pinned kit API. Tests drive server→client frames by
// calling the mock socket's `ready`/`exit`/`errorFrame` helpers, and resolve
// initialize explicitly with `resolveReady()`.

import type {
  LspClient,
  LspDisposable,
  LspDocumentBinding,
  LspDocumentOptions,
  LspDocumentSymbol,
  LspInitializeOptions,
  LspServerMessage,
  LspTransport,
} from "../kitTypes";
import type { LspDocumentHandle, LspSessionSnapshot } from "../sessionManager";
import type { LspSocketLike } from "../transport";

/** A `WebSocket`-shaped socket whose incoming frames the test scripts. */
export class MockSocket implements LspSocketLike {
  readonly sent: string[] = [];
  readonly closeCalls: Array<{ code?: number; reason?: string }> = [];
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onclose: ((event: unknown) => void) | null = null;
  onerror: ((event: unknown) => void) | null = null;
  onopen: ((event: unknown) => void) | null = null;

  send(data: string): void {
    this.sent.push(data);
  }

  close(code?: number, reason?: string): void {
    this.closeCalls.push({ code, reason });
  }

  /** Delivers one server→client text frame. */
  frame(value: unknown): void {
    this.onmessage?.({ data: JSON.stringify(value) });
  }

  /** Delivers the `ready` control frame. */
  ready(root: string, fileRoot: string): void {
    this.frame({ type: "ready", root, fileRoot });
  }

  /** Delivers the `exit` control frame. */
  exit(code: number | null, signal: number | null, stderr: string): void {
    this.frame({ type: "exit", code, signal, stderr });
  }

  /** Delivers an `error` control frame. */
  errorFrame(code: string, message: string): void {
    this.frame({ type: "error", code, message });
  }

  /** Delivers a `log` control frame: a chunk of the child's stderr. */
  log(text: string, stream = "stderr"): void {
    this.frame({ type: "log", stream, text });
  }

  /** Simulates a socket close event (e.g. the server dropping the link). */
  drop(): void {
    this.onclose?.({});
  }

  /** Simulates a socket error event. */
  fail(): void {
    this.onerror?.({});
  }

  get closed(): boolean {
    return this.closeCalls.length > 0;
  }

  get detached(): boolean {
    return this.onmessage === null && this.onclose === null;
  }
}

export class FakeBinding implements LspDocumentBinding {
  bound = false;
  unbindCalls = 0;
  disposeCalls = 0;
  saveCalls = 0;
  readonly revealCalls: Array<readonly number[]> = [];
  /** The scripted `documentSymbols()` result. */
  symbols: LspDocumentSymbol[] = [];
  private readonly cursorListeners = new Set<
    (path: readonly number[]) => void
  >();

  constructor(readonly options: LspDocumentOptions) {}

  get documentUri(): string {
    return this.options.documentUri;
  }

  bind(): void {
    this.bound = true;
  }

  unbind(): void {
    this.bound = false;
    this.unbindCalls += 1;
  }

  notifySaved(): void {
    this.saveCalls += 1;
  }

  async documentSymbols(): Promise<LspDocumentSymbol[]> {
    return this.symbols;
  }

  onCursorSymbolChange(
    listener: (path: readonly number[]) => void,
  ): LspDisposable {
    this.cursorListeners.add(listener);
    return {
      dispose: () => {
        this.cursorListeners.delete(listener);
      },
    };
  }

  revealSymbol(path: readonly number[]): void {
    this.revealCalls.push(path);
  }

  dispose(): void {
    this.disposeCalls += 1;
  }

  /** Test helper: emits a cursor-symbol path like the real binding would. */
  emitCursorSymbol(path: readonly number[]): void {
    for (const listener of [...this.cursorListeners]) listener(path);
  }
}

/** A scripted kit client; `ready` resolves when the test says so. */
export class FakeClient implements LspClient {
  readonly documents: FakeBinding[] = [];
  disposeCalls = 0;
  readonly ready: Promise<void>;
  resolveReady!: () => void;
  rejectReady!: (reason?: unknown) => void;
  private readonly serverMessageListeners = new Set<
    (message: LspServerMessage) => void
  >();

  constructor(
    readonly transport: LspTransport,
    readonly options: LspInitializeOptions,
  ) {
    this.ready = new Promise<void>((resolve, reject) => {
      this.resolveReady = resolve;
      this.rejectReady = reject;
    });
  }

  document(options: LspDocumentOptions): LspDocumentBinding {
    // Mirrors the kit: one live binding per document URI.
    const existing = this.documents.find(
      (binding) => binding.options.documentUri === options.documentUri,
    );
    if (existing) return existing;
    const binding = new FakeBinding(options);
    this.documents.push(binding);
    return binding;
  }

  onServerMessage(
    listener: (message: LspServerMessage) => void,
  ): LspDisposable {
    this.serverMessageListeners.add(listener);
    return {
      dispose: () => {
        this.serverMessageListeners.delete(listener);
      },
    };
  }

  /** Test helper: delivers a server notification like the kit client would. */
  emitServerMessage(method: string, params: unknown): void {
    for (const listener of [...this.serverMessageListeners]) {
      listener({ method, params });
    }
  }

  dispose(): void {
    this.disposeCalls += 1;
    this.serverMessageListeners.clear();
  }
}

/** Lets pending microtasks (`ready.then`, transport listeners) run. */
export function flush(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

/**
 * A scripted session handle for component tests: the app hook acquires it
 * from a mocked `lspSessionManager`, and the test drives readiness by
 * attaching a `FakeBinding`.
 */
export class FakeHandle implements LspDocumentHandle {
  releaseCalls = 0;
  notifySavedCalls = 0;
  private binding: LspDocumentBinding | null = null;
  private snapshot: LspSessionSnapshot = {
    status: "connecting",
    binding: null,
  };
  private readonly listeners = new Set<() => void>();

  constructor(
    readonly presetId: string,
    readonly path: string,
  ) {}

  getSnapshot = (): LspSessionSnapshot => this.snapshot;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  notifySaved(): void {
    this.notifySavedCalls += 1;
    this.binding?.notifySaved();
  }

  release(): void {
    this.releaseCalls += 1;
  }

  /** Test helper: the session synchronized and the document is bound. */
  attach(binding: LspDocumentBinding): void {
    this.binding = binding;
    this.publish({ status: "ready", binding });
  }

  /** Test helper: the session died (exit frame / socket drop). */
  die(): void {
    this.binding = null;
    this.publish({ status: "dead", binding: null });
  }

  private publish(next: LspSessionSnapshot): void {
    this.snapshot = next;
    for (const listener of [...this.listeners]) listener();
  }
}
