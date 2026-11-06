/**
 * DSH headless adapter (change add-agent-notebook-mvp, tasks 2.3 + 3.1).
 *
 * Maps `dsh headless --json` stdout NDJSON onto cell event contract v0 per
 * specs/agent-engine-adapters ("DSH headless adapter"):
 *   session      → run-start (sessionId + cwd captured; engineVersion stamped)
 *   status       → lifecycle status (turn_start/step_start/step_end+usage/turn_end+reason)
 *   thinking/text→ message-chunk (kind: "thinking" | "text")
 *   tool_call    → tool-call
 *   tool_result  → tool-call-update (status completed|error, correlated by callId)
 *   final        → final answer, FOLLOWED BY run-end derived from the last
 *                  turn_end reason (completed → status completed; error →
 *                  status error carrying that error's code/message)
 *
 * Ordering note (fixture-frozen): real DSH runs emit `final` AFTER
 * `turn_end`, so the adapter retains the turn_end reason and emits run-end
 * immediately after the final event — keeping run-end the terminal contract
 * event on both success and error paths. If the stream dies after turn_end
 * without a final, end() flushes the pending run-end.
 *
 * Subagent events: contract v0 keeps subagent-start/end OPTIONAL and the
 * sampled DSH fixtures contain none (fixtures README); this adapter emits
 * none until a DSH version does (task 9.1 handles the degraded shape).
 *
 * Robustness: malformed JSON, unknown event types, and schema-invalid
 * payloads become raw-fallback events — normalize()/end() never throw
 * (design risk "runtime guards reject unknown event shapes into a
 * raw-fallback section instead of crashing").
 */
import {
  isLifecycleStatusEvent,
  isRunStartEvent,
  isToolCallStatus,
  rawFallback,
  safeParseNdjsonLine,
  type CellEvent,
  type LifecycleStatusEvent,
  type MessageChunkEvent,
  type RunEndEvent,
  type RunStartEvent,
  type ToolCallEvent,
  type ToolCallUpdateEvent,
  type TurnEndReason,
} from "../contract/index";
import type { AgentCellRunRef, AgentSpawnRequest, EngineAdapter, NotebookRunConfig } from "./types";

/** Engine registry name (design D4 `engines` key, server-side template). */
export const DSH_ENGINE_NAME = "dsh-headless";

/**
 * DSH CLI version the contract-v0 fixtures were sampled with
 * (tests/fixtures/README.md: `0.2.1-rc.2`, sampled 2026-10-23). Every
 * run-start the adapter emits carries this in the run-metadata shape so CLI
 * drift is diagnosable per run (design risk "record engine version in run
 * metadata"). When the fixtures are re-sampled against a newer CLI, this
 * constant and the fixture-driven tests move together.
 */
export const DSH_ENGINE_VERSION = "0.2.1-rc.2";

function runEndFromReason(reason: TurnEndReason): RunEndEvent {
  return reason.kind === "error"
    ? { type: "run-end", status: "error", error: { ...reason.error } }
    : { type: "run-end", status: "completed" };
}

export class DshHeadlessAdapter implements EngineAdapter {
  readonly engine: string = DSH_ENGINE_NAME;
  readonly engineVersion: string = DSH_ENGINE_VERSION;

  /** Streaming UTF-8 decoder: multi-byte characters may split across feeds. */
  #decoder = new TextDecoder("utf-8");
  /** Text of the incomplete trailing line, retained until its \n arrives. */
  #lineBuffer = "";
  /** Last turn_end reason, awaiting `final` to become the run-end event. */
  #pendingEnd: TurnEndReason | undefined;
  #runEnded = false;
  #capturedSessionId: string | undefined;

  constructor() {
    this.reset();
  }

  /** Session id from this run's run-start, for cell write-back (design D6). */
  get capturedSessionId(): string | undefined {
    return this.#capturedSessionId;
  }

  spawnRequest(config: NotebookRunConfig, cell: AgentCellRunRef, composedPrompt: string): AgentSpawnRequest {
    const request: AgentSpawnRequest = { engine: config.engine, cwd: config.cwd, prompt: composedPrompt };
    // Resume: a cell with a recorded session re-runs under --session-id (D6).
    if (cell.sessionId !== undefined) request.sessionId = cell.sessionId;
    if (config.model !== undefined) request.model = config.model;
    if (config.keyRef !== undefined) request.keyRef = config.keyRef;
    // Enabled skills ride the request (an empty list is omitted so a device
    // with no skills sends exactly the request it always did).
    if (config.skills !== undefined && config.skills.length > 0) {
      request.skills = [...config.skills];
    }
    return request;
  }

  normalize(bytes: Uint8Array): CellEvent[] {
    // stream:true keeps a multi-byte character split across chunk boundaries
    // intact; the decoder holds the partial sequence until its tail arrives.
    const text = this.#decoder.decode(bytes, { stream: true });
    return this.#consumeText(text);
  }

  end(): CellEvent[] {
    const events: CellEvent[] = [];
    // Flush decoder (a stream cut mid-character yields U+FFFD) + retained tail.
    const tail = this.#decoder.decode(new Uint8Array(0)) + this.#lineBuffer;
    this.#lineBuffer = "";
    const line = tail.endsWith("\r") ? tail.slice(0, -1) : tail;
    if (line.length > 0) events.push(...this.#mapLine(line));
    if (this.#pendingEnd !== undefined && !this.#runEnded) {
      events.push(runEndFromReason(this.#pendingEnd));
      this.#pendingEnd = undefined;
      this.#runEnded = true;
    }
    return events;
  }

  reset(): void {
    this.#decoder = new TextDecoder("utf-8");
    this.#lineBuffer = "";
    this.#pendingEnd = undefined;
    this.#runEnded = false;
    this.#capturedSessionId = undefined;
  }

  /** Line-split the accumulated text; complete lines map, the tail waits. */
  #consumeText(text: string): CellEvent[] {
    const events: CellEvent[] = [];
    this.#lineBuffer += text;
    let newlineIndex = this.#lineBuffer.indexOf("\n");
    while (newlineIndex >= 0) {
      const rawLine = this.#lineBuffer.slice(0, newlineIndex);
      this.#lineBuffer = this.#lineBuffer.slice(newlineIndex + 1);
      newlineIndex = this.#lineBuffer.indexOf("\n");
      // \r-strip: the sidecar keeps received bytes verbatim (including \r\n
      // from an ONLCR carry); normalization happens only above persistence.
      const line = rawLine.endsWith("\r") ? rawLine.slice(0, -1) : rawLine;
      // Blank framing lines carry no content: skip silently, not raw-fallback.
      if (line.length === 0) continue;
      events.push(...this.#mapLine(line));
    }
    return events;
  }

  #mapLine(line: string): CellEvent[] {
    const parsed = safeParseNdjsonLine(line);
    if (!parsed.ok) return [parsed.event]; // raw-fallback: malformed-json
    const value: unknown = parsed.value;
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
      return [rawFallback(line, "unknown-type")]; // valid JSON, not an event object
    }
    const raw = value as Record<string, unknown>;
    switch (raw.type) {
      case "session": {
        if (typeof raw.sessionId !== "string" || typeof raw.cwd !== "string") {
          return [rawFallback(line, "schema-invalid")];
        }
        const event: RunStartEvent = {
          type: "run-start",
          engine: this.engine,
          engineVersion: this.engineVersion,
          sessionId: raw.sessionId,
          cwd: raw.cwd,
        };
        if (!isRunStartEvent(event)) return [rawFallback(line, "schema-invalid")];
        this.#capturedSessionId = event.sessionId;
        return [event];
      }
      case "status": {
        const candidate: Record<string, unknown> = { type: "status", phase: raw.phase };
        if (raw.turn !== undefined) candidate.turn = raw.turn;
        if (raw.step !== undefined) candidate.step = raw.step;
        if (raw.usage !== undefined) candidate.usage = raw.usage;
        if (raw.reason !== undefined) candidate.reason = raw.reason;
        if (!isLifecycleStatusEvent(candidate)) return [rawFallback(line, "schema-invalid")];
        const statusEvent: LifecycleStatusEvent = candidate;
        if (statusEvent.phase === "turn_end" && statusEvent.reason !== undefined) {
          // Last turn_end before `final` wins (multi-turn tolerance).
          this.#pendingEnd = statusEvent.reason;
        }
        return [statusEvent];
      }
      case "thinking":
      case "text": {
        if (typeof raw.text !== "string") return [rawFallback(line, "schema-invalid")];
        const event: MessageChunkEvent = {
          type: "message-chunk",
          kind: raw.type === "thinking" ? "thinking" : "text",
          text: raw.text,
        };
        return [event];
      }
      case "tool_call": {
        if (typeof raw.callId !== "string" || typeof raw.tool !== "string") {
          return [rawFallback(line, "schema-invalid")];
        }
        const event: ToolCallEvent = { type: "tool-call", callId: raw.callId, tool: raw.tool };
        if (raw.input !== undefined) event.input = raw.input; // arbitrary engine JSON
        return [event];
      }
      case "tool_result": {
        if (typeof raw.callId !== "string" || !isToolCallStatus(raw.status)) {
          return [rawFallback(line, "schema-invalid")];
        }
        // Contract v0 pins result to string (all fixture results are strings);
        // a non-string result degrades to raw-fallback instead of guessing.
        if (raw.result !== undefined && typeof raw.result !== "string") {
          return [rawFallback(line, "schema-invalid")];
        }
        const event: ToolCallUpdateEvent = { type: "tool-call-update", callId: raw.callId, status: raw.status };
        if (raw.result !== undefined) event.result = raw.result;
        return [event];
      }
      case "final": {
        if (typeof raw.text !== "string") return [rawFallback(line, "schema-invalid")];
        const events: CellEvent[] = [{ type: "final", text: raw.text }];
        if (this.#pendingEnd !== undefined && !this.#runEnded) {
          events.push(runEndFromReason(this.#pendingEnd));
          this.#pendingEnd = undefined;
          this.#runEnded = true;
        }
        return events;
      }
      default:
        return [rawFallback(line, "unknown-type")];
    }
  }
}
