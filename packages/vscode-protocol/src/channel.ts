// Channel IPC encoding used on the management connection.
import {
  allocate,
  concat,
  decodeUtf8,
  encodeUtf8,
  isByteValue,
  readU8,
  writeU8,
} from "./bytes.js";
import { asRecord } from "./protocol.js";
import type { Wire } from "./wire.js";

const DATA_TYPE = Object.freeze({
  Undefined: 0,
  String: 1,
  Buffer: 2,
  VSBuffer: 3,
  Array: 4,
  Object: 5,
  Int: 6,
});

/** The read cursor `deserialize` advances. */
export interface ReadState {
  position: number;
}

interface Pending {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
}

function typeChunk(type: number): Uint8Array {
  const chunk = allocate(1);
  writeU8(chunk, 0, type);
  return chunk;
}

function writeVariableLength(chunks: Uint8Array[], value: number): void {
  if (value === 0) {
    chunks.push(allocate(1));
    return;
  }
  const bytes = [];
  for (let rest = value; rest !== 0; rest = rest >>> 7) {
    bytes.push(rest & 127);
    if (rest >>> 7 > 0) bytes[bytes.length - 1] |= 128;
  }
  const chunk = allocate(bytes.length);
  for (let index = 0; index < bytes.length; index++)
    writeU8(chunk, index, bytes[index]);
  chunks.push(chunk);
}

function readVariableLength(bytes: Uint8Array, state: ReadState): number {
  let value = 0;
  let shift = 0;
  for (;;) {
    const byte = readU8(bytes, state.position++);
    value |= (byte & 127) << shift;
    shift += 7;
    if (!(byte & 128)) break;
  }
  return value >>> 0;
}

export function serialize(
  value: unknown,
  chunks: Uint8Array[] = [],
): Uint8Array {
  if (value === undefined) {
    chunks.push(typeChunk(DATA_TYPE.Undefined));
  } else if (typeof value === "string") {
    const body = encodeUtf8(value);
    chunks.push(typeChunk(DATA_TYPE.String));
    writeVariableLength(chunks, body.length);
    chunks.push(body);
  } else if (isByteValue(value)) {
    chunks.push(typeChunk(DATA_TYPE.Buffer));
    writeVariableLength(chunks, value.length);
    chunks.push(value);
  } else if (Array.isArray(value)) {
    chunks.push(typeChunk(DATA_TYPE.Array));
    writeVariableLength(chunks, value.length);
    for (const element of value) serialize(element, chunks);
  } else if (typeof value === "number" && (value | 0) === value) {
    chunks.push(typeChunk(DATA_TYPE.Int));
    writeVariableLength(chunks, value);
  } else {
    const body = encodeUtf8(JSON.stringify(value));
    chunks.push(typeChunk(DATA_TYPE.Object));
    writeVariableLength(chunks, body.length);
    chunks.push(body);
  }
  return concat(chunks);
}

export function deserialize(bytes: Uint8Array, state: ReadState): unknown {
  const type = readU8(bytes, state.position);
  state.position += 1;
  switch (type) {
    case DATA_TYPE.Undefined:
      return undefined;
    case DATA_TYPE.String: {
      const length = readVariableLength(bytes, state);
      const text = decodeUtf8(bytes, state.position, state.position + length);
      state.position += length;
      return text;
    }
    case DATA_TYPE.Buffer:
    case DATA_TYPE.VSBuffer: {
      const length = readVariableLength(bytes, state);
      const body = bytes.subarray(state.position, state.position + length);
      state.position += length;
      return body;
    }
    case DATA_TYPE.Array: {
      const length = readVariableLength(bytes, state);
      const items: unknown[] = [];
      for (let index = 0; index < length; index++)
        items.push(deserialize(bytes, state));
      return items;
    }
    case DATA_TYPE.Object: {
      const length = readVariableLength(bytes, state);
      const text = decodeUtf8(bytes, state.position, state.position + length);
      state.position += length;
      return JSON.parse(text);
    }
    case DATA_TYPE.Int:
      return readVariableLength(bytes, state);
    default:
      throw new Error(`Unknown channel data type ${type}`);
  }
}

export function decodeMessage(bytes: Uint8Array): {
  header: unknown;
  body: unknown;
} {
  const state = { position: 0 };
  const header = deserialize(bytes, state);
  const body = deserialize(bytes, state);
  return { header, body };
}

export class ChannelClient {
  #wire: Wire;
  #label: string;
  #nextId = 0;
  #pending = new Map<number, Pending>();
  #initialized: Promise<unknown>;
  #resolveInitialized!: (value: unknown) => void;
  #rejectInitialized!: (error: Error) => void;

  /** Messages the channel pushed that no call is waiting for. */
  inbound: { undecodable?: string; header?: unknown; body?: unknown }[] = [];

  constructor(wire: Wire, label: string) {
    this.#wire = wire;
    this.#label = label;
    this.#initialized = new Promise((resolve, reject) => {
      this.#resolveInitialized = resolve;
      this.#rejectInitialized = reject;
    });
    this.#initialized.catch(() => {});
    wire.onRegular((bytes) => this.#receive(bytes));
    wire.onClose(() =>
      this.#rejectInitialized(new Error(`${label}: connection closed`)),
    );
  }

  get initialized(): Promise<unknown> {
    return this.#initialized;
  }

  call<T = unknown>(
    channelName: string,
    name: string,
    argument: unknown,
    timeoutMs = 30000,
  ): Promise<T> {
    const id = ++this.#nextId;
    const payload = concat([
      serialize([100, id, channelName, name]),
      serialize(argument),
    ]);
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.#pending.delete(id);
        reject(new Error(`${this.#label}: ${channelName}.${name} timed out`));
      }, timeoutMs);
      this.#pending.set(id, {
        resolve: (value) => {
          clearTimeout(timer);
          resolve(value as T);
        },
        reject: (error) => {
          clearTimeout(timer);
          reject(error);
        },
      });
      this.#wire.send(payload);
    });
  }

  #receive(bytes: Uint8Array): void {
    let message: { header: unknown; body: unknown };
    try {
      message = decodeMessage(bytes);
    } catch (error) {
      this.inbound.push({ undecodable: (error as Error)?.message });
      return;
    }
    const { header, body } = message;
    if (!Array.isArray(header)) {
      this.inbound.push({ header, body });
      return;
    }
    if (header[0] === 200) {
      this.#resolveInitialized(header);
      return;
    }
    if (header[0] === 201 || header[0] === 202 || header[0] === 203) {
      const pending = this.#pending.get(header[1]);
      if (!pending) return;
      this.#pending.delete(header[1]);
      if (header[0] === 201) {
        pending.resolve(body);
        return;
      }
      const failure = asRecord(body);
      const error = new Error(
        (failure?.message as string | undefined) ?? "channel call failed",
      );
      if (failure?.name) error.name = failure.name as string;
      if (failure?.stack)
        error.stack = Array.isArray(failure.stack)
          ? failure.stack.join("\n")
          : (failure.stack as string);
      pending.reject(error);
      return;
    }
    this.inbound.push({ header, body });
  }
}
