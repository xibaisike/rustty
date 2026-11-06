/**
 * Typed channel errors (change add-agent-notebook-mvp, task 7.1).
 *
 * One error class for every failure the channel surfaces — REST rejections,
 * '!' protocol frames, and transport failures — carrying the server's own
 * error `code` so consumers can branch without string-matching messages.
 * Canonical codes (src/agent/PROTOCOL.md + routes.rs):
 *
 * - WS '!' frames: `bad_attach`, `auth_failed`, `unknown_run`,
 *   `invalid_offset`, `log_error`.
 * - REST bodies: `unknown_engine`, `bad_cwd`, `engine_secret_missing`,
 *   `spawn_failed`, `run_not_found`.
 * - Client-side: `transport` (fetch/WebSocket failure), `http_<status>`
 *   (non-2xx without a server error body), `reconnect_exhausted` (reattach
 *   budget used up).
 *
 * `unknown_run` is the interrupted-run signal (design D5): after a server
 * restart the registry is empty, so a previously issued run id is unknown —
 * the controller maps it to the cell's "interrupted" state and keeps the
 * sessionId for a resuming re-run (task 8.3).
 */
export class AgentChannelError extends Error {
  /** Canonical error code (see above); stable across messages. */
  readonly code: string;
  /** HTTP status when the error came from a REST response. */
  readonly status?: number;

  constructor(code: string, message: string, options?: { status?: number; cause?: unknown }) {
    super(message, options);
    this.name = "AgentChannelError";
    this.code = code;
    this.status = options?.status;
  }
}

/** True when the server no longer knows the run (restart / stale id). */
export function isUnknownRunError(error: unknown): error is AgentChannelError {
  return error instanceof AgentChannelError && error.code === "unknown_run";
}
