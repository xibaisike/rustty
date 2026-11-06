/**
 * AgentChannel runtime types (change add-agent-notebook-mvp, task 7.1).
 *
 * Wire shapes mirror the Rust server exactly: `RunReport`/`EngineInfo` come
 * from `src/agent/routes.rs`, and the WS framing constants live in
 * `src/agent/PROTOCOL.md` (authored alongside the server implementation —
 * that document is the normative client-facing contract).
 *
 * Layering (lead's reconciliation of tasks 7.1/4.3): AgentChannel is
 * TRANSPORT-PURE — it never touches RawByteSidecar or EngineAdapter. It
 * emits raw 'O' stdout bytes via `RunByteSink.onBytes` (verbatim, in order,
 * unframed), 'E' stderr via `onStderr`, 'X' via `onExit`, failures via
 * `onError`, and connection lifecycle via `onConnectionState`. The
 * CONTROLLER owns the design-D5 ordering (sidecar append FIRST, then
 * adapter normalize → model) inside the sink it hands over, and wires
 * `getPersistedLength: () => sidecar.persistedLength` so channel-owned
 * reconnects resume from the PERSISTED offset (exactly-once rule).
 *
 * Transport is injected (`AgentChannelTransport`), so unit tests drive the
 * channel against a mock with NO real server, network, or API key, while
 * `createBrowserTransport` (./transport) binds the real fetch + WebSocket
 * world for the dev harness (task 7.2).
 */

/** One run as the server reports it (camelCase JSON from routes.rs). */
export interface RunReport {
  id: string;
  engine: string;
  /** `"running"` until the exit report is published, then `"exited"`. */
  state: "running" | "exited";
  /** Exit code; null while running and for signal death (e.g. DELETE kill). */
  exitCode: number | null;
  /** Terminating signal number (unix), e.g. 9 for the DELETE kill. */
  exitSignal: number | null;
  /** Unix seconds. */
  createdAt: number;
  cwd: string;
  /** Authoritative stdout-log byte length — the offset `since_bytes` is validated against. */
  logLen: number;
}

/** Public engine-template listing entry (never carries env values). */
export interface EngineInfo {
  name: string;
  cmd: string;
  args: string[];
  promptVia: "stdin" | "argv-last";
  resumeFlag: string[];
  /** Names of env variables the server injects; values stay server-side. */
  envNames: string[];
}

// ---------------------------------------------------------------------------
// The port the NotebookController codes against. Canonical declarations live
// in controllers/NotebookController.ts (lead's convergence ruling for the
// TS2308 trio: ports belong to the CONSUMER; AgentChannel satisfies them
// structurally). Re-exported here so runtime consumers keep one import
// surface; RunStreamOptions below remains the canonical transport vocabulary
// for the options bag (structurally identical to RunChannelOptions).
// ---------------------------------------------------------------------------

export type { RunByteSink, RunChannelPort, RunHandle } from "../controllers/NotebookController";

/**
 * Options bag for startRun/attachRun.
 */
export interface RunStreamOptions {
  /**
   * Resume-point provider (design D5): the byte length the consumer has
   * PERSISTED (controller: `async () => { await sidecar.flush(); return
   * sidecar.persistedLength; }`). Used for the initial attach of `startRun`
   * and for EVERY automatic reattach. The channel AWAITS it right before
   * each attach, so an async provider can force-flush pending sidecar
   * writes first — that is what makes in-session reattach duplication-free
   * (persisted catches up to received, so the server's replay starts exactly
   * where the sidecar ends). A synchronous `() => number` (kit-core's
   * RunChannelOptions shape) is equally valid. When the provider is absent,
   * the channel falls back to its delivered-bytes counter (initial offset +
   * bytes emitted through onBytes); when it THROWS, the attach attempt fails
   * and joins the reconnect budget. Controllers should always provide it so
   * resume honors persisted, not merely received, bytes.
   */
  getPersistedLength?: () => number | Promise<number>;
}

// ---------------------------------------------------------------------------
// Transport abstraction (injected; mocked in unit tests).
// ---------------------------------------------------------------------------

/**
 * A socket the channel can drive. Deliberately smaller than the DOM
 * WebSocket so mocks are trivial and the browser binding stays an adapter
 * (see ./transport). Message data arrives pre-normalized: binary frames as
 * Uint8Array, text frames as string.
 */
export interface AgentSocket {
  send(data: string | Uint8Array): void;
  close(): void;
  onOpen?: () => void;
  onMessage?: (data: Uint8Array | string) => void;
  onClose?: (info: { code: number; reason: string; wasClean: boolean }) => void;
  onError?: (error: unknown) => void;
}

/** The two primitives AgentChannel needs from the hosting environment. */
export interface AgentChannelTransport {
  /**
   * JSON REST call against a canonical server path (e.g. `/api/agent/runs`).
   * Implementations prepend base URL/path and auth headers, and reject with
   * `AgentChannelError` on non-2xx (code from the server's `error` field).
   */
  request<T>(method: "GET" | "POST" | "DELETE", path: string, body?: unknown): Promise<T>;
  /**
   * Open the run-stream socket for a canonical path (e.g. `/ws/agent`).
   * Connection-level failures surface through the socket's onError/onClose
   * (browser semantics) OR by rejecting here; the channel retries either.
   */
  connect(path: string): AgentSocket | Promise<AgentSocket>;
}
