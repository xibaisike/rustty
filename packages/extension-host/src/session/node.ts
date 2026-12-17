import {
  asObject,
  decodeUtf8,
  encodeUtf8,
  Wire,
  type WireTransport,
} from "@ttyx/vscode-protocol";
import type { HostSession } from "./lifecycle.js";

/** The control message the server-side pipe sends before the leg's own bytes. */
const SCAN_MESSAGE = "ttyx/pipe-scan";

/** The one-byte frames the extension host exchanges before the call protocol. */
const INITIALIZED = 0x01;
const READY = 0x02;

const DEFAULT_LABEL = "node extension host";

let sessionCount = 0;

/** What a WebSocket delivers a message with. */
export interface NodeSocketMessage {
  readonly data: unknown;
}

/** What a WebSocket delivers its closing with. */
export interface NodeSocketClose {
  readonly code?: number;
  readonly reason?: string;
}

/** The part of a `WebSocket` the node transport uses. */
export interface NodeSocketLike {
  binaryType: string;
  addEventListener(type: "open", listener: () => void): void;
  addEventListener(
    type: "message",
    listener: (event: NodeSocketMessage) => void,
  ): void;
  addEventListener(
    type: "close",
    listener: (event: NodeSocketClose) => void,
  ): void;
  addEventListener(type: "error", listener: (event: unknown) => void): void;
  send(data: Uint8Array): void;
  close(): void;
}

/**
 * Frames the leg over a WebSocket. The wire attaches before the socket opens,
 * so what is written while it is still connecting is kept until it does, and an
 * ending socket reaches the wire with the reason it ended for.
 */
class SocketTransport implements WireTransport {
  readonly opened: Promise<void>;
  /** Why the socket ended, once it has. */
  endedReason: string | null = null;

  #socket: NodeSocketLike;
  #listeners: Record<"data" | "close" | "error", ((payload: never) => void)[]> =
    { data: [], close: [], error: [] };
  #outgoing: Uint8Array[] = [];
  #open = false;
  #ended = false;

  constructor(socket: NodeSocketLike, label: string) {
    this.#socket = socket;
    let open: () => void = () => {};
    let failed: (error: Error) => void = () => {};
    this.opened = new Promise<void>((resolve, reject) => {
      open = resolve;
      failed = reject;
    });
    const end = (reason: string) => {
      if (this.#ended) return;
      this.#ended = true;
      this.endedReason = reason;
      // The wire finishes with the reason it is given, so an ending socket
      // carries its own instead of the wire's generic one.
      this.#emit("error", new Error(reason));
      this.#emit("close", undefined);
      failed(new Error(`${label}: ${reason}`));
    };

    socket.addEventListener("open", () => {
      this.#open = true;
      open();
      for (const chunk of this.#outgoing.splice(0)) this.#socket.send(chunk);
    });
    socket.addEventListener("message", (event) => {
      const chunk = toBytes(event.data);
      if (!chunk) {
        end("the socket delivered a frame that is not binary");
        return;
      }
      this.#emit("data", chunk);
    });
    socket.addEventListener("close", (event) => end(closeText(event)));
    socket.addEventListener("error", (event) => end(socketFailure(event)));
  }

  on(event: "data", listener: (chunk: Uint8Array) => void): this;
  on(event: "close", listener: () => void): this;
  on(event: "error", listener: (error: Error) => void): this;
  on(
    event: "data" | "close" | "error",
    listener: (payload: never) => void,
  ): this {
    this.#listeners[event].push(listener);
    return this;
  }

  write(chunk: Uint8Array): void {
    if (this.#ended) return;
    if (!this.#open) {
      this.#outgoing.push(chunk);
      return;
    }
    this.#socket.send(chunk);
  }

  destroy(): void {
    this.#socket.close();
  }

  #emit(event: "data" | "close" | "error", payload: unknown): void {
    for (const listener of [...this.#listeners[event]])
      (listener as (payload: unknown) => void)(payload);
  }
}

/** The scan the server-side pipe performed, as it announces it to the browser. */
export interface PipeScan {
  /** The runtime's remote authority, as the browser host mints URIs under it. */
  readonly authority: string;
  /** The runtime's environment data; its storage homes are the runtime's own URI objects. */
  readonly environment: Record<string, unknown>;
  /** The scanned extension descriptions the browser host embeds in its initData. */
  readonly extensions: readonly unknown[];
}

export interface NodeHostOptions {
  /** The authenticated binary WebSocket the server-side pipe forwards the leg over. */
  readonly socket: NodeSocketLike;
  /** Authors the initialization data from the scan the pipe performed. */
  readonly authorInitData: (scan: PipeScan) => unknown;
  readonly label?: string;
  readonly timeoutMs?: number;
}

export interface NodeHost {
  /** Carries the extension-host call frames, in the runtime's own framing. */
  readonly channel: Wire;
  readonly scan: PipeScan;
}

/**
 * Attaches the node kind: the pipe's scan arrives as the leg's first message,
 * the extension host then reports readiness, and only then does the browser
 * host supply the initialization data it authored. Nothing is written to the leg
 * before readiness, and the session exists only once the extension host has
 * acknowledged the initialization data.
 */
export async function attachNodeHost({
  socket,
  authorInitData,
  label = DEFAULT_LABEL,
  timeoutMs = 30000,
}: NodeHostOptions): Promise<NodeHost> {
  socket.binaryType = "arraybuffer";
  const transport = new SocketTransport(socket, label);
  const wire = new Wire(transport, label);
  // A wire that has already finished never answers a frame it is asked for.
  const next = (kind: "regular" | "control") => {
    if (wire.closed)
      throw new Error(
        `${label}: ${transport.endedReason ?? "the connection closed"}`,
      );
    return wire.next(kind, timeoutMs);
  };
  try {
    await withTimeout(
      transport.opened,
      timeoutMs,
      `${label}: timed out waiting for the socket to open`,
    );
    const scan = parseScan(await next("control"), label);
    const ready = await next("regular");
    if (!isControlFrame(ready, READY))
      throw new Error(unexpected(label, "readiness", ready));
    wire.send(encodeUtf8(JSON.stringify(authorInitData(scan))));
    const initialized = await next("regular");
    if (!isControlFrame(initialized, INITIALIZED))
      throw new Error(
        unexpected(label, "the initialization acknowledgement", initialized),
      );
    return { channel: wire, scan };
  } catch (error) {
    wire.dispose();
    throw error;
  }
}

export interface NodeSessionOptions extends NodeHostOptions {
  /** Identifies the session; a node session numbers its own when none is given. */
  readonly id?: string;
}

/** A node session, with the transport the host core answers its calls over. */
export interface NodeSession extends HostSession {
  readonly channel: Wire;
  readonly scan: PipeScan;
}

/**
 * Attaches a forwarded leg and serves it as a session. Ending the session
 * disconnects the leg the way the runtime's own peers do; a leg that closes
 * instead takes only its own session down with it.
 */
export async function startNodeSession({
  id,
  ...options
}: NodeSessionOptions): Promise<NodeSession> {
  const label = options.label ?? DEFAULT_LABEL;
  // The wire reports that it closed before the socket says why, so the reason
  // is read from the socket first.
  let reason = `${label}: the extension host connection closed`;
  options.socket.addEventListener("close", (event) => {
    reason = `${label}: ${closeText(event)}`;
  });
  options.socket.addEventListener("error", (event) => {
    reason = `${label}: ${socketFailure(event)}`;
  });

  const { channel, scan } = await attachNodeHost({ ...options, label });
  let finish: (reason: string) => void = () => {};
  const ended = new Promise<string>((resolve) => {
    finish = resolve;
  });
  let over = false;
  channel.onClose(() => {
    if (over) return;
    over = true;
    finish(reason);
  });
  return {
    id: id ?? `node-${++sessionCount}`,
    kind: "node",
    channel,
    scan,
    end: () => {
      if (over) return;
      over = true;
      channel.sendDisconnect();
      channel.dispose();
      finish("ended by the host");
    },
    ended,
  };
}

function parseScan(bytes: Uint8Array, label: string): PipeScan {
  let message: unknown;
  try {
    message = JSON.parse(decodeUtf8(bytes));
  } catch {
    throw new Error(`${label}: the pipe sent a malformed scan message`);
  }
  const record = asObject(message);
  if (record?.type !== SCAN_MESSAGE)
    throw new Error(
      `${label}: expected ${SCAN_MESSAGE}, received ${String(record?.type)}`,
    );
  const authority = record.authority;
  if (typeof authority !== "string" || authority === "")
    throw new Error(`${label}: the scan message carries no remote authority`);
  return {
    authority,
    environment: asObject(record.environment) ?? {},
    extensions: Array.isArray(record.extensions) ? record.extensions : [],
  };
}

function isControlFrame(frame: Uint8Array, type: number): boolean {
  return frame.length === 1 && frame[0] === type;
}

function unexpected(label: string, what: string, frame: Uint8Array): string {
  return `${label}: unexpected frame while waiting for ${what}: ${[
    ...frame.subarray(0, 16),
  ].join(",")}`;
}

function closeText(event: NodeSocketClose): string {
  const detail = [
    typeof event?.code === "number" ? `code ${event.code}` : null,
    event?.reason ? event.reason : null,
  ]
    .filter((part): part is string => part !== null)
    .join(", ");
  return `the connection closed${detail ? ` (${detail})` : ""}`;
}

function socketFailure(event: unknown): string {
  const message = asObject(event)?.message;
  return typeof message === "string" ? message : "the socket failed";
}

function toBytes(data: unknown): Uint8Array | null {
  if (data instanceof Uint8Array) return data;
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  if (ArrayBuffer.isView(data))
    return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  return null;
}

function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  message: string,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(message)), timeoutMs);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}
