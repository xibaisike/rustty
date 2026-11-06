/**
 * Mock replay adapter (change add-agent-notebook-mvp, task 3.2).
 *
 * Spec (specs/agent-engine-adapters, "Mock replay adapter"): replays
 * recorded raw engine fixtures through the SAME normalization path as a
 * real engine, so streaming, reconnect, and finalization behavior is
 * exercisable without a live engine. The mock owns no mapping logic of its
 * own — it paces byte chunks into an inner EngineAdapter (dsh-headless by
 * default, since the committed fixtures are DSH NDJSON) and hands back
 * whatever contract events the inner adapter produces. Identical bytes in,
 * identical events out — that equivalence is the task's unit test.
 *
 * Pace control is caller-driven and timer-free by default (step()/stepAll()
 * for tests, replayAsync() as a storybook convenience), so streaming
 * coalescing (design D8) can be exercised deterministically.
 */
import type { CellEvent } from "../contract/events";
import { DshHeadlessAdapter } from "./dsh-headless";
import type { AgentCellRunRef, AgentSpawnRequest, EngineAdapter, NotebookRunConfig } from "./types";

export interface MockReplayOptions {
  /** Recorded raw engine bytes (e.g. a tests/fixtures/*.ndjson file). */
  bytes: Uint8Array;
  /** Bytes fed per step(); small values split lines mid-JSON. Default 64. */
  chunkSize?: number;
  /** Adapter whose normalize path replays the bytes; default dsh-headless. */
  inner?: EngineAdapter;
  /** Override the stamped engineVersion (default: the inner adapter's). */
  engineVersion?: string;
}

export const MOCK_ENGINE_NAME = "mock";

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

export class MockReplayAdapter implements EngineAdapter {
  readonly engine: string = MOCK_ENGINE_NAME;
  readonly engineVersion: string;

  readonly #bytes: Uint8Array;
  readonly #chunkSize: number;
  readonly #inner: EngineAdapter;
  #offset = 0;

  constructor(options: MockReplayOptions) {
    if (!Number.isInteger(options.chunkSize ?? 64) || (options.chunkSize ?? 64) <= 0) {
      throw new RangeError(`MockReplayAdapter: chunkSize must be a positive integer, got ${options.chunkSize}`);
    }
    this.#bytes = options.bytes;
    this.#chunkSize = options.chunkSize ?? 64;
    this.#inner = options.inner ?? new DshHeadlessAdapter();
    this.engineVersion = options.engineVersion ?? this.#inner.engineVersion;
  }

  /** True once every fixture byte has been fed to the inner adapter. */
  get done(): boolean {
    return this.#offset >= this.#bytes.length;
  }

  /** Fixture bytes fed so far (replay cursor, mirrors a sidecar byte count). */
  get replayedBytes(): number {
    return this.#offset;
  }

  get totalBytes(): number {
    return this.#bytes.length;
  }

  /**
   * Run requests mirror the real adapter shape; the engine key is echoed
   * from the notebook config ("mock" in storybook/test bindings).
   */
  spawnRequest(config: NotebookRunConfig, cell: AgentCellRunRef, composedPrompt: string): AgentSpawnRequest {
    const request: AgentSpawnRequest = { engine: config.engine, cwd: config.cwd, prompt: composedPrompt };
    if (cell.sessionId !== undefined) request.sessionId = cell.sessionId;
    if (config.model !== undefined) request.model = config.model;
    if (config.keyRef !== undefined) request.keyRef = config.keyRef;
    if (config.skills !== undefined && config.skills.length > 0) {
      request.skills = [...config.skills];
    }
    return request;
  }

  /**
   * The SAME normalize path a real engine uses: when the mock is driven
   * externally (e.g. a mock AgentChannel transport feeding bytes), it
   * delegates straight to the inner adapter.
   */
  normalize(bytes: Uint8Array): CellEvent[] {
    return this.#inner.normalize(bytes);
  }

  end(): CellEvent[] {
    return this.#inner.end();
  }

  reset(): void {
    this.#offset = 0;
    this.#inner.reset();
  }

  /** Feed the next chunk through the inner adapter; [] past the end. */
  step(): CellEvent[] {
    if (this.done) return [];
    const chunk = this.#bytes.subarray(this.#offset, Math.min(this.#offset + this.#chunkSize, this.#bytes.length));
    this.#offset += chunk.length;
    return this.#inner.normalize(chunk);
  }

  /** Feed all remaining chunks, then end(); returns the concatenated events. */
  stepAll(): CellEvent[] {
    const events: CellEvent[] = [];
    while (!this.done) events.push(...this.step());
    events.push(...this.#inner.end());
    return events;
  }

  /**
   * Timer-paced replay convenience for storybook (task 5.4): one step per
   * interval, non-empty batches handed to onEvents. Resolves with the full
   * event sequence once the fixture is exhausted and the stream ended.
   */
  async replayAsync(
    onEvents?: (events: CellEvent[]) => void,
    options?: { intervalMs?: number },
  ): Promise<CellEvent[]> {
    const intervalMs = options?.intervalMs ?? 0;
    const events: CellEvent[] = [];
    while (!this.done) {
      const batch = this.step();
      if (batch.length > 0) {
        events.push(...batch);
        onEvents?.(batch);
      }
      if (intervalMs > 0) await sleep(intervalMs);
    }
    const flushed = this.#inner.end();
    if (flushed.length > 0) {
      events.push(...flushed);
      onEvents?.(flushed);
    }
    return events;
  }
}
