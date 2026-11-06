/**
 * Mock transport harness for AgentChannel tests (task 7.1).
 *
 * The task's hard requirement: NO real server, NO network, NO API key. This
 * module gives tests a fully deterministic AgentChannelTransport — scripted
 * REST routes, sockets whose open/message/close/error events the test fires
 * by hand, and frame builders for the server→client wire protocol
 * (src/agent/PROTOCOL.md).
 *
 * Byte construction uses pure Uint8Array ops (never TextEncoder): under
 * vitest's jsdom environment TextEncoder is a Node-realm global and its
 * arrays fail cross-realm toEqual comparisons. Byte assertions compare via
 * Array.from(...) for the same reason.
 */
import { AgentChannelError } from "../../src/runtime/errors";
import {
  AGENT_FRAME_ACK,
  AGENT_FRAME_ERROR,
  AGENT_FRAME_EXIT,
  AGENT_FRAME_STDERR,
  AGENT_FRAME_STDOUT,
} from "../../src/runtime/frames";
import type { AgentChannelTransport, AgentSocket, RunByteSink } from "../../src/runtime/types";

/** ASCII string → bytes with pure Uint8Array ops (jsdom cross-realm safe). */
export function bytes(text: string): Uint8Array {
  return Uint8Array.from(text, (ch) => {
    const code = ch.charCodeAt(0);
    if (code > 0x7f) throw new RangeError(`bytes(): non-ASCII input ${JSON.stringify(text)}`);
    return code;
  });
}

export function concatBytes(chunks: Uint8Array[]): Uint8Array {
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

// ---------------------------------------------------------------------------
// Server → client frame builders (exact PROTOCOL.md wire shapes).
// ---------------------------------------------------------------------------

function tagged(tag: number, payload: Uint8Array): Uint8Array {
  const frame = new Uint8Array(payload.length + 1);
  frame[0] = tag;
  frame.set(payload, 1);
  return frame;
}

function jsonPayload(value: unknown): Uint8Array {
  return bytes(JSON.stringify(value));
}

export interface AckFields {
  runId?: string;
  logLen?: number;
  state?: "running" | "exited";
  replayBytes?: number;
}

export function ackFrame(fields: AckFields = {}): Uint8Array {
  return tagged(
    AGENT_FRAME_ACK,
    jsonPayload({
      runId: fields.runId ?? "run-1",
      logLen: fields.logLen ?? 0,
      state: fields.state ?? "running",
      replayBytes: fields.replayBytes ?? 0,
    }),
  );
}

export function stdoutFrame(content: string | Uint8Array): Uint8Array {
  return tagged(AGENT_FRAME_STDOUT, typeof content === "string" ? bytes(content) : content);
}

export function stderrFrame(content: string | Uint8Array): Uint8Array {
  return tagged(AGENT_FRAME_STDERR, typeof content === "string" ? bytes(content) : content);
}

export function exitFrame(code: number | null, signal: number | null = null): Uint8Array {
  return tagged(AGENT_FRAME_EXIT, jsonPayload({ code, signal }));
}

export function errorFrame(code: string, message = "mock error"): Uint8Array {
  return tagged(AGENT_FRAME_ERROR, jsonPayload({ error: code, message }));
}

// ---------------------------------------------------------------------------
// MockSocket / MockTransport
// ---------------------------------------------------------------------------

/** A test-driven AgentSocket: the test fires the server-side events. */
export class MockSocket implements AgentSocket {
  readonly sent: (string | Uint8Array)[] = [];
  opened = false;
  closed = false;

  onOpen?: () => void;
  onMessage?: (data: Uint8Array | string) => void;
  onClose?: (info: { code: number; reason: string; wasClean: boolean }) => void;
  onError?: (error: unknown) => void;

  send(data: string | Uint8Array): void {
    if (this.closed) throw new Error("MockSocket: send after close");
    this.sent.push(data);
  }

  close(): void {
    this.closed = true;
  }

  /** The first sent attach message, parsed (throws when absent/malformed). */
  get attach(): Record<string, unknown> {
    const message = this.sent.find((entry): entry is string => typeof entry === "string");
    if (message === undefined) throw new Error("MockSocket: no attach message sent");
    return JSON.parse(message) as Record<string, unknown>;
  }

  simulateOpen(): void {
    this.opened = true;
    this.onOpen?.();
  }

  simulateFrame(frame: Uint8Array): void {
    this.onMessage?.(frame);
  }

  simulateText(text: string): void {
    this.onMessage?.(text);
  }

  /** Unexpected connection end (browser semantics: code 1006, unclean). */
  simulateDrop(code = 1006): void {
    this.onClose?.({ code, reason: "", wasClean: false });
  }

  simulateError(error: unknown = new Error("socket failure")): void {
    this.onError?.(error);
  }
}

type Responder = (body: unknown) => unknown;

/**
 * Scripted transport. Routes are exact `METHOD path` matches; an unmocked
 * route rejects with a `not_mocked` AgentChannelError so stray REST usage
 * fails loudly in tests.
 */
export class MockTransport implements AgentChannelTransport {
  readonly requests: { method: string; path: string; body?: unknown }[] = [];
  readonly connectPaths: string[] = [];
  readonly sockets: MockSocket[] = [];

  /** connect() auto-opens the socket on a microtask unless disabled. */
  autoOpen = true;
  /** While > 0, connect() rejects (server down) and decrements. */
  failConnects = 0;

  #routes = new Map<string, Responder>();

  on(method: "GET" | "POST" | "DELETE", path: string, responder: Responder): this {
    this.#routes.set(`${method} ${path}`, responder);
    return this;
  }

  onJson(method: "GET" | "POST" | "DELETE", path: string, value: unknown): this {
    return this.on(method, path, () => value);
  }

  request<T>(method: "GET" | "POST" | "DELETE", path: string, body?: unknown): Promise<T> {
    this.requests.push({ method, path, body });
    const responder = this.#routes.get(`${method} ${path}`);
    if (!responder) {
      return Promise.reject(
        new AgentChannelError("not_mocked", `MockTransport: no route for ${method} ${path}`),
      );
    }
    try {
      return Promise.resolve(responder(body) as T);
    } catch (error) {
      return Promise.reject(error);
    }
  }

  connect(path: string): AgentSocket | Promise<AgentSocket> {
    this.connectPaths.push(path);
    if (this.failConnects > 0) {
      this.failConnects -= 1;
      return Promise.reject(new Error("connection refused"));
    }
    const socket = new MockSocket();
    this.sockets.push(socket);
    if (this.autoOpen) {
      // Macrotask on purpose: the channel wires its handlers in a microtask
      // continuation after `await transport.connect(...)`, so a
      // queueMicrotask open could fire before onOpen is attached and be lost.
      setTimeout(() => {
        if (!socket.closed) socket.simulateOpen();
      }, 0);
    }
    return socket;
  }

  get socketCount(): number {
    return this.sockets.length;
  }

  get lastSocket(): MockSocket {
    const socket = this.sockets[this.sockets.length - 1];
    if (!socket) throw new Error("MockTransport: no socket created yet");
    return socket;
  }

  requestsFor(method: string, path?: string): { method: string; path: string; body?: unknown }[] {
    return this.requests.filter(
      (entry) => entry.method === method && (path === undefined || entry.path === path),
    );
  }
}

// ---------------------------------------------------------------------------
// Sinks
// ---------------------------------------------------------------------------

export type RecordedEvent =
  | { kind: "bytes"; length: number }
  | { kind: "stderr"; length: number }
  | { kind: "exit"; code: number | null }
  | { kind: "error" }
  | { kind: "state"; state: "attached" | "reconnecting" };

/** Ordered recorder for sequencing assertions. */
export class RecordingSink implements RunByteSink {
  readonly events: RecordedEvent[] = [];
  readonly stdoutChunks: Uint8Array[] = [];
  readonly stderrChunks: Uint8Array[] = [];
  readonly errors: unknown[] = [];
  readonly states: ("attached" | "reconnecting")[] = [];

  onBytes = (chunk: Uint8Array): void => {
    this.stdoutChunks.push(chunk);
    this.events.push({ kind: "bytes", length: chunk.length });
  };

  onStderr = (chunk: Uint8Array): void => {
    this.stderrChunks.push(chunk);
    this.events.push({ kind: "stderr", length: chunk.length });
  };

  onExit = (exit: { code: number | null }): void => {
    this.events.push({ kind: "exit", code: exit.code });
  };

  onError = (error: unknown): void => {
    this.errors.push(error);
    this.events.push({ kind: "error" });
  };

  onConnectionState = (state: "attached" | "reconnecting"): void => {
    this.states.push(state);
    this.events.push({ kind: "state", state });
  };

  get stdoutBytes(): Uint8Array {
    return concatBytes(this.stdoutChunks);
  }

  get stderrBytes(): Uint8Array {
    return concatBytes(this.stderrChunks);
  }

  get exits(): { kind: "exit"; code: number | null }[] {
    return this.events.filter((entry): entry is { kind: "exit"; code: number | null } => entry.kind === "exit");
  }
}

// ---------------------------------------------------------------------------
// Timing helpers (real timers, tiny delays — keeps tests fast and honest).
// ---------------------------------------------------------------------------

export function tick(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

export async function waitFor(
  condition: () => boolean,
  message = "condition",
  timeoutMs = 3000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    if (condition()) return;
    if (Date.now() > deadline) throw new Error(`waitFor timed out: ${message}`);
    await new Promise((resolve) => {
      setTimeout(resolve, 1);
    });
  }
}

/** A server-side RunReport stub (routes.rs shape). */
export function runReport(id: string, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id,
    engine: "mock-engine",
    state: "running",
    exitCode: null,
    exitSignal: null,
    createdAt: 1_700_000_000,
    cwd: "/tmp",
    logLen: 0,
    ...overrides,
  };
}
