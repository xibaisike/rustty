// WebSocket adapter for the kit's `LspTransport` (change
// add-lsp-editor-integration, design D4).
//
// One socket carries two kinds of server→client text frames, made
// unambiguous by shape: JSON-RPC messages always have a `jsonrpc` key, while
// bridge control envelopes never do. The adapter parses once and routes them:
// JSON-RPC to the client's message listeners, control envelopes to the
// session manager (which owns the socket lifecycle and never lets control
// traffic reach the protocol client). Client→server frames are bare JSON-RPC
// text only.

import type { LspDisposable, LspTransport } from "./kitTypes";

/**
 * The slice of the browser `WebSocket` the adapter uses. Handlers are
 * properties rather than `addEventListener` so tests and the default wiring
 * share one smallest-possible shape.
 */
export interface LspSocketLike {
  send(data: string): void;
  close(code?: number, reason?: string): void;
  onmessage: ((event: { data: unknown }) => void) | null;
  onclose: ((event: unknown) => void) | null;
  onerror?: ((event: unknown) => void) | null;
  onopen?: ((event: unknown) => void) | null;
}

/** The `ready` frame: the server resolved this session's workspace root. */
export interface LspReadyFrame {
  type: "ready";
  /** Absolute resolved root (the preset's root markers, clamped). */
  root: string;
  /** Absolute `--file-root`; document URIs are composed from it. */
  fileRoot: string;
}

/** The `exit` frame: the child died; the socket closes right after it. */
export interface LspExitFrame {
  type: "exit";
  code: number | null;
  signal: number | null;
  /** Bounded tail of the child's stderr. */
  stderr: string;
}

/** The `error` frame: the bridge could not spawn a server for this request. */
export interface LspErrorFrame {
  type: "error";
  code: "unknown_preset" | "invalid_path" | "spawn_failed" | string;
  message: string;
}

/** The `log` frame: a bounded chunk of the child's stderr while it runs. */
export interface LspLogFrame {
  type: "log";
  stream: "stderr" | string;
  text: string;
}

export type LspControlFrame =
  | LspReadyFrame
  | LspExitFrame
  | LspErrorFrame
  | LspLogFrame;

const NOOP_DISPOSABLE: LspDisposable = { dispose: () => {} };

/**
 * `LspTransport` over one WebSocket.
 *
 * After `detach()` (or a socket close) the adapter drops every listener and
 * ignores late frames; the session manager calls it before closing or
 * abandoning a socket so a dying session can never notify a disposed client.
 * Neither `detach()` nor member methods close the socket — the session manager
 * owns that, because the close has to be ordered after its own bookkeeping.
 */
export class WebSocketLspTransport implements LspTransport {
  private readonly messageListeners = new Set<(message: unknown) => void>();
  private readonly closeListeners = new Set<() => void>();
  private readonly socket: LspSocketLike;
  private readonly onControl: (frame: LspControlFrame) => void;
  private closed = false;

  constructor(
    socket: LspSocketLike,
    onControl: (frame: LspControlFrame) => void,
  ) {
    this.socket = socket;
    this.onControl = onControl;
    socket.onmessage = (event) => this.handleFrame(event.data);
    socket.onclose = () => this.handleClose();
    if ("onerror" in socket) {
      socket.onerror = () => this.handleClose();
    }
  }

  send(message: unknown): void {
    if (this.closed) return;
    this.socket.send(JSON.stringify(message));
  }

  onMessage(listener: (message: unknown) => void): LspDisposable {
    if (this.closed) return NOOP_DISPOSABLE;
    this.messageListeners.add(listener);
    return { dispose: () => this.messageListeners.delete(listener) };
  }

  onClose(listener: () => void): LspDisposable {
    if (this.closed) return NOOP_DISPOSABLE;
    this.closeListeners.add(listener);
    return { dispose: () => this.closeListeners.delete(listener) };
  }

  /** Forgets the socket and all listeners without closing it. */
  detach(): void {
    this.closed = true;
    this.socket.onmessage = null;
    this.socket.onclose = null;
    if ("onerror" in this.socket) this.socket.onerror = null;
    this.messageListeners.clear();
    this.closeListeners.clear();
  }

  private handleFrame(data: unknown): void {
    if (this.closed || typeof data !== "string") return;
    let message: unknown;
    try {
      message = JSON.parse(data);
    } catch {
      // A frame that is not JSON is not protocol traffic; drop it.
      return;
    }
    if (typeof message !== "object" || message === null) return;
    const record = message as Record<string, unknown>;
    if (typeof record.jsonrpc === "string") {
      for (const listener of [...this.messageListeners]) listener(message);
    } else if (typeof record.type === "string") {
      this.onControl(record as unknown as LspControlFrame);
    }
  }

  private handleClose(): void {
    if (this.closed) return;
    this.closed = true;
    for (const listener of [...this.closeListeners]) listener();
  }
}
