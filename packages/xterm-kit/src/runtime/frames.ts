/**
 * /ws/agent frame codec (change add-agent-notebook-mvp, task 7.1).
 *
 * Exact mirror of the server's wire protocol (src/agent/PROTOCOL.md, which
 * is normative; server implementation src/agent/ws.rs): Binary frames whose
 * FIRST BYTE is a tag, payload = remaining bytes.
 *
 *   'A' (0x41) ack    JSON {runId, logLen, state, replayBytes} — first frame
 *   'O' (0x4F) stdout raw bytes, verbatim, in order (replay + live alike)
 *   'E' (0x45) stderr raw bytes, live-only (never persisted)
 *   'X' (0x58) exit   JSON {code: int|null, signal: int|null} — final frame
 *   '!' (0x21) error  JSON {error, message} — final frame, close 1008
 *
 * Parsing is TOTAL (contract totality rule): an unknown tag or a corrupt
 * JSON payload degrades to `{kind: "unknown"}` and the stream continues —
 * a protocol surprise must never crash the notebook.
 */

/** Attach ack ('A'). */
export const AGENT_FRAME_ACK = 0x41;
/** Raw stdout bytes ('O'). */
export const AGENT_FRAME_STDOUT = 0x4f;
/** Raw stderr bytes ('E') — separate channel, stdout stays parseable. */
export const AGENT_FRAME_STDERR = 0x45;
/** Exit report ('X'). */
export const AGENT_FRAME_EXIT = 0x58;
/** Protocol error ('!'), followed by WS close 1008. */
export const AGENT_FRAME_ERROR = 0x21;

export interface AgentAckPayload {
  runId: string;
  /** Server log length at attach time. */
  logLen: number;
  state: "running" | "exited";
  /** logLen - since_bytes: bytes about to be replayed as 'O' frames. */
  replayBytes: number;
}

export interface AgentExitPayload {
  /** Exit code; null for signal death (incl. the DELETE kill). */
  code: number | null;
  /** Terminating signal number (unix); null for a normal exit. */
  signal: number | null;
}

export interface AgentErrorPayload {
  /** Canonical error code (see ./errors.ts). */
  error: string;
  message: string;
}

export type AgentFrame =
  | { kind: "ack"; ack: AgentAckPayload }
  | { kind: "stdout"; bytes: Uint8Array }
  | { kind: "stderr"; bytes: Uint8Array }
  | { kind: "exit"; exit: AgentExitPayload }
  | { kind: "error"; error: AgentErrorPayload }
  /** Unknown tag OR corrupt payload: ignored by the channel (totality). */
  | { kind: "unknown"; tag: number };

const payloadDecoder = new TextDecoder("utf-8");

function parseJsonPayload<T>(bytes: Uint8Array): T | null {
  try {
    return JSON.parse(payloadDecoder.decode(bytes)) as T;
  } catch {
    return null;
  }
}

/** Decode one server frame. Never throws. */
export function parseAgentFrame(data: Uint8Array): AgentFrame {
  if (data.length === 0) return { kind: "unknown", tag: -1 };
  const tag = data[0]!;
  const payload = data.subarray(1);
  switch (tag) {
    case AGENT_FRAME_STDOUT:
      return { kind: "stdout", bytes: payload };
    case AGENT_FRAME_STDERR:
      return { kind: "stderr", bytes: payload };
    case AGENT_FRAME_ACK: {
      const ack = parseJsonPayload<AgentAckPayload>(payload);
      return ack !== null && typeof ack.runId === "string"
        ? { kind: "ack", ack }
        : { kind: "unknown", tag };
    }
    case AGENT_FRAME_EXIT: {
      const exit = parseJsonPayload<AgentExitPayload>(payload);
      return exit !== null ? { kind: "exit", exit } : { kind: "unknown", tag };
    }
    case AGENT_FRAME_ERROR: {
      const error = parseJsonPayload<AgentErrorPayload>(payload);
      return error !== null && typeof error.error === "string"
        ? { kind: "error", error }
        : { kind: "unknown", tag };
    }
    default:
      return { kind: "unknown", tag };
  }
}

export interface AttachRequest {
  runId: string;
  /** Log bytes the consumer has already PERSISTED (design D5 resume point). */
  sinceBytes: number;
  /** Basic-auth token; included only when the server runs with a credential. */
  authToken?: string;
}

/**
 * Encode the single client→server attach message. Wire spelling is exactly
 * PROTOCOL.md's: `runId` (camel), `since_bytes` (snake), `AuthToken`
 * (pascal, main-WS convention). Sent as a Text frame.
 */
export function encodeAttachMessage(attach: AttachRequest): string {
  const message: Record<string, unknown> = {
    runId: attach.runId,
    since_bytes: attach.sinceBytes,
  };
  if (attach.authToken !== undefined) message.AuthToken = attach.authToken;
  return JSON.stringify(message);
}
