/**
 * Raw-byte sidecar (change add-agent-notebook-mvp, task 3.3).
 *
 * Spec (specs/agent-engine-adapters, "Raw-byte persistence discipline"):
 * bytes received for a run are persisted EXACTLY as received, before any
 * normalization — line splitting, \r-stripping, and JSON parsing happen only
 * above this layer (in the engine adapters), so the persisted byte length
 * always remains a valid replay offset into the server's run log (design D5:
 * the client's resume point is the byte length of its persisted sidecar).
 *
 * Flush policy: bounded debounce — writes coalesce while bytes keep
 * arriving, but the oldest unflushed byte never waits longer than
 * `maxWaitMs` (design risk "sidecar flush lag widens the replay window":
 * bounded debounce, forced flush on run-end/pagehide is wired by task 8.2
 * through the explicit flush()/close() below).
 *
 * Transport-agnostic: persistence targets plug in as a SidecarSink (the
 * workspace file API binding lands with task 8.1). Writes are serialized
 * through an internal promise chain, so sink order === append order, and
 * `persistedLength` counts only bytes the sink has ACKED — never bytes
 * merely in flight (an un-acked tail is simply re-sent by the server, per
 * the exactly-once rule in design D5).
 */

/** Persistence target: receives verbatim byte chunks in append order. */
export interface SidecarSink {
  write(chunk: Uint8Array): void | Promise<void>;
}

export interface RawByteSidecarOptions {
  sink: SidecarSink;
  /** Quiet period before a coalesced write; default 250 ms. */
  debounceMs?: number;
  /** Hard bound on how long the oldest unflushed byte may wait; default 2000 ms. */
  maxWaitMs?: number;
}

export const DEFAULT_SIDECAR_DEBOUNCE_MS = 250;
export const DEFAULT_SIDECAR_MAX_WAIT_MS = 2000;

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

export class RawByteSidecar {
  readonly #sink: SidecarSink;
  readonly #debounceMs: number;
  readonly #maxWaitMs: number;

  #pending: Uint8Array[] = [];
  #pendingBytes = 0;
  #receivedBytes = 0;
  #persistedBytes = 0;
  /** When the oldest currently-pending byte arrived (bounded-debounce clock). */
  #firstPendingAt: number | null = null;
  #timer: ReturnType<typeof setTimeout> | null = null;
  /** Serializes sink writes; guarded so one failure cannot wedge the queue. */
  #chain: Promise<void> = Promise.resolve();
  #lastError: unknown;
  #closed = false;

  constructor(options: RawByteSidecarOptions) {
    const debounceMs = options.debounceMs ?? DEFAULT_SIDECAR_DEBOUNCE_MS;
    const maxWaitMs = options.maxWaitMs ?? DEFAULT_SIDECAR_MAX_WAIT_MS;
    if (!Number.isInteger(debounceMs) || debounceMs <= 0) {
      throw new RangeError(`RawByteSidecar: debounceMs must be a positive integer, got ${debounceMs}`);
    }
    if (!Number.isInteger(maxWaitMs) || maxWaitMs <= 0) {
      throw new RangeError(`RawByteSidecar: maxWaitMs must be a positive integer, got ${maxWaitMs}`);
    }
    if (maxWaitMs < debounceMs) {
      throw new RangeError(`RawByteSidecar: maxWaitMs (${maxWaitMs}) must be >= debounceMs (${debounceMs})`);
    }
    this.#sink = options.sink;
    this.#debounceMs = debounceMs;
    this.#maxWaitMs = maxWaitMs;
  }

  /** Total bytes ever appended (received off the channel). */
  get receivedLength(): number {
    return this.#receivedBytes;
  }

  /**
   * Bytes ACKED by the sink. This is the resume offset the runtime carries
   * when reattaching mid-run (design D5 exactly-once rule); it never exceeds
   * receivedLength.
   */
  get persistedLength(): number {
    return this.#persistedBytes;
  }

  /** Appended but not yet handed to the sink. */
  get pendingLength(): number {
    return this.#pendingBytes;
  }

  get closed(): boolean {
    return this.#closed;
  }

  /** Most recent sink failure (peek without consuming; flush() rethrows once). */
  get lastError(): unknown {
    return this.#lastError;
  }

  /**
   * Append received bytes VERBATIM (including \r\n — the adapter layer above
   * is the only place normalization may happen). The input is copied, so a
   * caller reusing its receive buffer cannot mutate what will be persisted.
   * Empty appends are no-ops.
   */
  append(bytes: Uint8Array): void {
    if (this.#closed) {
      throw new Error("RawByteSidecar: append() after close()");
    }
    if (bytes.length === 0) return;
    this.#pending.push(bytes.slice());
    this.#pendingBytes += bytes.length;
    this.#receivedBytes += bytes.length;
    this.#scheduleFlush();
  }

  /**
   * Explicit flush (run-end, pagehide, reattach): hands all pending bytes to
   * the sink immediately and resolves once every queued write is ACKed.
   * Rejects with the most recent sink error (surfaced once), so callers can
   * decide policy; pending counters are unaffected by the rejection.
   */
  async flush(): Promise<void> {
    this.#clearTimer();
    if (this.#pendingBytes > 0) {
      const chunks = this.#pending;
      this.#pending = [];
      this.#pendingBytes = 0;
      this.#firstPendingAt = null;
      this.#enqueueWrite(concatBytes(chunks));
    }
    await this.#chain;
    if (this.#lastError !== undefined) {
      const error = this.#lastError;
      this.#lastError = undefined;
      throw error;
    }
  }

  /** Mark closed and flush the tail; append() afterwards throws. */
  async close(): Promise<void> {
    this.#closed = true;
    await this.flush();
  }

  #enqueueWrite(merged: Uint8Array): void {
    // The link never rejects: failures re-queue the chunk at the FRONT of
    // pending, so persisted bytes always remain a contiguous prefix of
    // received bytes (a valid replay offset, design D5). Retries ride the
    // next append's debounce cycle or the next explicit flush(); the error
    // surfaces through lastError / the next flush() (once).
    this.#chain = this.#chain.then(async () => {
      try {
        await this.#sink.write(merged);
        this.#persistedBytes += merged.length;
      } catch (error) {
        this.#lastError = error;
        this.#pending.unshift(merged);
        this.#pendingBytes += merged.length;
        if (this.#firstPendingAt === null) this.#firstPendingAt = Date.now();
      }
    });
  }

  /** Bounded debounce: restart the quiet timer, but honor the maxWait bound. */
  #scheduleFlush(): void {
    const now = Date.now();
    if (this.#firstPendingAt === null) this.#firstPendingAt = now;
    if (now - this.#firstPendingAt >= this.#maxWaitMs) {
      // Oldest pending byte hit the bound: flush now, mid-stream.
      this.flush().catch((error: unknown) => {
        this.#lastError = error;
      });
      return;
    }
    this.#clearTimer();
    this.#timer = setTimeout(() => {
      this.#timer = null;
      this.flush().catch((error: unknown) => {
        this.#lastError = error;
      });
    }, this.#debounceMs);
  }

  #clearTimer(): void {
    if (this.#timer !== null) {
      clearTimeout(this.#timer);
      this.#timer = null;
    }
  }
}
