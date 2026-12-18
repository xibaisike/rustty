/**
 * Byte helpers for the protocol modules. Node keeps producing Buffers, so the
 * relay and its tests observe the values they always did; the browser host,
 * which has no Buffer, gets plain Uint8Arrays from the same code.
 */
type NodeBytes = Uint8Array & {
  toString(encoding: string, start?: number, end?: number): string;
};

interface NodeBufferConstructor {
  alloc(size: number): NodeBytes;
  concat(chunks: readonly Uint8Array[]): NodeBytes;
  from(value: string | ArrayLike<number>, encoding?: string): NodeBytes;
  isBuffer(value: unknown): boolean;
}

const nodeBuffer = (globalThis as { Buffer?: NodeBufferConstructor }).Buffer;

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export function allocate(size: number): Uint8Array {
  return nodeBuffer ? nodeBuffer.alloc(size) : new Uint8Array(size);
}

export function concat(chunks: readonly Uint8Array[]): Uint8Array {
  if (nodeBuffer) return nodeBuffer.concat(chunks);
  let length = 0;
  for (const chunk of chunks) length += chunk.length;
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  return bytes;
}

export function encodeUtf8(text: string): Uint8Array {
  return nodeBuffer ? nodeBuffer.from(text, "utf8") : encoder.encode(text);
}

export function copyBytes(bytes: Uint8Array): Uint8Array {
  return nodeBuffer ? nodeBuffer.from(bytes) : bytes.slice();
}

export function decodeUtf8(
  bytes: Uint8Array,
  start = 0,
  end = bytes.length,
): string {
  if (nodeBuffer?.isBuffer(bytes))
    return (bytes as NodeBytes).toString("utf8", start, end);
  return decoder.decode(bytes.subarray(start, end));
}

/**
 * Values the wire encodes as raw bytes. A node Buffer is a byte array too, so
 * one rule covers both environments and the browser host's byte results are
 * encoded the same way under test.
 */
export function isByteValue(value: unknown): value is Uint8Array {
  return value instanceof Uint8Array;
}

export function readU8(bytes: Uint8Array, offset: number): number {
  return bytes[offset];
}

export function readU32BE(bytes: Uint8Array, offset: number): number {
  return (
    ((bytes[offset] << 24) |
      (bytes[offset + 1] << 16) |
      (bytes[offset + 2] << 8) |
      bytes[offset + 3]) >>>
    0
  );
}

export function writeU8(
  bytes: Uint8Array,
  offset: number,
  value: number,
): void {
  bytes[offset] = value & 0xff;
}

export function writeU32BE(
  bytes: Uint8Array,
  offset: number,
  value: number,
): void {
  bytes[offset] = (value >>> 24) & 0xff;
  bytes[offset + 1] = (value >>> 16) & 0xff;
  bytes[offset + 2] = (value >>> 8) & 0xff;
  bytes[offset + 3] = value & 0xff;
}
