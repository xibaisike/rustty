import {
  allocate,
  decodeUtf8,
  encodeUtf8,
  isByteValue,
  readU8,
  readU32BE,
  writeU8,
  writeU32BE,
} from "./bytes.js";
import { NAME_BY_NID, NID } from "./nids.js";

export { NAME_BY_NID, NID };

const REQUEST = 1;
const REQUEST_WITH_CANCELLATION = 2;
const MIXED_ARGS = 3;
const MIXED_ARGS_WITH_CANCELLATION = 4;
const ACKNOWLEDGED = 5;
const CANCEL = 6;
const REPLY_OK_EMPTY = 7;
const REPLY_OK_BUFFER = 8;
const REPLY_OK_JSON = 9;
const REPLY_OK_JSON_WITH_BUFFERS = 10;
const REPLY_ERR = 11;
const REPLY_ERR_EMPTY = 12;

export type RpcDispatch = (
  nid: number,
  method: string,
  args: unknown,
  cancellation?: RpcCancellation,
) => unknown;

/**
 * A channel that carries one extension-host call frame per message: the remote
 * agent's `Wire`, or a port an extension host worker hands back.
 */
export interface RpcChannel {
  readonly label: string;
  onRegular(handler: (data: Uint8Array) => void): void;
  onClose(handler: () => void): void;
  send(payload: Uint8Array): number;
}

export interface RpcOptions {
  dispatch?: RpcDispatch;
  /**
   * Release an inbound call the peer cancels: the dispatch is given a
   * cancellation token, and a cancelled call is never answered.
   */
  honorCancellation?: boolean;
}

export interface CallOptions {
  cancellation?: boolean;
  timeoutMs?: number;
  signal?: AbortSignal;
}

/** What a cancellable inbound call is given while it runs. */
export interface RpcCancellation {
  readonly cancelled: boolean;
  onCancelled(listener: () => void): void;
}

class CancellationSource implements RpcCancellation {
  #listeners: (() => void)[] = [];
  #cancelled = false;

  get cancelled(): boolean {
    return this.#cancelled;
  }

  onCancelled(listener: () => void): void {
    if (this.#cancelled) listener();
    else this.#listeners.push(listener);
  }

  cancel(): void {
    if (this.#cancelled) return;
    this.#cancelled = true;
    for (const listener of this.#listeners.splice(0)) listener();
  }
}

/**
 * A result that travels as JSON plus the byte arrays it references, which the
 * peer restores in place of the references.
 */
export class SerializableObjectWithBuffers {
  constructor(readonly value: unknown) {}
}

interface Pending {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
}

/** A call the extension host never answered in time. */
export class RpcTimeoutError extends Error {
  acknowledged: boolean;
  method: string;

  constructor(message: string, acknowledged: boolean, method: string) {
    super(message);
    this.acknowledged = acknowledged;
    this.method = method;
  }
}

/** A call the caller cancelled before it was answered. */
export class RpcCancelledError extends Error {
  method: string;

  constructor(method: string) {
    super(`${method} was cancelled`);
    this.method = method;
  }
}

function encodeRequest(
  type: number,
  requestId: number,
  rpcId: number,
  method: string,
  argsJson: string,
): Uint8Array {
  const methodBytes = encodeUtf8(method);
  const argsBytes = encodeUtf8(argsJson);
  const body = allocate(1 + 1 + methodBytes.length + 4 + argsBytes.length);
  writeU8(body, 0, rpcId);
  writeU8(body, 1, methodBytes.length);
  body.set(methodBytes, 2);
  writeU32BE(body, 2 + methodBytes.length, argsBytes.length);
  body.set(argsBytes, 6 + methodBytes.length);
  const message = allocate(5 + body.length);
  writeU8(message, 0, type);
  writeU32BE(message, 1, requestId >>> 0);
  message.set(body, 5);
  return message;
}

function encodeHeaderOnly(type: number, requestId: number): Uint8Array {
  const message = allocate(5);
  writeU8(message, 0, type);
  writeU32BE(message, 1, requestId >>> 0);
  return message;
}

function encodeLongStringReply(
  type: number,
  requestId: number,
  json: string,
): Uint8Array {
  const body = encodeUtf8(json);
  const message = allocate(9 + body.length);
  writeU8(message, 0, type);
  writeU32BE(message, 1, requestId >>> 0);
  writeU32BE(message, 5, body.length);
  message.set(body, 9);
  return message;
}

const BUFFER_REF = "$$ref$$";
const UNDEFINED_REF = { [BUFFER_REF]: -1 };

function stringifyWithBufferRefs(value: unknown): {
  json: string;
  buffers: Uint8Array[];
} {
  const buffers: Uint8Array[] = [];
  const json = JSON.stringify(value, (_key, item: unknown) => {
    if (item === undefined) return UNDEFINED_REF;
    if (isByteValue(item)) return { [BUFFER_REF]: buffers.push(item) - 1 };
    return item;
  });
  return { json, buffers };
}

/**
 * The JSON a reference travels in, with each reference replaced by the value
 * it stands for: the buffer at that index, or nothing for an `undefined`.
 */
function parseJsonAndRestoreBufferRefs(
  json: string,
  buffers: readonly Uint8Array[],
): unknown {
  return JSON.parse(json, (_key, value: unknown) => {
    if (value && typeof value === "object") {
      const ref = (value as Record<string, unknown>)[BUFFER_REF];
      if (typeof ref === "number") return buffers[ref];
    }
    return value;
  });
}

const ARG_JSON = 1;
const ARG_BUFFER = 2;
const ARG_OBJECT_WITH_BUFFERS = 3;
const ARG_UNDEFINED = 4;

/** Whether an argument list needs the mixed encoding the runtime reads. */
function needsMixedArgs(args: readonly unknown[]): boolean {
  return args.some(
    (arg) =>
      arg === undefined ||
      isByteValue(arg) ||
      arg instanceof SerializableObjectWithBuffers,
  );
}

/**
 * A request whose arguments each carry their own kind: JSON text, bytes, an
 * object that references bytes, or nothing at all. The runtime uses this
 * encoding whenever an argument is one the JSON encoding cannot carry, so a
 * call the host makes must use it as well.
 */
function encodeMixedRequest(
  type: number,
  requestId: number,
  rpcId: number,
  method: string,
  args: readonly unknown[],
): Uint8Array {
  const methodBytes = encodeUtf8(method);
  const parts: Uint8Array[] = [];
  let length = 3 + methodBytes.length;
  for (const arg of args) {
    let part: Uint8Array;
    if (arg === undefined) {
      part = allocate(1);
      writeU8(part, 0, ARG_UNDEFINED);
    } else if (isByteValue(arg)) {
      part = allocate(5 + arg.length);
      writeU8(part, 0, ARG_BUFFER);
      writeU32BE(part, 1, arg.length);
      part.set(arg, 5);
    } else if (arg instanceof SerializableObjectWithBuffers) {
      const { json, buffers } = stringifyWithBufferRefs(arg.value);
      const body = encodeUtf8(json);
      let size = 9 + body.length;
      for (const buffer of buffers) size += 4 + buffer.length;
      part = allocate(size);
      writeU8(part, 0, ARG_OBJECT_WITH_BUFFERS);
      writeU32BE(part, 1, buffers.length);
      writeU32BE(part, 5, body.length);
      part.set(body, 9);
      let offset = 9 + body.length;
      for (const buffer of buffers) {
        writeU32BE(part, offset, buffer.length);
        part.set(buffer, offset + 4);
        offset += 4 + buffer.length;
      }
    } else {
      const body = encodeUtf8(JSON.stringify(arg));
      part = allocate(5 + body.length);
      writeU8(part, 0, ARG_JSON);
      writeU32BE(part, 1, body.length);
      part.set(body, 5);
    }
    parts.push(part);
    length += part.length;
  }
  const message = allocate(5 + length);
  writeU8(message, 0, type);
  writeU32BE(message, 1, requestId >>> 0);
  writeU8(message, 5, rpcId);
  writeU8(message, 6, methodBytes.length);
  message.set(methodBytes, 7);
  writeU8(message, 7 + methodBytes.length, args.length);
  let offset = 8 + methodBytes.length;
  for (const part of parts) {
    message.set(part, offset);
    offset += part.length;
  }
  return message;
}

function encodeReplyOkWithBuffers(
  requestId: number,
  value: unknown,
): Uint8Array {
  const { json, buffers } = stringifyWithBufferRefs(value);
  const body = encodeUtf8(json);
  let length = 8 + body.length;
  for (const buffer of buffers) length += 4 + buffer.length;
  const message = allocate(5 + length);
  writeU8(message, 0, REPLY_OK_JSON_WITH_BUFFERS);
  writeU32BE(message, 1, requestId >>> 0);
  writeU32BE(message, 5, buffers.length);
  writeU32BE(message, 9, body.length);
  message.set(body, 13);
  let offset = 13 + body.length;
  for (const buffer of buffers) {
    writeU32BE(message, offset, buffer.length);
    message.set(buffer, offset + 4);
    offset += 4 + buffer.length;
  }
  return message;
}

function encodeReplyOk(requestId: number, result: unknown): Uint8Array {
  if (result === undefined) return encodeHeaderOnly(REPLY_OK_EMPTY, requestId);
  if (isByteValue(result)) {
    const message = allocate(9 + result.length);
    writeU8(message, 0, REPLY_OK_BUFFER);
    writeU32BE(message, 1, requestId >>> 0);
    writeU32BE(message, 5, result.length);
    message.set(result, 9);
    return message;
  }
  if (result instanceof SerializableObjectWithBuffers) {
    return encodeReplyOkWithBuffers(requestId, result.value);
  }
  return encodeLongStringReply(
    REPLY_OK_JSON,
    requestId,
    JSON.stringify(result),
  );
}

function encodeReplyError(requestId: number, error: unknown): Uint8Array {
  if (error === undefined) return encodeHeaderOnly(REPLY_ERR_EMPTY, requestId);
  const details = error as {
    name?: string;
    message?: string;
    stack?: string;
  } | null;
  return encodeLongStringReply(
    REPLY_ERR,
    requestId,
    JSON.stringify({
      $isError: true,
      name: details?.name ?? "Error",
      message: details?.message ?? String(error),
      stack: details?.stack,
    }),
  );
}

export class Rpc {
  #channel: RpcChannel;
  #nextRequestId = 0;
  #pending = new Map<string, Pending>();
  #acknowledged = new Set<string>();
  #inbound = new Map<string, CancellationSource>();
  #honorCancellation: boolean;

  dispatch: RpcDispatch;

  constructor(
    channel: RpcChannel,
    { dispatch = () => undefined, honorCancellation = false }: RpcOptions = {},
  ) {
    this.#channel = channel;
    this.#honorCancellation = honorCancellation;
    this.dispatch = dispatch;
    channel.onRegular((bytes) => this.#receive(bytes));
    channel.onClose(() => {
      const error = new Error(`${channel.label}: connection closed`);
      for (const pending of this.#pending.values()) pending.reject(error);
      this.#pending.clear();
      this.#inbound.clear();
    });
  }

  call<T = unknown>(
    nid: number,
    method: string,
    args: unknown,
    { cancellation = false, timeoutMs = 60000, signal }: CallOptions = {},
  ): Promise<T> {
    const requestId = ++this.#nextRequestId;
    const key = String(requestId);
    const label = `${NAME_BY_NID[nid] ?? nid}.${method}`;
    const list = Array.isArray(args) ? (args as readonly unknown[]) : null;
    const message =
      list && needsMixedArgs(list)
        ? encodeMixedRequest(
            cancellation ? MIXED_ARGS_WITH_CANCELLATION : MIXED_ARGS,
            requestId,
            nid,
            method,
            list,
          )
        : encodeRequest(
            cancellation ? REQUEST_WITH_CANCELLATION : REQUEST,
            requestId,
            nid,
            method,
            JSON.stringify(args),
          );
    return new Promise<T>((resolve, reject) => {
      if (signal?.aborted) {
        reject(new RpcCancelledError(label));
        return;
      }
      const onAbort = () => {
        if (!this.#pending.delete(key)) return;
        clearTimeout(timer);
        this.#channel.send(encodeHeaderOnly(CANCEL, requestId));
        reject(new RpcCancelledError(label));
      };
      const timer = setTimeout(() => {
        if (!this.#pending.delete(key)) return;
        signal?.removeEventListener("abort", onAbort);
        const acknowledged = this.#acknowledged.has(key);
        reject(
          new RpcTimeoutError(
            `${label} timed out (acknowledged=${acknowledged})`,
            acknowledged,
            label,
          ),
        );
      }, timeoutMs);
      signal?.addEventListener("abort", onAbort, { once: true });
      this.#pending.set(key, {
        resolve: (value) => {
          clearTimeout(timer);
          signal?.removeEventListener("abort", onAbort);
          resolve(value as T);
        },
        reject: (error) => {
          clearTimeout(timer);
          signal?.removeEventListener("abort", onAbort);
          reject(error);
        },
      });
      this.#channel.send(message);
    });
  }

  #settle(requestId: number, settle: (pending: Pending) => void): void {
    const key = String(requestId);
    const pending = this.#pending.get(key);
    if (!pending) return;
    this.#pending.delete(key);
    settle(pending);
  }

  #receive(bytes: Uint8Array): void {
    if (bytes.length < 5) return;
    const type = readU8(bytes, 0);
    const requestId = readU32BE(bytes, 1);
    let offset = 5;
    if (type === ACKNOWLEDGED) {
      this.#acknowledged.add(String(requestId));
      return;
    }
    switch (type) {
      case REQUEST:
      case REQUEST_WITH_CANCELLATION:
      case MIXED_ARGS:
      case MIXED_ARGS_WITH_CANCELLATION: {
        const nid = readU8(bytes, offset);
        offset += 1;
        const methodLength = readU8(bytes, offset);
        offset += 1;
        const method = decodeUtf8(bytes, offset, offset + methodLength);
        offset += methodLength;
        let args: unknown;
        if (type === REQUEST || type === REQUEST_WITH_CANCELLATION) {
          const argsLength = readU32BE(bytes, offset);
          offset += 4;
          args = JSON.parse(decodeUtf8(bytes, offset, offset + argsLength));
        } else {
          const count = readU8(bytes, offset);
          offset += 1;
          const mixed: unknown[] = [];
          for (let index = 0; index < count; index++) {
            const argumentType = readU8(bytes, offset);
            offset += 1;
            if (argumentType === 1) {
              const length = readU32BE(bytes, offset);
              offset += 4;
              mixed.push(
                JSON.parse(decodeUtf8(bytes, offset, offset + length)),
              );
              offset += length;
            } else if (argumentType === 2) {
              const length = readU32BE(bytes, offset);
              offset += 4;
              mixed.push(bytes.subarray(offset, offset + length));
              offset += length;
            } else if (argumentType === 3) {
              const bufferCount = readU32BE(bytes, offset);
              offset += 4;
              const jsonLength = readU32BE(bytes, offset);
              offset += 4;
              const json = decodeUtf8(bytes, offset, offset + jsonLength);
              offset += jsonLength;
              const buffers: Uint8Array[] = [];
              for (let skip = 0; skip < bufferCount; skip++) {
                const length = readU32BE(bytes, offset);
                offset += 4;
                buffers.push(bytes.subarray(offset, offset + length));
                offset += length;
              }
              mixed.push(
                new SerializableObjectWithBuffers(
                  parseJsonAndRestoreBufferRefs(json, buffers),
                ),
              );
            } else {
              mixed.push(undefined);
            }
          }
          args = mixed;
        }
        this.#handleRequest(
          requestId,
          nid,
          method,
          args,
          type === REQUEST_WITH_CANCELLATION ||
            type === MIXED_ARGS_WITH_CANCELLATION,
        );
        return;
      }
      case CANCEL: {
        this.#inbound.get(String(requestId))?.cancel();
        return;
      }
      case REPLY_OK_EMPTY:
        this.#settle(requestId, (pending) => pending.resolve(undefined));
        return;
      case REPLY_OK_BUFFER: {
        const length = readU32BE(bytes, offset);
        offset += 4;
        this.#settle(requestId, (pending) =>
          pending.resolve(bytes.subarray(offset, offset + length)),
        );
        return;
      }
      case REPLY_OK_JSON: {
        const length = readU32BE(bytes, offset);
        offset += 4;
        const json = decodeUtf8(bytes, offset, offset + length);
        this.#settle(requestId, (pending) => pending.resolve(JSON.parse(json)));
        return;
      }
      case REPLY_OK_JSON_WITH_BUFFERS: {
        const bufferCount = readU32BE(bytes, offset);
        offset += 4;
        const jsonLength = readU32BE(bytes, offset);
        offset += 4;
        const json = decodeUtf8(bytes, offset, offset + jsonLength);
        offset += jsonLength;
        const buffers: Uint8Array[] = [];
        for (let skip = 0; skip < bufferCount; skip++) {
          const length = readU32BE(bytes, offset);
          offset += 4;
          buffers.push(bytes.subarray(offset, offset + length));
          offset += length;
        }
        this.#settle(requestId, (pending) =>
          pending.resolve(
            new SerializableObjectWithBuffers(
              parseJsonAndRestoreBufferRefs(json, buffers),
            ),
          ),
        );
        return;
      }
      case REPLY_ERR: {
        const length = readU32BE(bytes, offset);
        offset += 4;
        const payload = JSON.parse(
          decodeUtf8(bytes, offset, offset + length),
        ) as { message?: string; name?: string; stack?: string } | null;
        this.#settle(requestId, (pending) => {
          const error = new Error(
            payload?.message ?? "extension host call failed",
          );
          if (payload?.name) error.name = payload.name;
          if (payload?.stack) error.stack = payload.stack;
          pending.reject(error);
        });
        return;
      }
      case REPLY_ERR_EMPTY:
        this.#settle(requestId, (pending) =>
          pending.reject(new Error("extension host call failed")),
        );
        return;
      default:
        return;
    }
  }

  #handleRequest(
    requestId: number,
    nid: number,
    method: string,
    args: unknown,
    cancellable: boolean,
  ): void {
    // The extension host expects an acknowledgement before the reply.
    this.#channel.send(encodeHeaderOnly(ACKNOWLEDGED, requestId));
    const key = String(requestId);
    let cancellation: CancellationSource | undefined;
    if (cancellable && this.#honorCancellation) {
      cancellation = new CancellationSource();
      this.#inbound.set(key, cancellation);
    }
    Promise.resolve()
      .then(() => this.dispatch(nid, method, args, cancellation))
      .then(
        (result) => this.#reply(key, () => encodeReplyOk(requestId, result)),
        (error: unknown) =>
          this.#reply(key, () => encodeReplyError(requestId, error)),
      );
  }

  #reply(key: string, encode: () => Uint8Array): void {
    const cancellation = this.#inbound.get(key);
    this.#inbound.delete(key);
    // The peer keeps a cancelled call pending, so a late reply would still
    // reach its code: a released call is never answered.
    if (cancellation?.cancelled) return;
    this.#channel.send(encode());
  }
}
