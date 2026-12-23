import type { Socket } from "node:net";

import {
  allocate,
  concat,
  copyBytes,
  decodeUtf8,
  encodeUtf8,
  readU8,
  readU32BE,
  writeU8,
  writeU32BE,
} from "@ttyx/vscode-protocol";

/** The PersistentProtocol header: type, id, ack and payload length. */
const HEADER_LENGTH = 13;
const CONTROL = 2;
const DISCONNECT = 5;

interface Frame {
  type: number;
  data: Uint8Array;
  /** The frame exactly as it arrived, for forwarding it on unchanged. */
  raw: Uint8Array;
}

/** One control frame, as the runtime's protocol carries it. */
export function encodeControlFrame(value: unknown): Uint8Array {
  const data = encodeUtf8(JSON.stringify(value));
  const frame = allocate(HEADER_LENGTH + data.length);
  writeU8(frame, 0, CONTROL);
  writeU32BE(frame, 1, 0);
  writeU32BE(frame, 5, 0);
  writeU32BE(frame, 9, data.length);
  frame.set(data, HEADER_LENGTH);
  return frame;
}

function parseControl(bytes: Uint8Array): Record<string, unknown> {
  const text = decodeUtf8(bytes);
  try {
    return JSON.parse(text) as Record<string, unknown>;
  } catch {
    return { raw: text };
  }
}

/**
 * Reads whole frames off the socket while the pipe still owns the handshake,
 * and keeps every byte it has not handed out so the leg can forward them
 * verbatim once the pipe stops reading.
 */
class FrameReader {
  #socket: Socket;
  #label: string;
  #buffer: Uint8Array;
  #offset = 0;
  #waiters: (() => void)[] = [];
  #ended: string | null = null;
  /** Frames the handshake stepped over, kept for the leg to forward. */
  #skipped: Uint8Array[] = [];

  constructor(socket: Socket, seed: Uint8Array, label: string) {
    this.#socket = socket;
    this.#label = label;
    this.#buffer = copyBytes(seed);
    socket.on("data", this.#onData);
    socket.on("close", this.#onClose);
    socket.on("error", this.#onError);
  }

  #onData = (chunk: Uint8Array) => {
    this.#buffer = concat([this.#buffer.subarray(this.#offset), chunk]);
    this.#offset = 0;
    this.#wake();
  };

  #onClose = () => {
    this.#ended = `${this.#label}: closed during the handshake`;
    this.#wake();
  };

  #onError = (error: Error) => {
    this.#ended = `${this.#label}: ${error?.message ?? error}`;
    this.#wake();
  };

  #wake(): void {
    for (const waiter of this.#waiters.splice(0)) waiter();
  }

  #peek(): Frame | null {
    const available = this.#buffer.length - this.#offset;
    if (available < HEADER_LENGTH) return null;
    const length = readU32BE(this.#buffer, this.#offset + 9);
    if (available < HEADER_LENGTH + length) return null;
    const type = readU8(this.#buffer, this.#offset);
    const end = this.#offset + HEADER_LENGTH + length;
    const frame = {
      type,
      data: copyBytes(this.#buffer.subarray(this.#offset + HEADER_LENGTH, end)),
      raw: copyBytes(this.#buffer.subarray(this.#offset, end)),
    };
    this.#offset = end;
    return frame;
  }

  /**
   * The next control frame. A frame the runtime sends meanwhile — an
   * acknowledgement, a keepalive, a pause — belongs to the leg, so it is kept
   * for forwarding instead of being answered here.
   */
  async nextControl(what: string, timeoutMs: number): Promise<Uint8Array> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const frame = this.#peek();
      if (frame) {
        if (frame.type === CONTROL) return frame.data;
        if (frame.type === DISCONNECT)
          throw new Error(`${this.#label}: the runtime disconnected`);
        this.#skipped.push(frame.raw);
        continue;
      }
      if (this.#ended) throw new Error(this.#ended);
      const remaining = deadline - Date.now();
      if (remaining <= 0)
        throw new Error(`${this.#label}: timed out waiting for ${what}`);
      await new Promise<void>((resolve) => {
        const wake = () => {
          clearTimeout(timer);
          resolve();
        };
        const timer = setTimeout(() => {
          const index = this.#waiters.indexOf(wake);
          if (index >= 0) this.#waiters.splice(index, 1);
          resolve();
        }, remaining);
        this.#waiters.push(wake);
      });
    }
  }

  /** Stops reading and returns everything still unread, in arrival order. */
  detach(): Uint8Array {
    this.#socket.off("data", this.#onData);
    this.#socket.off("close", this.#onClose);
    this.#socket.off("error", this.#onError);
    const unread = this.#buffer.subarray(this.#offset);
    return this.#skipped.length
      ? concat([...this.#skipped, unread])
      : copyBytes(unread);
  }
}

/** The extension-host leg: the runtime's own bytes, both ways. */
export interface Leg {
  /** Raw bytes from the runtime, queued until a handler is attached. */
  onData(handler: (chunk: Uint8Array) => void): void;
  onClose(handler: (reason: string) => void): void;
  /** Raw bytes towards the runtime. */
  write(chunk: Uint8Array): void;
  close(): void;
}

export interface OpenLegOptions {
  socket: Socket;
  /** The bytes that arrived behind the HTTP head. */
  rest: Uint8Array;
  label: string;
  desiredConnectionType: number;
  args?: unknown;
  /** What the pipe sends to the browser before the runtime's own bytes. */
  announce?: Uint8Array;
  timeoutMs?: number;
}

/**
 * Performs the control handshake on the extension-host connection and then
 * stops reading it: from here on the connection is a byte pipe, so the leg
 * forwards the runtime's framing, acknowledgements and keepalives unchanged.
 */
export async function openLeg({
  socket,
  rest,
  label,
  desiredConnectionType,
  args,
  announce,
  timeoutMs = 15000,
}: OpenLegOptions): Promise<Leg> {
  const reader = new FrameReader(socket, rest, label);
  const control = async (what: string) =>
    parseControl(await reader.nextControl(what, timeoutMs));
  socket.write(encodeControlFrame({ type: "auth" }));
  const sign = await control("sign");
  if (sign.type !== "sign")
    throw new Error(`${label}: expected sign, received ${sign.type}`);
  socket.write(
    encodeControlFrame({
      type: "connectionType",
      signedData: String(sign.signedData ?? ""),
      desiredConnectionType,
      ...(args === undefined ? {} : { args }),
    }),
  );
  await control("the connectionType answer");
  const unread = reader.detach();

  const queued: Uint8Array[] = [];
  if (announce) queued.push(announce);
  if (unread.length) queued.push(unread);
  let handler: ((chunk: Uint8Array) => void) | null = null;
  const closeHandlers: ((reason: string) => void)[] = [];
  let closed: string | null = null;

  const finish = (reason: string) => {
    if (closed) return;
    closed = reason;
    socket.off("data", onData);
    socket.off("close", onClose);
    socket.off("error", onError);
    for (const close of closeHandlers.splice(0)) close(reason);
  };
  function onData(chunk: Uint8Array) {
    if (handler) handler(chunk);
    else queued.push(chunk);
  }
  function onClose() {
    finish(`${label}: the runtime closed the connection`);
  }
  function onError(error: Error) {
    finish(`${label}: ${error?.message ?? error}`);
  }
  socket.on("data", onData);
  socket.on("close", onClose);
  socket.on("error", onError);

  return {
    onData(next) {
      handler = next;
      for (const chunk of queued.splice(0)) next(chunk);
    },
    onClose(next) {
      if (closed) next(closed);
      else closeHandlers.push(next);
    },
    write(chunk) {
      if (!closed) socket.write(chunk);
    },
    close() {
      finish(`${label}: closed by the pipe`);
      socket.destroy();
    },
  };
}
