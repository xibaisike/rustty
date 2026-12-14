// Minimal JSON-RPC 2.0 engine for the kit's LSP client (design decision D1:
// hand-rolled rather than `monaco-languageclient`, which would drag npm
// `monaco-editor` into a bundle that deliberately uses the vendored AMD
// artifact). Responsibilities: numeric request ids and the pending-request
// map, notification dispatch, and server-initiated request handling. No
// request timeouts: a language server that never answers is the transport's
// problem to surface.

import type { LspDisposable, LspErrorObject, LspTransport } from "./types";

/** Error answering a request this client made. */
export class LspRequestError extends Error {
  readonly code: number;
  readonly data: unknown;

  constructor(error: LspErrorObject) {
    super(error.message);
    this.name = "LspRequestError";
    this.code = error.code;
    this.data = error.data;
  }
}

type NotificationHandler = (params: unknown) => void;
type UnhandledNotificationHandler = (method: string, params: unknown) => void;
type RequestHandler = (params: unknown) => unknown | Promise<unknown>;

interface PendingRequest {
  resolve: (result: unknown) => void;
  reject: (error: unknown) => void;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isThenable(value: unknown): value is PromiseLike<unknown> {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as PromiseLike<unknown>).then === "function"
  );
}

export class JsonRpcConnection {
  private nextId = 1;
  private readonly pending = new Map<number, PendingRequest>();
  private readonly notificationHandlers = new Map<
    string,
    Set<NotificationHandler>
  >();
  private readonly requestHandlers = new Map<string, RequestHandler>();
  private readonly unhandledNotificationHandlers =
    new Set<UnhandledNotificationHandler>();
  private readonly subscriptions: LspDisposable[] = [];
  private closed = false;

  constructor(private readonly transport: LspTransport) {
    this.subscriptions.push(
      transport.onMessage((message) => this.receive(message)),
    );
    this.subscriptions.push(transport.onClose(() => this.close()));
  }

  /** Sends a request and resolves with its `result`; rejects on `error`, on
   * transport close, or on connection disposal. */
  request(method: string, params?: unknown): Promise<unknown> {
    if (this.closed) {
      return Promise.reject(
        new Error(`[ui-kit/monaco] LSP connection closed before ${method}`),
      );
    }
    const id = this.nextId;
    this.nextId += 1;
    const message =
      params === undefined
        ? { jsonrpc: "2.0", id, method }
        : { jsonrpc: "2.0", id, method, params };
    const promise = new Promise<unknown>((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
    });
    this.transport.send(message);
    return promise;
  }

  notify(method: string, params?: unknown): void {
    if (this.closed) return;
    this.transport.send(
      params === undefined
        ? { jsonrpc: "2.0", method }
        : { jsonrpc: "2.0", method, params },
    );
  }

  onNotification(method: string, handler: NotificationHandler): LspDisposable {
    let handlers = this.notificationHandlers.get(method);
    if (!handlers) {
      handlers = new Set();
      this.notificationHandlers.set(method, handlers);
    }
    handlers.add(handler);
    return {
      dispose: () => {
        handlers?.delete(handler);
      },
    };
  }

  /** Registers a listener for notifications no `onNotification` handler
   * claimed, so a consumer can observe server messages the client ignores. */
  onUnhandledNotification(
    handler: UnhandledNotificationHandler,
  ): LspDisposable {
    this.unhandledNotificationHandlers.add(handler);
    return {
      dispose: () => {
        this.unhandledNotificationHandlers.delete(handler);
      },
    };
  }

  /** Registers the responder for a server-initiated request. Unregistered
   * methods are answered with JSON-RPC `-32601` (method not found). */
  onRequest(method: string, handler: RequestHandler): LspDisposable {
    this.requestHandlers.set(method, handler);
    return {
      dispose: () => {
        if (this.requestHandlers.get(method) === handler) {
          this.requestHandlers.delete(method);
        }
      },
    };
  }

  /** Detaches from the transport and rejects outstanding requests. Does not
   * close the transport itself — the app owns it. */
  dispose(): void {
    this.close(new Error("[ui-kit/monaco] LSP client disposed"));
  }

  private close(reason?: Error): void {
    if (this.closed) return;
    this.closed = true;
    for (const subscription of this.subscriptions) subscription.dispose();
    this.subscriptions.length = 0;
    const error = reason ?? new Error("[ui-kit/monaco] LSP transport closed");
    for (const pending of this.pending.values()) pending.reject(error);
    this.pending.clear();
  }

  private receive(message: unknown): void {
    if (this.closed || !isRecord(message)) return;
    if (typeof message.method === "string") {
      const id = message.id;
      if (typeof id === "number" || typeof id === "string") {
        void this.answerRequest(id, message.method, message.params);
      } else {
        this.dispatchNotification(message.method, message.params);
      }
      return;
    }
    if (typeof message.id === "number") {
      this.resolveResponse(message.id, message);
    }
  }

  private dispatchNotification(method: string, params: unknown): void {
    const handlers = this.notificationHandlers.get(method);
    if (handlers) {
      for (const handler of [...handlers]) {
        try {
          handler(params);
        } catch {
          // A throwing subscriber must not break delivery to the others.
        }
      }
      return;
    }
    for (const handler of [...this.unhandledNotificationHandlers]) {
      try {
        handler(method, params);
      } catch {
        // A throwing observer must not break delivery to the others.
      }
    }
  }

  private async answerRequest(
    id: number | string,
    method: string,
    params: unknown,
  ): Promise<void> {
    const handler = this.requestHandlers.get(method);
    if (!handler) {
      this.reply(id, {
        error: { code: -32601, message: `unhandled method ${method}` },
      });
      return;
    }
    try {
      const outcome = handler(params);
      if (isThenable(outcome)) {
        const result = await outcome;
        this.reply(id, { result: result ?? null });
        return;
      }
      this.reply(id, { result: outcome ?? null });
    } catch (error) {
      this.reply(id, {
        error: {
          code: -32603,
          message: error instanceof Error ? error.message : String(error),
        },
      });
    }
  }

  private reply(
    id: number | string,
    body: { result?: unknown; error?: LspErrorObject },
  ): void {
    if (this.closed) return;
    this.transport.send({ jsonrpc: "2.0", id, ...body });
  }

  private resolveResponse(id: number, message: Record<string, unknown>): void {
    const pending = this.pending.get(id);
    if (!pending) return;
    this.pending.delete(id);
    if (isRecord(message.error)) {
      const error = message.error;
      pending.reject(
        new LspRequestError({
          code: typeof error.code === "number" ? error.code : -32603,
          message:
            typeof error.message === "string" ? error.message : "unknown error",
          data: error.data,
        }),
      );
      return;
    }
    pending.resolve(message.result);
  }
}
