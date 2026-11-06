// Scripted in-memory transport for LSP tests: records every client→server
// value and lets the test inject server→client values (responses,
// notifications, server requests) exactly like a socket would.
import type { LspDisposable, LspTransport } from "../src/monaco/lsp";

export interface LspWireMessage {
  jsonrpc?: string;
  id?: number | string;
  method?: string;
  params?: Record<string, unknown>;
  result?: unknown;
  error?: { code: number; message: string; data?: unknown };
}

export class FakeLspTransport implements LspTransport {
  readonly sent: LspWireMessage[] = [];
  private readonly messageListeners = new Set<(message: unknown) => void>();
  private readonly closeListeners = new Set<() => void>();

  send(message: unknown): void {
    this.sent.push(message as LspWireMessage);
  }

  onMessage(listener: (message: unknown) => void): LspDisposable {
    this.messageListeners.add(listener);
    return {
      dispose: () => {
        this.messageListeners.delete(listener);
      },
    };
  }

  onClose(listener: () => void): LspDisposable {
    this.closeListeners.add(listener);
    return {
      dispose: () => {
        this.closeListeners.delete(listener);
      },
    };
  }

  /** Server→client delivery. */
  emit(message: unknown): void {
    for (const listener of [...this.messageListeners]) listener(message);
  }

  /** Transport closure, like a dropped WebSocket. */
  close(): void {
    for (const listener of [...this.closeListeners]) listener();
  }

  requests(): LspWireMessage[] {
    return this.sent.filter(
      (message) =>
        typeof message.method === "string" && typeof message.id === "number",
    );
  }

  notifications(): LspWireMessage[] {
    return this.sent.filter(
      (message) =>
        typeof message.method === "string" && message.id === undefined,
    );
  }

  responses(): LspWireMessage[] {
    return this.sent.filter(
      (message) =>
        message.method === undefined && typeof message.id !== "undefined",
    );
  }

  request(method: string): LspWireMessage | undefined {
    return this.requests().find((message) => message.method === method);
  }

  lastRequest(method: string): LspWireMessage | undefined {
    return this.requests()
      .filter((message) => message.method === method)
      .at(-1);
  }

  notification(method: string): LspWireMessage | undefined {
    return this.notifications().find((message) => message.method === method);
  }

  notificationsNamed(method: string): LspWireMessage[] {
    return this.notifications().filter((message) => message.method === method);
  }

  respond(id: number | string | undefined, result: unknown): void {
    this.emit({ jsonrpc: "2.0", id, result });
  }

  respondError(
    id: number | string | undefined,
    code: number,
    message: string,
  ): void {
    this.emit({ jsonrpc: "2.0", id, error: { code, message } });
  }
}

/** Lets every queued microtask and promise continuation run. */
export async function flushAsync(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0));
}
