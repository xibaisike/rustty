/**
 * Cell event contract v0 — runtime guards (change add-agent-notebook-mvp,
 * task 2.2).
 *
 * Hand-written predicates (no schema dependency: the package's runtime deps
 * are fixed). Totality is the prime directive: guards NEVER throw on any
 * input, they answer false — callers preserve the offending line as a
 * raw-fallback event and keep streaming (specs/agent-engine-adapters,
 * "Malformed event contained" / "Unknown event type preserved").
 */
import type {
  CellEvent,
  EngineErrorDetail,
  FinalEvent,
  LifecyclePhase,
  LifecycleStatusEvent,
  MessageChunkEvent,
  MessageChunkKind,
  PermissionRequestEvent,
  QuestionEvent,
  RawFallbackEvent,
  RawFallbackReason,
  RunEndEvent,
  RunStartEvent,
  SubagentEndEvent,
  SubagentEndStatus,
  SubagentStartEvent,
  TokenUsage,
  ToolCallEvent,
  ToolCallUpdateEvent,
  TurnEndReason,
} from "./events";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isString(value: unknown): value is string {
  return typeof value === "string";
}

function isOptionalString(value: unknown): boolean {
  return value === undefined || typeof value === "string";
}

function isOptionalInt(value: unknown): boolean {
  return value === undefined || (typeof value === "number" && Number.isInteger(value));
}

const LIFECYCLE_PHASES: readonly LifecyclePhase[] = ["turn_start", "step_start", "step_end", "turn_end"];

export function isLifecyclePhase(value: unknown): value is LifecyclePhase {
  return typeof value === "string" && (LIFECYCLE_PHASES as readonly string[]).includes(value);
}

const MESSAGE_CHUNK_KINDS: readonly MessageChunkKind[] = ["text", "thinking"];

export function isMessageChunkKind(value: unknown): value is MessageChunkKind {
  return typeof value === "string" && (MESSAGE_CHUNK_KINDS as readonly string[]).includes(value);
}

const TOOL_CALL_STATUSES = ["completed", "error"] as const;

export function isToolCallStatus(value: unknown): value is (typeof TOOL_CALL_STATUSES)[number] {
  return typeof value === "string" && (TOOL_CALL_STATUSES as readonly string[]).includes(value);
}

const SUBAGENT_END_STATUSES: readonly SubagentEndStatus[] = ["completed", "error", "cancelled"];

const RAW_FALLBACK_REASONS: readonly RawFallbackReason[] = ["malformed-json", "unknown-type", "schema-invalid"];

export function isRawFallbackReason(value: unknown): value is RawFallbackReason {
  return typeof value === "string" && (RAW_FALLBACK_REASONS as readonly string[]).includes(value);
}

export function isErrorDetail(value: unknown): value is EngineErrorDetail {
  if (!isRecord(value)) return false;
  if (!isString(value.code) || !isString(value.message)) return false;
  return value.status === undefined || typeof value.status === "number";
}

export function isTokenUsage(value: unknown): value is TokenUsage {
  if (!isRecord(value)) return false;
  const keys = ["inputTokens", "outputTokens", "cacheReadTokens", "cacheWriteTokens", "totalTokens"] as const;
  return keys.every((key) => value[key] === undefined || typeof value[key] === "number");
}

export function isTurnEndReason(value: unknown): value is TurnEndReason {
  if (!isRecord(value)) return false;
  if (value.kind === "completed") return true;
  if (value.kind === "error") return isErrorDetail(value.error);
  return false;
}

export function isRunStartEvent(value: unknown): value is RunStartEvent {
  if (!isRecord(value) || value.type !== "run-start") return false;
  return (
    isString(value.engine) &&
    isString(value.engineVersion) &&
    isString(value.sessionId) &&
    isString(value.cwd)
  );
}

export function isLifecycleStatusEvent(value: unknown): value is LifecycleStatusEvent {
  if (!isRecord(value) || value.type !== "status") return false;
  if (!isLifecyclePhase(value.phase)) return false;
  if (!isOptionalInt(value.turn) || !isOptionalInt(value.step)) return false;
  if (value.usage !== undefined && !isTokenUsage(value.usage)) return false;
  if (value.reason !== undefined && !isTurnEndReason(value.reason)) return false;
  return true;
}

export function isMessageChunkEvent(value: unknown): value is MessageChunkEvent {
  if (!isRecord(value) || value.type !== "message-chunk") return false;
  return isMessageChunkKind(value.kind) && isString(value.text);
}

export function isToolCallEvent(value: unknown): value is ToolCallEvent {
  if (!isRecord(value) || value.type !== "tool-call") return false;
  // `input` is arbitrary engine-specific JSON: any parsed value is accepted.
  return isString(value.callId) && isString(value.tool);
}

export function isToolCallUpdateEvent(value: unknown): value is ToolCallUpdateEvent {
  if (!isRecord(value) || value.type !== "tool-call-update") return false;
  return isString(value.callId) && isToolCallStatus(value.status) && isOptionalString(value.result);
}

export function isSubagentStartEvent(value: unknown): value is SubagentStartEvent {
  if (!isRecord(value) || value.type !== "subagent-start") return false;
  return isString(value.subagentId) && isOptionalString(value.name);
}

export function isSubagentEndEvent(value: unknown): value is SubagentEndEvent {
  if (!isRecord(value) || value.type !== "subagent-end") return false;
  if (!isString(value.subagentId)) return false;
  return (
    value.status === undefined ||
    (typeof value.status === "string" && (SUBAGENT_END_STATUSES as readonly string[]).includes(value.status))
  );
}

export function isFinalEvent(value: unknown): value is FinalEvent {
  if (!isRecord(value) || value.type !== "final") return false;
  return isString(value.text);
}

export function isRunEndEvent(value: unknown): value is RunEndEvent {
  if (!isRecord(value) || value.type !== "run-end") return false;
  if (value.status === "completed") return true;
  if (value.status === "error") return isErrorDetail(value.error);
  return false;
}

export function isRawFallbackEvent(value: unknown): value is RawFallbackEvent {
  if (!isRecord(value) || value.type !== "raw-fallback") return false;
  return isRawFallbackReason(value.reason) && isString(value.raw);
}

const PERMISSION_DECISIONS = ["allow-once", "allow-always", "deny"] as const;

export function isPermissionDecision(value: unknown): value is (typeof PERMISSION_DECISIONS)[number] {
  return typeof value === "string" && (PERMISSION_DECISIONS as readonly string[]).includes(value);
}

export function isQuestionEvent(value: unknown): value is QuestionEvent {
  if (!isRecord(value) || value.type !== "question") return false;
  if (!isString(value.questionId) || !isString(value.text)) return false;
  return (
    value.options === undefined ||
    (Array.isArray(value.options) && value.options.every((option) => typeof option === "string"))
  );
}

export function isPermissionRequestEvent(value: unknown): value is PermissionRequestEvent {
  if (!isRecord(value) || value.type !== "permission-request") return false;
  // `input` is arbitrary engine-specific JSON: any parsed value is accepted.
  return isString(value.requestId) && isString(value.tool) && isOptionalString(value.reason);
}

/**
 * The one guard consumers need: a discriminated-union check over the whole
 * contract. Returns false (never throws) for anything outside contract v0.
 */
export function isCellEvent(value: unknown): value is CellEvent {
  if (!isRecord(value)) return false;
  switch (value.type) {
    case "run-start":
      return isRunStartEvent(value);
    case "status":
      return isLifecycleStatusEvent(value);
    case "message-chunk":
      return isMessageChunkEvent(value);
    case "tool-call":
      return isToolCallEvent(value);
    case "tool-call-update":
      return isToolCallUpdateEvent(value);
    case "subagent-start":
      return isSubagentStartEvent(value);
    case "subagent-end":
      return isSubagentEndEvent(value);
    case "question":
      return isQuestionEvent(value);
    case "permission-request":
      return isPermissionRequestEvent(value);
    case "final":
      return isFinalEvent(value);
    case "run-end":
      return isRunEndEvent(value);
    case "raw-fallback":
      return isRawFallbackEvent(value);
    default:
      return false;
  }
}

/** Build the preservation vessel for an offending line (verbatim). */
export function rawFallback(raw: string, reason: RawFallbackReason): RawFallbackEvent {
  return { type: "raw-fallback", reason, raw };
}

/**
 * NDJSON line discipline shared by adapters: JSON.parse contained so a
 * malformed line can never throw out of the pipeline (design D5 raw-byte
 * discipline puts parsing strictly above the persistence layer).
 */
export function safeParseNdjsonLine(line: string): { ok: true; value: unknown } | { ok: false; event: RawFallbackEvent } {
  try {
    return { ok: true, value: JSON.parse(line) };
  } catch {
    return { ok: false, event: rawFallback(line, "malformed-json") };
  }
}
