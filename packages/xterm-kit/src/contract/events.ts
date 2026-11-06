/**
 * Cell event contract v0 — types (change add-agent-notebook-mvp, task 2.2).
 *
 * The single engine-agnostic event vocabulary every notebook run consumes
 * (specs/agent-engine-adapters, "Cell event contract"). Names borrow ACP's
 * session/update vocabulary per design D2 so a future `dsh --profile acp`
 * adapter is close to a passthrough. Shapes are frozen against the real DSH
 * headless fixture bytes in tests/fixtures/ (contract version "v0", see
 * ./version.ts).
 *
 * Totality rule: an event failing validation is preserved as a
 * `raw-fallback` event and streaming continues — the contract never crashes
 * the notebook (design risk "runtime guards reject unknown event shapes
 * into a raw-fallback section instead of crashing").
 */

/** Lifecycle phases observed in DSH headless NDJSON (`status.phase`). */
export type LifecyclePhase = "turn_start" | "step_start" | "step_end" | "turn_end";

/**
 * Token usage carried by `step_end` (optional there: the error-path fixture
 * has a `step_end` with NO usage object). Field names are the engine's own.
 */
export interface TokenUsage {
  inputTokens?: number;
  outputTokens?: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
  totalTokens?: number;
}

/** Structured error detail; `code`/`message` required, `status` passthrough. */
export interface EngineErrorDetail {
  code: string;
  message: string;
  /** Optional transport-level status the engine reported (e.g. HTTP 401). */
  status?: number;
}

/** `turn_end.reason`: structured completion or error cause. */
export type TurnEndReason = { kind: "completed" } | { kind: "error"; error: EngineErrorDetail };

/**
 * Run start — mapped from the engine's leading session event. Carries the
 * run-metadata shape (task 2.3): which engine produced the run and the
 * engine CLI version the stream was recorded against, plus the session
 * identity the cell writes back for resume (design D6) and the cwd the run
 * is pinned to.
 */
export interface RunStartEvent {
  type: "run-start";
  /** Engine registry name (e.g. "dsh-headless"). */
  engine: string;
  /** Engine CLI version recorded for this run (task 2.3). */
  engineVersion: string;
  /** Engine session identifier; recorded on the cell for `--session-id` resume. */
  sessionId: string;
  /** Absolute working directory the engine reported. */
  cwd: string;
}

/**
 * Lifecycle status — one per engine `status` event. `usage` rides along on
 * `step_end`, `reason` on `turn_end`; both optional to tolerate engines that
 * omit them (the error fixture's `step_end` has no usage).
 */
export interface LifecycleStatusEvent {
  type: "status";
  phase: LifecyclePhase;
  turn?: number;
  step?: number;
  usage?: TokenUsage;
  reason?: TurnEndReason;
}

/**
 * Message content kind. DSH emits whole-per-step `thinking` and `text`
 * events (no intra-event deltas observed at contract-v0 sampling); both map
 * to message-chunk, distinguished by this field.
 */
export type MessageChunkKind = "text" | "thinking";

export interface MessageChunkEvent {
  type: "message-chunk";
  kind: MessageChunkKind;
  text: string;
}

/** A tool invocation started. `input` is arbitrary engine-specific JSON. */
export interface ToolCallEvent {
  type: "tool-call";
  callId: string;
  tool: string;
  input?: unknown;
}

/** Observed tool_result statuses in the v0 fixtures. */
export type ToolCallStatus = "completed" | "error";

/** A tool invocation finished (or failed); correlated to its call by callId. */
export interface ToolCallUpdateEvent {
  type: "tool-call-update";
  callId: string;
  status: ToolCallStatus;
  /** Result text; contract v0 pins this to string (all fixture results are). */
  result?: string;
}

/**
 * Subagent visibility — OPTIONAL in contract v0: the sampled DSH fixtures
 * contain no subagent events (design risk note; task 9.1 handles the
 * degraded tool-call-granularity shape). Types + guards exist so engines
 * that do report subagents plug in without a contract bump.
 */
export interface SubagentStartEvent {
  type: "subagent-start";
  subagentId: string;
  name?: string;
}

export type SubagentEndStatus = "completed" | "error" | "cancelled";

export interface SubagentEndEvent {
  type: "subagent-end";
  subagentId: string;
  status?: SubagentEndStatus;
}

/** The engine's final answer for the run. */
export interface FinalEvent {
  type: "final";
  text: string;
}

export type RunEndStatus = "completed" | "error";

/**
 * Terminal contract event. Derived from the run's `turn_end` reason
 * (`completed` → status completed; `error` → status error carrying that
 * error's code/message). Always the LAST contract event of a run.
 */
export interface RunEndEvent {
  type: "run-end";
  status: RunEndStatus;
  /** Required by the guards when status === "error". */
  error?: EngineErrorDetail;
}

export type RawFallbackReason =
  /** The line was not parseable JSON. */
  | "malformed-json"
  /** Parsed JSON, but its `type` is not a contract-known engine event. */
  | "unknown-type"
  /** Known event type, but the payload failed shape validation. */
  | "schema-invalid";

/**
 * Preservation vessel: the offending line VERBATIM plus why it fell back.
 * Rendered as a raw section in the run output; streaming continues.
 */
export interface RawFallbackEvent {
  type: "raw-fallback";
  reason: RawFallbackReason;
  raw: string;
}

/**
 * A blocking question from the agent (the "question popup" cell output).
 * The run pauses until the user answers; the answer is recorded on the
 * block (outputTree) so the finalized document shows the decision where it
 * happened. Engines emit it on whatever interactive channel they have.
 */
export interface QuestionEvent {
  type: "question";
  /** Engine-issued id correlating the user's answer. */
  questionId: string;
  text: string;
  /** Suggested answers; absent = free-text answer. */
  options?: string[];
}

/** The user's answer to a blocking question. */
export type QuestionAnswer = string;

/** How a permission request was resolved. */
export type PermissionDecision = "allow-once" | "allow-always" | "deny";

/**
 * A tool-permission request (the "permission approve" cell output). The run
 * blocks until resolved; `deny` typically fails the guarded tool call and the
 * engine continues. `input` echoes the guarded call's payload for display.
 */
export interface PermissionRequestEvent {
  type: "permission-request";
  /** Engine-issued id correlating the user's decision. */
  requestId: string;
  /** The tool asking for permission (e.g. "write_file"). */
  tool: string;
  input?: unknown;
  /** Engine-supplied reason shown to the user. */
  reason?: string;
}

/** The full contract v0 event union. */
export type CellEvent =
  | RunStartEvent
  | LifecycleStatusEvent
  | MessageChunkEvent
  | ToolCallEvent
  | ToolCallUpdateEvent
  | SubagentStartEvent
  | SubagentEndEvent
  | QuestionEvent
  | PermissionRequestEvent
  | FinalEvent
  | RunEndEvent
  | RawFallbackEvent;

export type CellEventType = CellEvent["type"];

/**
 * Run-metadata shape (task 2.3): what a cell/model records about the engine
 * that produced a run, so CLI drift is diagnosable (design risk "record
 * engine version in run metadata").
 */
export interface RunMetadata {
  engine: string;
  engineVersion: string;
  sessionId: string;
  cwd: string;
}

/** Derive the run-metadata record from a run-start event. */
export function runMetadataOf(start: RunStartEvent): RunMetadata {
  return {
    engine: start.engine,
    engineVersion: start.engineVersion,
    sessionId: start.sessionId,
    cwd: start.cwd,
  };
}
