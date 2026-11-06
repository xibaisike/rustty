/**
 * AgentChannel — the runtime client for the server-side agent-run channel
 * (change add-agent-notebook-mvp, task 7.1).
 *
 * Implements kit-core's `RunChannelPort` (task 4.3) and the REST surface of
 * `src/agent/PROTOCOL.md`:
 *
 * - REST: listEngines / createRun / listRuns / getRun / cancelRun.
 * - startRun  = createRun + WS attach (since_bytes = getPersistedLength() ?? 0).
 * - attachRun = WS attach at an explicit offset (mid-run reload recovery).
 * - Channel-owned reconnect-on-drop: on an unexpected socket end the channel
 *   reattaches with since_bytes = getPersistedLength() — the design-D5
 *   exactly-once resume point (persisted, not merely received, bytes). With
 *   no provider it falls back to initial offset + bytes delivered via
 *   onBytes.
 * - kill() = DELETE /api/agent/runs/:id; onExit is still delivered
 *   (naturally by the server's 'X' push when the socket is live, else
 *   synthesized from the DELETE report). A 404 (run already gone, e.g.
 *   server restart) resolves without an exit event.
 * - '!' frames surface via onError as typed AgentChannelError; code
 *   `unknown_run` is the controller's "interrupted" signal (isUnknownRunError).
 *
 * Transport-pure by design (lead's 7.1/4.3 reconciliation): NO RawByteSidecar
 * and NO EngineAdapter references — the controller owns D5 ordering
 * (sidecar.append verbatim FIRST, then adapter.normalize → model) inside the
 * sink it hands over. Every transport detail is injected, so unit tests run
 * against a mock with no server, network, or API key.
 */
import type { AgentSpawnRequest } from "../engines/types";
import { AgentChannelError } from "./errors";
import { encodeAttachMessage, parseAgentFrame } from "./frames";
import type {
  AgentChannelTransport,
  AgentSocket,
  EngineInfo,
  RunByteSink,
  RunChannelPort,
  RunHandle,
  RunReport,
  RunStreamOptions,
} from "./types";

export const AGENT_RUNS_PATH = "/api/agent/runs";
export const AGENT_ENGINES_PATH = "/api/agent/engines";
export const AGENT_WS_PATH = "/ws/agent";

const DEFAULT_RECONNECT_DELAY_MS = 500;

export interface AgentChannelOptions {
  /** Injected transport (browser binding: `createBrowserTransport`). */
  transport: AgentChannelTransport;
  /**
   * AuthToken provider for the WS attach message — the same token the main
   * WS handshake carries (GET {base}/token). Omit for credential-less
   * servers.
   */
  getToken?: () => string | undefined | Promise<string | undefined>;
  /** Delay before each reattach attempt. Default 500 ms. */
  reconnectDelayMs?: number;
  /**
   * Consecutive failed attach attempts tolerated before a terminal
   * `reconnect_exhausted` onError. Default Infinity (a returning server
   * eventually answers — with the stream, or with unknown_run).
   */
  maxReconnectAttempts?: number;
}

export class AgentChannel implements RunChannelPort {
  readonly #transport: AgentChannelTransport;
  readonly #getToken: (() => string | undefined | Promise<string | undefined>) | undefined;
  readonly #reconnectDelayMs: number;
  readonly #maxReconnectAttempts: number;

  constructor(options: AgentChannelOptions) {
    if (!options.transport) throw new TypeError("AgentChannel: transport is required");
    const delay = options.reconnectDelayMs ?? DEFAULT_RECONNECT_DELAY_MS;
    const maxAttempts = options.maxReconnectAttempts ?? Number.POSITIVE_INFINITY;
    if (!Number.isFinite(delay) || delay < 0) {
      throw new RangeError(`AgentChannel: reconnectDelayMs must be >= 0, got ${delay}`);
    }
    if (!(maxAttempts >= 1)) {
      throw new RangeError(`AgentChannel: maxReconnectAttempts must be >= 1, got ${maxAttempts}`);
    }
    this.#transport = options.transport;
    this.#getToken = options.getToken;
    this.#reconnectDelayMs = delay;
    this.#maxReconnectAttempts = maxAttempts;
  }

  // -------------------------------------------------------------------------
  // REST surface (routes.rs; paths are canonical — the transport prepends
  // base URL/path and auth headers).
  // -------------------------------------------------------------------------

  /** GET /api/agent/engines — names + non-secret template fields only. */
  async listEngines(): Promise<EngineInfo[]> {
    const response = await this.#transport.request<{ engines: EngineInfo[] }>(
      "GET",
      AGENT_ENGINES_PATH,
    );
    return response.engines;
  }

  /** POST /api/agent/runs — engine by NAME only; the server owns argv. */
  createRun(request: AgentSpawnRequest): Promise<RunReport> {
    return this.#transport.request<RunReport>("POST", AGENT_RUNS_PATH, request);
  }

  /** GET /api/agent/runs — every run of this server process, oldest first. */
  async listRuns(): Promise<RunReport[]> {
    const response = await this.#transport.request<{ runs: RunReport[] }>("GET", AGENT_RUNS_PATH);
    return response.runs;
  }

  /** GET /api/agent/runs/:id — includes logLen for offset validation. */
  getRun(runId: string): Promise<RunReport> {
    return this.#transport.request<RunReport>("GET", runPath(runId));
  }

  /** DELETE /api/agent/runs/:id — terminate + exit report (idempotent). */
  cancelRun(runId: string): Promise<RunReport> {
    return this.#transport.request<RunReport>("DELETE", runPath(runId));
  }

  // -------------------------------------------------------------------------
  // RunChannelPort
  // -------------------------------------------------------------------------

  /**
   * Create a run and attach its stream. Resolves with the handle as soon as
   * the server has issued the run id; connection lifecycle flows through the
   * sink (onConnectionState "attached" arrives with the server ack).
   */
  async startRun(
    request: AgentSpawnRequest,
    sink: RunByteSink,
    options?: RunStreamOptions,
  ): Promise<RunHandle> {
    const report = await this.createRun(request);
    // Fresh-run attach: the consumer's persisted length (0 for an empty
    // sidecar) — the same resume point every later reattach uses. A failing
    // provider must not orphan the just-created run: fall back to 0 (a fresh
    // run's log starts empty, so 0 always replays everything exactly once).
    let sinceBytes = 0;
    if (options?.getPersistedLength) {
      try {
        sinceBytes = await options.getPersistedLength();
      } catch {
        sinceBytes = 0;
      }
    }
    return this.#startSession(report.id, sinceBytes, sink, options?.getPersistedLength);
  }

  /**
   * Attach an EXISTING run at an explicit byte offset (mid-run reload
   * recovery: the controller passes its sidecar's persisted length). Later
   * automatic reattachs use `getPersistedLength` when provided.
   */
  attachRun(
    runId: string,
    sinceBytes: number,
    sink: RunByteSink,
    options?: RunStreamOptions,
  ): Promise<RunHandle> {
    if (!Number.isInteger(sinceBytes) || sinceBytes < 0) {
      return Promise.reject(
        new AgentChannelError(
          "bad_request",
          `attachRun: sinceBytes must be a non-negative integer, got ${sinceBytes}`,
        ),
      );
    }
    return Promise.resolve(
      this.#startSession(runId, sinceBytes, sink, options?.getPersistedLength),
    );
  }

  #startSession(
    runId: string,
    sinceBytes: number,
    sink: RunByteSink,
    getPersistedLength?: () => number | Promise<number>,
  ): RunHandle {
    const session = new RunSession({
      runId,
      initialSinceBytes: sinceBytes,
      sink,
      getPersistedLength,
      transport: this.#transport,
      getToken: this.#getToken,
      reconnectDelayMs: this.#reconnectDelayMs,
      maxReconnectAttempts: this.#maxReconnectAttempts,
      cancelRun: (id) => this.cancelRun(id),
    });
    session.start();
    return session.handle;
  }
}

function runPath(runId: string): string {
  return `${AGENT_RUNS_PATH}/${encodeURIComponent(runId)}`;
}

// ---------------------------------------------------------------------------
// One attachment lifecycle: attach → frames → (drop → reattach)* → terminal.
// ---------------------------------------------------------------------------

interface RunSessionOptions {
  runId: string;
  initialSinceBytes: number;
  sink: RunByteSink;
  getPersistedLength?: () => number | Promise<number>;
  transport: AgentChannelTransport;
  getToken?: () => string | undefined | Promise<string | undefined>;
  reconnectDelayMs: number;
  maxReconnectAttempts: number;
  cancelRun: (runId: string) => Promise<RunReport>;
}

class RunSession {
  readonly #options: RunSessionOptions;
  readonly #sink: RunByteSink;

  #socket: AgentSocket | null = null;
  /** Consecutive failed attach attempts (reset on ack). */
  #attempts = 0;
  #retryTimer: ReturnType<typeof setTimeout> | null = null;
  /** Terminal reached (exit / error / kill): all callbacks suppressed. */
  #terminal = false;
  /** kill() in flight or done: drops no longer schedule reattachs. */
  #killRequested = false;
  #killPromise: Promise<void> | null = null;
  /** Bytes handed to onBytes; part of the no-provider resume fallback. */
  #deliveredBytes = 0;

  constructor(options: RunSessionOptions) {
    this.#options = options;
    this.#sink = options.sink;
  }

  get handle(): RunHandle {
    return {
      runId: this.#options.runId,
      kill: () => this.kill(),
    };
  }

  start(): void {
    void this.#attach();
  }

  /**
   * Design-D5 resume point: persisted length if a provider is given (awaited
   * — async providers flush pending persistence first, which is what keeps
   * reattach duplication-free), else the delivered-bytes fallback. A
   * throwing provider fails THIS attach attempt (→ reconnect budget) rather
   * than silently resuming from a wrong offset.
   */
  async #resumeOffset(): Promise<number> {
    const provider = this.#options.getPersistedLength;
    if (provider) return await provider();
    return this.#options.initialSinceBytes + this.#deliveredBytes;
  }

  async #attach(): Promise<void> {
    if (this.#terminal || this.#killRequested) return;
    let sinceBytes: number;
    try {
      sinceBytes = await this.#resumeOffset();
    } catch {
      this.#onTransportFailure();
      return;
    }
    let socket: AgentSocket;
    try {
      socket = await this.#options.transport.connect(AGENT_WS_PATH);
    } catch {
      this.#onTransportFailure();
      return;
    }
    if (this.#terminal || this.#killRequested) {
      safeClose(socket);
      return;
    }
    this.#socket = socket;
    socket.onOpen = () => {
      if (this.#socket !== socket) return;
      void this.#sendAttach(socket, sinceBytes);
    };
    socket.onMessage = (data) => {
      if (this.#socket === socket) this.#onMessage(data);
    };
    socket.onClose = () => {
      if (this.#socket === socket) this.#onUnexpectedEnd();
    };
    socket.onError = () => {
      if (this.#socket === socket) this.#onUnexpectedEnd();
    };
  }

  async #sendAttach(socket: AgentSocket, sinceBytes: number): Promise<void> {
    let authToken: string | undefined;
    if (this.#options.getToken) {
      try {
        authToken = await this.#options.getToken();
      } catch {
        // A failing token provider must not wedge the stream: attach without
        // a token and let the server's auth_failed frame decide.
        authToken = undefined;
      }
    }
    if (this.#terminal || this.#socket !== socket) return;
    try {
      socket.send(
        encodeAttachMessage({ runId: this.#options.runId, sinceBytes, authToken }),
      );
    } catch {
      this.#onUnexpectedEnd();
    }
  }

  #onMessage(data: Uint8Array | string): void {
    // The server→client protocol is binary-only; text frames are ignored.
    if (typeof data === "string") return;
    const frame = parseAgentFrame(data);
    switch (frame.kind) {
      case "ack":
        // Successful attach: reset the failure budget and light the badge.
        this.#attempts = 0;
        this.#sink.onConnectionState?.("attached");
        break;
      case "stdout":
        // VERBATIM and in order — no inspection, no mutation (raw-byte
        // discipline; the consumer persists before normalizing).
        this.#deliveredBytes += frame.bytes.length;
        this.#sink.onBytes(frame.bytes);
        break;
      case "stderr":
        this.#sink.onStderr?.(frame.bytes);
        break;
      case "exit":
        this.#finishWithExit(frame.exit.code);
        break;
      case "error":
        this.#finishWithError(
          new AgentChannelError(frame.error.error, frame.error.message),
        );
        break;
      case "unknown":
        // Forward compatibility / corrupt frame: ignored by protocol design.
        break;
    }
  }

  /** Socket ended (or failed) unexpectedly: the reconnect-on-drop path. */
  #onUnexpectedEnd(): void {
    if (this.#terminal || this.#killRequested) return;
    this.#socket = null;
    this.#scheduleRetry();
  }

  #onTransportFailure(): void {
    if (this.#terminal || this.#killRequested) return;
    this.#scheduleRetry();
  }

  #scheduleRetry(): void {
    if (this.#terminal || this.#killRequested || this.#retryTimer !== null) return;
    this.#attempts += 1;
    if (this.#attempts > this.#options.maxReconnectAttempts) {
      this.#finishWithError(
        new AgentChannelError(
          "reconnect_exhausted",
          `reattach failed ${this.#options.maxReconnectAttempts} time(s); giving up`,
        ),
      );
      return;
    }
    if (this.#attempts === 1) {
      // Badge transition once per drop cycle (attempts reset on ack).
      this.#sink.onConnectionState?.("reconnecting");
    }
    this.#retryTimer = setTimeout(() => {
      this.#retryTimer = null;
      void this.#attach();
    }, this.#options.reconnectDelayMs);
  }

  #finishWithExit(code: number | null): void {
    if (this.#terminal) return;
    this.#terminal = true;
    this.#cleanup();
    this.#sink.onExit?.({ code });
  }

  #finishWithError(error: unknown): void {
    if (this.#terminal) return;
    this.#terminal = true;
    this.#cleanup();
    this.#sink.onError?.(error);
  }

  /** kill(): DELETE the run, still deliver onExit, never reconnect again. */
  kill(): Promise<void> {
    if (this.#killPromise === null) {
      this.#killPromise = this.#performKill();
    }
    return this.#killPromise;
  }

  async #performKill(): Promise<void> {
    // Suppress drop-triggered reattachs for the duration of the DELETE.
    this.#killRequested = true;
    let report: RunReport;
    try {
      report = await this.#options.cancelRun(this.#options.runId);
    } catch (error) {
      if (error instanceof AgentChannelError && error.status === 404) {
        // Run already gone (server restart, or a racing DELETE): the desired
        // end state — terminate quietly, no exit to report.
        if (!this.#terminal) {
          this.#terminal = true;
          this.#cleanup();
        }
        return;
      }
      // Transient failure: restore watching (resume the retry loop if the
      // socket had already dropped) and let the controller decide.
      this.#killRequested = false;
      if (!this.#terminal && this.#retryTimer === null && this.#socket === null) {
        this.#scheduleRetry();
      }
      throw error;
    }
    if (!this.#terminal) {
      // The socket may still deliver the server's 'X' push; when it already
      // closed (or never acked), synthesize the exit from the report so
      // onExit is guaranteed after kill (lead's reconciliation, point 3).
      this.#terminal = true;
      this.#cleanup();
      this.#sink.onExit?.({ code: report.exitCode });
    } else {
      this.#cleanup();
    }
  }

  #cleanup(): void {
    if (this.#retryTimer !== null) {
      clearTimeout(this.#retryTimer);
      this.#retryTimer = null;
    }
    const socket = this.#socket;
    this.#socket = null;
    if (socket !== null) {
      socket.onOpen = undefined;
      socket.onMessage = undefined;
      socket.onClose = undefined;
      socket.onError = undefined;
      safeClose(socket);
    }
  }
}

function safeClose(socket: AgentSocket): void {
  try {
    socket.close();
  } catch {
    // A socket that refuses to close is already useless to us.
  }
}
