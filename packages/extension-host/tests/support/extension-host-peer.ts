import {
  allocate,
  decodeUtf8,
  encodeUtf8,
  readU32BE,
  SerializableObjectWithBuffers,
  Wire,
  type WireTransport,
  writeU8,
  writeU32BE,
} from "@ttyx/vscode-protocol";

export const REQUEST = 1;
export const REQUEST_WITH_CANCELLATION = 2;
export const MIXED_ARGS = 3;
export const ACKNOWLEDGED = 5;
export const CANCEL = 6;
export const REPLY_OK_EMPTY = 7;
export const REPLY_OK_BUFFER = 8;
export const REPLY_OK_JSON = 9;
export const REPLY_OK_JSON_WITH_BUFFERS = 10;
export const REPLY_ERR = 11;

export interface Frame {
  type: number;
  requestId: number;
  body: Uint8Array;
}

/** The call a request frame carries. */
export interface DecodedRequest {
  nid: number;
  method: string;
  args: unknown;
}

export function decodeRequest(frame: Frame): DecodedRequest {
  const nid = frame.body[0];
  const methodLength = frame.body[1];
  const method = decodeUtf8(frame.body, 2, 2 + methodLength);
  const argsLength = readU32BE(frame.body, 2 + methodLength);
  const args = JSON.parse(
    decodeUtf8(frame.body, 6 + methodLength, 6 + methodLength + argsLength),
  );
  return { nid, method, args };
}

/** The call a mixed-args request frame carries, with its bytes restored. */
export function decodeMixedRequest(frame: Frame): DecodedRequest {
  const nid = frame.body[0];
  const methodLength = frame.body[1];
  const method = decodeUtf8(frame.body, 2, 2 + methodLength);
  const count = frame.body[2 + methodLength];
  let offset = 3 + methodLength;
  const args: unknown[] = [];
  for (let index = 0; index < count; index++) {
    const kind = frame.body[offset];
    offset += 1;
    if (kind === 1) {
      const length = readU32BE(frame.body, offset);
      offset += 4;
      args.push(JSON.parse(decodeUtf8(frame.body, offset, offset + length)));
      offset += length;
    } else if (kind === 2) {
      const length = readU32BE(frame.body, offset);
      offset += 4;
      args.push(frame.body.subarray(offset, offset + length));
      offset += length;
    } else if (kind === 3) {
      const bufferCount = readU32BE(frame.body, offset);
      offset += 4;
      const jsonLength = readU32BE(frame.body, offset);
      offset += 4;
      const json = decodeUtf8(frame.body, offset, offset + jsonLength);
      offset += jsonLength;
      const buffers: Uint8Array[] = [];
      for (let skip = 0; skip < bufferCount; skip++) {
        const length = readU32BE(frame.body, offset);
        offset += 4;
        buffers.push(frame.body.subarray(offset, offset + length));
        offset += length;
      }
      args.push(
        new SerializableObjectWithBuffers(
          JSON.parse(json, (_key, value: unknown) => {
            const ref = (value as { $$ref$$?: unknown } | null)?.$$ref$$;
            return typeof ref === "number" ? buffers[ref] : value;
          }),
        ),
      );
    } else {
      args.push(undefined);
    }
  }
  return { nid, method, args };
}

class FakeSocket implements WireTransport {
  peer: FakeSocket | undefined;

  #listeners: Record<string, ((payload: unknown) => void)[]> = {
    data: [],
    close: [],
    error: [],
  };

  on(event: "data", listener: (chunk: Uint8Array) => void): this;
  on(event: "close", listener: () => void): this;
  on(event: "error", listener: (error: Error) => void): this;
  on(event: "data" | "close" | "error", listener: (payload: never) => void) {
    this.#listeners[event].push(listener as (payload: unknown) => void);
    return this;
  }

  write(chunk: Uint8Array): void {
    this.peer?.emit("data", chunk);
  }

  destroy(): void {
    this.emit("close", undefined);
  }

  emit(event: "data" | "close" | "error", payload: unknown): void {
    for (const listener of this.#listeners[event]) listener(payload);
  }
}

/** The far end of a host wire, speaking the extension-host framing. */
export class FakeExtensionHost {
  readonly wire: Wire;
  /** The socket the host's wire is built over. */
  readonly hostSocket: FakeSocket;

  #frames: Frame[] = [];
  #waiters: ((frame: Frame) => void)[] = [];
  #nextRequestId = 0;

  constructor() {
    const socket = new FakeSocket();
    this.hostSocket = new FakeSocket();
    socket.peer = this.hostSocket;
    this.hostSocket.peer = socket;
    this.wire = new Wire(socket, "fake extension host", { keepAliveMs: 0 });
    this.wire.onRegular((bytes) => {
      const frame: Frame = {
        type: bytes[0],
        requestId: readU32BE(bytes, 1),
        body: bytes.subarray(5),
      };
      const waiter = this.#waiters.shift();
      if (waiter) waiter(frame);
      else this.#frames.push(frame);
    });
  }

  request(
    nid: number,
    method: string,
    args: unknown,
    { cancellation = false }: { cancellation?: boolean } = {},
  ): number {
    const requestId = ++this.#nextRequestId;
    const methodBytes = encodeUtf8(method);
    const argsBytes = encodeUtf8(JSON.stringify(args));
    const message = allocate(11 + methodBytes.length + argsBytes.length);
    writeU8(message, 0, cancellation ? REQUEST_WITH_CANCELLATION : REQUEST);
    writeU32BE(message, 1, requestId);
    writeU8(message, 5, nid);
    writeU8(message, 6, methodBytes.length);
    message.set(methodBytes, 7);
    writeU32BE(message, 7 + methodBytes.length, argsBytes.length);
    message.set(argsBytes, 11 + methodBytes.length);
    this.wire.send(message);
    return requestId;
  }

  /** A request whose arguments carry buffers, as the protocol's mixed args. */
  requestMixed(nid: number, method: string, args: readonly unknown[]): number {
    const requestId = ++this.#nextRequestId;
    const methodBytes = encodeUtf8(method);
    const parts = args.map((arg) => {
      if (arg === undefined) {
        const part = allocate(1);
        writeU8(part, 0, 4);
        return part;
      }
      if (arg instanceof Uint8Array) {
        const part = allocate(5 + arg.length);
        writeU8(part, 0, 2);
        writeU32BE(part, 1, arg.length);
        part.set(arg, 5);
        return part;
      }
      if (arg instanceof SerializableObjectWithBuffers) {
        const buffers: Uint8Array[] = [];
        const json = JSON.stringify(arg.value, (_key, item: unknown) => {
          if (item === undefined) return { $$ref$$: -1 };
          if (item instanceof Uint8Array) {
            return { $$ref$$: buffers.push(item) - 1 };
          }
          return item;
        });
        const body = encodeUtf8(json);
        let size = 9 + body.length;
        for (const buffer of buffers) size += 4 + buffer.length;
        const part = allocate(size);
        writeU8(part, 0, 3);
        writeU32BE(part, 1, buffers.length);
        writeU32BE(part, 5, body.length);
        part.set(body, 9);
        let offset = 9 + body.length;
        for (const buffer of buffers) {
          writeU32BE(part, offset, buffer.length);
          part.set(buffer, offset + 4);
          offset += 4 + buffer.length;
        }
        return part;
      }
      const bytes = encodeUtf8(JSON.stringify(arg));
      const part = allocate(5 + bytes.length);
      writeU8(part, 0, 1);
      writeU32BE(part, 1, bytes.length);
      part.set(bytes, 5);
      return part;
    });
    const argsLength = parts.reduce((total, part) => total + part.length, 0);
    const message = allocate(8 + methodBytes.length + argsLength);
    writeU8(message, 0, MIXED_ARGS);
    writeU32BE(message, 1, requestId);
    writeU8(message, 5, nid);
    writeU8(message, 6, methodBytes.length);
    message.set(methodBytes, 7);
    writeU8(message, 7 + methodBytes.length, args.length);
    let offset = 8 + methodBytes.length;
    for (const part of parts) {
      message.set(part, offset);
      offset += part.length;
    }
    this.wire.send(message);
    return requestId;
  }

  cancel(requestId: number): void {
    const message = allocate(5);
    writeU8(message, 0, CANCEL);
    writeU32BE(message, 1, requestId);
    this.wire.send(message);
  }

  replyJson(requestId: number, value: unknown): void {
    const body = encodeUtf8(JSON.stringify(value));
    const message = allocate(9 + body.length);
    writeU8(message, 0, REPLY_OK_JSON);
    writeU32BE(message, 1, requestId);
    writeU32BE(message, 5, body.length);
    message.set(body, 9);
    this.wire.send(message);
  }

  /** A reply whose JSON references the buffers that travel beside it. */
  replyJsonWithBuffers(requestId: number, value: unknown): void {
    const buffers: Uint8Array[] = [];
    const json = JSON.stringify(value, (_key, item: unknown) => {
      if (item === undefined) return { $$ref$$: -1 };
      if (item instanceof Uint8Array) {
        return { $$ref$$: buffers.push(item) - 1 };
      }
      return item;
    });
    const body = encodeUtf8(json);
    let length = 8 + body.length;
    for (const buffer of buffers) length += 4 + buffer.length;
    const message = allocate(5 + length);
    writeU8(message, 0, REPLY_OK_JSON_WITH_BUFFERS);
    writeU32BE(message, 1, requestId);
    writeU32BE(message, 5, buffers.length);
    writeU32BE(message, 9, body.length);
    message.set(body, 13);
    let offset = 13 + body.length;
    for (const buffer of buffers) {
      writeU32BE(message, offset, buffer.length);
      message.set(buffer, offset + 4);
      offset += 4 + buffer.length;
    }
    this.wire.send(message);
  }

  replyEmpty(requestId: number): void {
    const message = allocate(5);
    writeU8(message, 0, REPLY_OK_EMPTY);
    writeU32BE(message, 1, requestId);
    this.wire.send(message);
  }

  nextFrame(timeoutMs = 1000): Promise<Frame> {
    const queued = this.#frames.shift();
    if (queued) return Promise.resolve(queued);
    return new Promise<Frame>((resolve, reject) => {
      const timer = setTimeout(() => {
        const index = this.#waiters.indexOf(waiter);
        if (index >= 0) this.#waiters.splice(index, 1);
        reject(new Error("timed out waiting for a frame"));
      }, timeoutMs);
      const waiter = (frame: Frame) => {
        clearTimeout(timer);
        resolve(frame);
      };
      this.#waiters.push(waiter);
    });
  }
}

export function connectHost(): { host: Wire; peer: FakeExtensionHost } {
  const peer = new FakeExtensionHost();
  return {
    host: new Wire(peer.hostSocket, "host", { keepAliveMs: 0 }),
    peer,
  };
}
