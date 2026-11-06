/**
 * MockRunChannel (change add-agent-notebook-mvp, task 4.3).
 *
 * Scriptable in-process RunChannelPort for tests and storybook (task 5.4
 * drives the end-to-end story with it). Mirrors the semantics the real
 * runtime/AgentChannel (task 7.1) must have:
 *  - the sink is only invoked after startRun/attachRun resolves,
 *  - kill() terminates with an exit frame (code null) — asynchronously, so
 *    cancel/exit races are exercised,
 *  - bytes are delivered verbatim; exit is terminal.
 */
import type { AgentSpawnRequest } from "../engines/types";
import type { RunReport } from "../runtime/types";
import type { RunByteSink, RunChannelOptions, RunChannelPort, RunHandle } from "./NotebookController";

export interface RecordedStart {
  runId: string;
  request: AgentSpawnRequest;
  opts?: RunChannelOptions;
}

export interface RecordedAttach {
  runId: string;
  sinceBytes: number;
  opts?: RunChannelOptions;
}

interface MockRunReportState {
  id: string;
  engine: string;
  state: "running" | "exited";
  exitCode: number | null;
  exitSignal: number | null;
  createdAt: number;
  cwd: string;
  logLen: number;
}

export class MockRunChannel implements RunChannelPort {
  /** Every startRun call, in order (request inspection for tests). */
  readonly starts: RecordedStart[] = [];
  readonly attaches: RecordedAttach[] = [];

  #sinks = new Map<string, RunByteSink>();
  #killed = new Set<string>();
  #exited = new Set<string>();
  #reports = new Map<string, MockRunReportState>();
  #runCounter = 0;
  #clock = 0;
  readonly #idPrefix: string;

  constructor(options: { idPrefix?: string } = {}) {
    this.#idPrefix = options.idPrefix ?? "mock-run";
  }

  async startRun(request: AgentSpawnRequest, sink: RunByteSink, opts?: RunChannelOptions): Promise<RunHandle> {
    this.#runCounter += 1;
    const runId = `${this.#idPrefix}-${this.#runCounter}`;
    this.starts.push({ runId, request, opts });
    this.#sinks.set(runId, sink);
    this.#reports.set(runId, {
      id: runId,
      engine: request.engine,
      state: "running",
      exitCode: null,
      exitSignal: null,
      createdAt: ++this.#clock,
      cwd: request.cwd,
      logLen: 0,
    });
    return this.#handle(runId);
  }

  async attachRun(runId: string, sinceBytes: number, sink: RunByteSink, opts?: RunChannelOptions): Promise<RunHandle> {
    this.attaches.push({ runId, sinceBytes, opts });
    this.#sinks.set(runId, sink);
    return this.#handle(runId);
  }

  // ---------- test/story driving surface ----------

  /**
   * Register a run as known to the "server" WITHOUT starting it through
   * this mock (task 8.3 recovery tests: the run predates the reload).
   */
  declareRun(
    runId: string,
    options: { state?: "running" | "exited"; exitCode?: number | null; engine?: string; cwd?: string; logLen?: number } = {},
  ): void {
    if (this.#reports.has(runId)) return;
    this.#reports.set(runId, {
      id: runId,
      engine: options.engine ?? "dsh-headless",
      state: options.state ?? "running",
      exitCode: options.exitCode ?? null,
      exitSignal: null,
      createdAt: ++this.#clock,
      cwd: options.cwd ?? "/mock-ws",
      logLen: options.logLen ?? 0,
    });
  }

  /** The server's run listing (RunReport-shaped; oldest first). */
  async listRuns(): Promise<RunReport[]> {
    return [...this.#reports.values()].sort((a, b) => a.createdAt - b.createdAt).map((report) => ({ ...report }));
  }

  /** Deliver raw bytes to the run's sink (verbatim). */
  pump(runId: string, bytes: Uint8Array): void {
    const report = this.#reports.get(runId);
    if (report) report.logLen += bytes.length;
    this.#sinks.get(runId)?.onBytes(bytes);
  }

  /** Pump `bytes` in fixed-size chunks synchronously (no exit). */
  pumpChunked(runId: string, bytes: Uint8Array, chunkSize = 64): void {
    for (let offset = 0; offset < bytes.length; offset += chunkSize) {
      this.pump(runId, bytes.subarray(offset, Math.min(offset + chunkSize, bytes.length)));
    }
  }

  /**
   * Timer-paced replay for storybook (task 5.4): chunks at `intervalMs`,
   * then a clean exit(0). Resolves once the exit frame was delivered.
   */
  async replayFixture(runId: string, bytes: Uint8Array, options?: { chunkSize?: number; intervalMs?: number }): Promise<void> {
    const chunkSize = options?.chunkSize ?? 96;
    const intervalMs = options?.intervalMs ?? 16;
    for (let offset = 0; offset < bytes.length; offset += chunkSize) {
      this.pump(runId, bytes.subarray(offset, Math.min(offset + chunkSize, bytes.length)));
      if (intervalMs > 0) await new Promise((resolve) => setTimeout(resolve, intervalMs));
    }
    this.exit(runId, 0);
  }

  /** Terminal exit frame (idempotent); transitions the listed report. */
  exit(runId: string, code: number | null): void {
    if (this.#exited.has(runId)) return;
    this.#exited.add(runId);
    const report = this.#reports.get(runId);
    if (report) {
      report.state = "exited";
      report.exitCode = code;
      // Signal death (kill) reports code null + signal, per PROTOCOL.md.
      report.exitSignal = code === null ? 9 : null;
    }
    this.#sinks.get(runId)?.onExit?.({ code });
  }

  /** Deliver a transport error. */
  fail(runId: string, error: unknown): void {
    this.#sinks.get(runId)?.onError?.(error);
  }

  /** Deliver the typed unknown_run error (server restart semantics; the
   *  runtime's AgentChannelError vocabulary uses `.code`). */
  unknownRun(runId: string): void {
    this.fail(runId, Object.assign(new Error(`unknown run: ${runId}`), { code: "unknown_run" as const }));
  }

  /** Deliver stderr bytes (separate tag; never sidecar-appended). */
  stderr(runId: string, bytes: Uint8Array): void {
    this.#sinks.get(runId)?.onStderr?.(bytes);
  }

  /** Connection lifecycle for reconnecting-badge tests. */
  connectionState(runId: string, state: "attached" | "reconnecting"): void {
    this.#sinks.get(runId)?.onConnectionState?.(state);
  }

  wasKilled(runId: string): boolean {
    return this.#killed.has(runId);
  }

  hasExited(runId: string): boolean {
    return this.#exited.has(runId);
  }

  lastRequest(): AgentSpawnRequest | undefined {
    return this.starts[this.starts.length - 1]?.request;
  }

  #handle(runId: string): RunHandle {
    return {
      runId,
      kill: async () => {
        this.#killed.add(runId);
        // The real channel reports the kill through the exit frame; deliver
        // it asynchronously so controller-side race guards get exercised.
        queueMicrotask(() => this.exit(runId, null));
      },
    };
  }
}
