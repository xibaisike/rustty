/** A JSON-RPC id, as the editor and the facade use them. */
export type JsonRpcId = string | number;

/**
 * One frame off the wire. Frames arrive from the editor, the facade and the
 * extension host, so nothing here is trusted: every field is checked where it
 * is used.
 */
export interface WireFrame {
  jsonrpc?: string;
  id?: JsonRpcId | null;
  method?: string;
  params?: unknown;
  result?: unknown;
  error?: { code?: number; message?: string };
}

/** A frame the relay sends. */
export type OutboundFrame =
  | { jsonrpc: "2.0"; id: JsonRpcId; result: unknown }
  | { jsonrpc: "2.0"; id: JsonRpcId; error: { code: number; message: string } }
  | { jsonrpc: "2.0"; method: string; params?: unknown };

/** A URI the relay mints under its own remote authority. */
export interface RemoteUri {
  $mid: 1;
  scheme: "vscode-remote";
  authority: string;
  path: string;
  query: string;
  fragment: string;
}

export interface TextPosition {
  line: number;
  character: number;
}

export interface TextRange {
  start: TextPosition;
  end: TextPosition;
}

/** What a framed stream needs from the connection it runs over. */
export interface MessageStreamSocket {
  readonly destroyed: boolean;
  end(): unknown;
}

/** The framed stream `common/framing.js` provides. */
export interface MessageStreamLike {
  socket: MessageStreamSocket;
  closed: boolean;
  onMessage(listener: ((frame: WireFrame) => void) | null): void;
  onClose(listener: () => void): void;
  send(value: unknown): void;
}

/** One extension host → main thread request handler. */
export type MainThreadHandler = (...args: unknown[]) => unknown;

/** How the relay reports what an extension did to the editor. */
export type Notifier = (method: string, params?: unknown) => void;

export function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

/** Anything `typeof` calls an object, arrays included. */
export function asObject(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object"
    ? (value as Record<string, unknown>)
    : null;
}
