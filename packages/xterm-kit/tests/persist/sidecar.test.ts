/**
 * Raw-byte sidecar tests (task 3.3).
 *
 * Required assertions: persisted bytes are BYTE-IDENTICAL to received bytes
 * (including \r\n), and persisted length never exceeds received length.
 * Plus the flush policy: coalesced bounded-debounce auto-flush, explicit
 * flush(), write ordering/ack semantics, failure re-queue (persisted stays
 * a contiguous prefix), and close().
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { RawByteSidecar, type SidecarSink } from "../../src/persist/sidecar";
import { fixtureBytes, fixtureBytesCrlf } from "../helpers/fixtures";

function concatBytes(chunks: Uint8Array[]): Uint8Array {
  let total = 0;
  for (const chunk of chunks) total += chunk.length;
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.length;
  }
  return merged;
}

function createMemorySink() {
  const writes: Uint8Array[] = [];
  const sink: SidecarSink = {
    write: (chunk) => {
      writes.push(chunk);
    },
  };
  return { sink, writes, bytes: () => concatBytes(writes) };
}

function createDeferredSink() {
  const queue: { chunk: Uint8Array; resolve: () => void; reject: (error: unknown) => void }[] = [];
  const sink: SidecarSink = {
    write: (chunk) =>
      new Promise<void>((resolve, reject) => {
        queue.push({ chunk, resolve, reject });
      }),
  };
  return { sink, queue };
}

function createFailFirstSink(failures: number) {
  const writes: Uint8Array[] = [];
  let remaining = failures;
  const sink: SidecarSink = {
    write: (chunk) => {
      if (remaining > 0) {
        remaining -= 1;
        return Promise.reject(new Error("disk full"));
      }
      writes.push(chunk);
      return undefined;
    },
  };
  return { sink, writes, bytes: () => concatBytes(writes) };
}

function splitIntoChunks(bytes: Uint8Array, sizes: number[]): Uint8Array[] {
  const chunks: Uint8Array[] = [];
  let offset = 0;
  let index = 0;
  while (offset < bytes.length) {
    const size = sizes[index % sizes.length];
    index += 1;
    chunks.push(bytes.subarray(offset, Math.min(offset + size, bytes.length)));
    offset += size;
  }
  return chunks;
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("RawByteSidecar — verbatim persistence (task 3.3)", () => {
  it("persisted bytes are byte-identical to received bytes, including \\r\\n", async () => {
    const input = fixtureBytesCrlf("successTools"); // every \n carried as \r\n
    expect(input.length).toBeGreaterThan(0);
    const memory = createMemorySink();
    const sidecar = new RawByteSidecar({ sink: memory.sink, debounceMs: 1000, maxWaitMs: 5000 });

    // Ragged chunking that straddles \r\n pairs; advance just 1ms per chunk
    // (total well under the debounce/bound) so NOTHING auto-flushes before
    // the explicit flush.
    for (const chunk of splitIntoChunks(input, [1, 7, 29, 97, 251])) {
      sidecar.append(chunk);
      await vi.advanceTimersByTimeAsync(1);
    }
    expect(memory.writes).toHaveLength(0);
    expect(sidecar.persistedLength).toBe(0);
    expect(sidecar.receivedLength).toBe(input.length);

    await sidecar.flush();
    expect(memory.bytes()).toEqual(input); // deep byte equality
    // \r bytes survived verbatim (not stripped — normalization lives above)
    const crIn = input.filter((byte) => byte === 0x0d).length;
    const crOut = memory.bytes().filter((byte) => byte === 0x0d).length;
    expect(crIn).toBeGreaterThan(0);
    expect(crOut).toBe(crIn);
    expect(sidecar.persistedLength).toBe(input.length);
  });

  it("persists the plain-LF fixture identically too", async () => {
    const input = fixtureBytes("errorAuth");
    const memory = createMemorySink();
    const sidecar = new RawByteSidecar({ sink: memory.sink });
    for (const chunk of splitIntoChunks(input, [3, 64, 1])) sidecar.append(chunk);
    await sidecar.flush();
    expect(memory.bytes()).toEqual(input);
    expect(sidecar.persistedLength).toBe(input.length);
  });

  it("copies appended bytes so caller buffer reuse cannot mutate the sidecar", async () => {
    const buffer = new Uint8Array([1, 2, 3, 4]);
    const memory = createMemorySink();
    const sidecar = new RawByteSidecar({ sink: memory.sink });
    sidecar.append(buffer);
    buffer[0] = 99; // caller mutates its receive buffer after handing it over
    buffer[3] = 98;
    await sidecar.flush();
    expect(memory.bytes()).toEqual(new Uint8Array([1, 2, 3, 4]));
  });

  it("ignores empty appends", async () => {
    const memory = createMemorySink();
    const sidecar = new RawByteSidecar({ sink: memory.sink });
    sidecar.append(new Uint8Array(0));
    expect(sidecar.receivedLength).toBe(0);
    expect(sidecar.pendingLength).toBe(0);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(memory.writes).toHaveLength(0);
  });

  it("persisted length never exceeds received length (mixed auto-flush stress)", async () => {
    const memory = createMemorySink();
    const sidecar = new RawByteSidecar({ sink: memory.sink, debounceMs: 20, maxWaitMs: 60 });
    const input: number[] = [];
    const chunks = splitIntoChunks(fixtureBytes("successTools"), [13, 29, 71]);
    for (let round = 0; round < 3; round += 1) {
      for (const chunk of chunks) {
        sidecar.append(chunk);
        for (const byte of chunk) input.push(byte);
        await vi.advanceTimersByTimeAsync(5); // debounce + bounded flushes fire mid-stream
        expect(sidecar.persistedLength).toBeLessThanOrEqual(sidecar.receivedLength);
        expect(sidecar.persistedLength + sidecar.pendingLength).toBeLessThanOrEqual(sidecar.receivedLength);
      }
    }
    await sidecar.flush();
    expect(sidecar.persistedLength).toBe(sidecar.receivedLength);
    expect(sidecar.persistedLength).toBe(input.length);
    expect(memory.bytes()).toEqual(Uint8Array.from(input));
  });
});

describe("RawByteSidecar — bounded-debounce flush policy (task 3.3)", () => {
  it("coalesces appends within the debounce window into one write", async () => {
    const memory = createMemorySink();
    const sidecar = new RawByteSidecar({ sink: memory.sink, debounceMs: 50, maxWaitMs: 5000 });
    sidecar.append(new Uint8Array([1, 2]));
    await vi.advanceTimersByTimeAsync(10);
    sidecar.append(new Uint8Array([3]));
    await vi.advanceTimersByTimeAsync(10);
    sidecar.append(new Uint8Array([4, 5]));
    await vi.advanceTimersByTimeAsync(49);
    expect(memory.writes).toHaveLength(0); // timer kept resetting
    await vi.advanceTimersByTimeAsync(1);
    expect(memory.writes).toHaveLength(1); // one coalesced write
    expect(memory.bytes()).toEqual(new Uint8Array([1, 2, 3, 4, 5]));
    expect(sidecar.persistedLength).toBe(5);
  });

  it("the maxWait bound forces a flush while appends keep arriving", async () => {
    const memory = createMemorySink();
    const sidecar = new RawByteSidecar({ sink: memory.sink, debounceMs: 100, maxWaitMs: 250 });
    // Append every 40ms: the 100ms debounce would NEVER fire, so any write
    // before quiescence can only come from the 250ms bound.
    for (let i = 0; i < 8; i += 1) {
      sidecar.append(new Uint8Array(10).fill(i + 1));
      if (i < 7) await vi.advanceTimersByTimeAsync(40);
    }
    // t=280 since first pending byte: the append at t>=250 forced a flush
    await vi.advanceTimersByTimeAsync(1); // let the forced write be issued + ACKed
    expect(memory.writes.length).toBeGreaterThanOrEqual(1);
    const persistedMidStream = sidecar.persistedLength;
    expect(persistedMidStream).toBeGreaterThan(0);
    expect(persistedMidStream).toBeLessThanOrEqual(sidecar.receivedLength);
    await sidecar.flush();
    expect(sidecar.persistedLength).toBe(80);
    expect(memory.bytes()).toEqual(concatBytes([0, 1, 2, 3, 4, 5, 6, 7].map((i) => new Uint8Array(10).fill(i + 1))));
  });

  it("explicit flush() persists immediately without any timer", async () => {
    const memory = createMemorySink();
    const sidecar = new RawByteSidecar({ sink: memory.sink, debounceMs: 10_000, maxWaitMs: 20_000 });
    sidecar.append(new Uint8Array([9, 8, 7]));
    await sidecar.flush(); // no timer advance at all
    expect(memory.bytes()).toEqual(new Uint8Array([9, 8, 7]));
    expect(sidecar.persistedLength).toBe(3);
    // flush with nothing pending is a cheap no-op
    const writeCount = memory.writes.length;
    await sidecar.flush();
    expect(memory.writes).toHaveLength(writeCount);
  });

  it("close() flushes the tail and rejects later appends", async () => {
    const memory = createMemorySink();
    const sidecar = new RawByteSidecar({ sink: memory.sink, debounceMs: 1000, maxWaitMs: 2000 });
    sidecar.append(new Uint8Array([1, 2, 3]));
    await sidecar.close();
    expect(sidecar.closed).toBe(true);
    expect(memory.bytes()).toEqual(new Uint8Array([1, 2, 3]));
    expect(sidecar.persistedLength).toBe(sidecar.receivedLength);
    expect(() => sidecar.append(new Uint8Array([4]))).toThrow(/after close/);
  });

  it("validates its flush-policy configuration", () => {
    const { sink } = createMemorySink();
    expect(() => new RawByteSidecar({ sink, debounceMs: 0 })).toThrow(RangeError);
    expect(() => new RawByteSidecar({ sink, debounceMs: 1.5 })).toThrow(RangeError);
    expect(() => new RawByteSidecar({ sink, maxWaitMs: -1 })).toThrow(RangeError);
    expect(() => new RawByteSidecar({ sink, debounceMs: 100, maxWaitMs: 50 })).toThrow(RangeError);
    expect(() => new RawByteSidecar({ sink, debounceMs: 100, maxWaitMs: 100 })).not.toThrow();
  });
});

describe("RawByteSidecar — ack, ordering, and failure semantics", () => {
  beforeEach(() => {
    vi.useRealTimers(); // this block drives deferred promises, not clocks
  });

  it("persistedLength counts only sink-ACKed bytes and writes stay in order", async () => {
    const { sink, queue } = createDeferredSink();
    const sidecar = new RawByteSidecar({ sink });
    const bytesA = new Uint8Array([1, 2, 3, 4]);
    const bytesB = new Uint8Array([5, 6]);
    sidecar.append(bytesA);
    const first = sidecar.flush();
    sidecar.append(bytesB);
    const second = sidecar.flush();

    // Serialized chain: write B is not even issued until write A is ACKed.
    await Promise.resolve(); // let the chain issue write A
    expect(queue).toHaveLength(1);
    expect(queue[0]?.chunk).toEqual(bytesA);
    expect(sidecar.persistedLength).toBe(0); // in flight ≠ persisted

    queue[0]?.resolve();
    await first;
    await Promise.resolve(); // let the chain issue write B
    expect(sidecar.persistedLength).toBe(bytesA.length);
    expect(queue).toHaveLength(2);
    expect(queue[1]?.chunk).toEqual(bytesB);

    queue[1]?.resolve();
    await second;
    expect(sidecar.persistedLength).toBe(bytesA.length + bytesB.length);
    expect(sidecar.pendingLength).toBe(0);
    await sidecar.close();
  });

  it("a failed write re-queues at the front: persisted stays a contiguous prefix", async () => {
    const failure = createFailFirstSink(1);
    const sidecar = new RawByteSidecar({ sink: failure.sink, debounceMs: 50, maxWaitMs: 1000 });
    sidecar.append(new Uint8Array([1, 2, 3]));
    await expect(sidecar.flush()).rejects.toThrow("disk full"); // surfaced once
    expect(sidecar.persistedLength).toBe(0); // nothing ACKed
    expect(sidecar.pendingLength).toBe(3); // re-queued, not lost
    expect(sidecar.lastError).toBeUndefined(); // the throw consumed it

    sidecar.append(new Uint8Array([4, 5]));
    await sidecar.flush();
    expect(sidecar.persistedLength).toBe(5);
    expect(sidecar.receivedLength).toBe(5);
    expect(failure.bytes()).toEqual(new Uint8Array([1, 2, 3, 4, 5])); // order intact across the retry
    await sidecar.close();
  });
});
