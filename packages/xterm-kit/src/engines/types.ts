/**
 * Engine adapter interface (change add-agent-notebook-mvp, task 3.1).
 *
 * Spec (specs/agent-engine-adapters, "Engine adapter interface"): each engine
 * integrates as an adapter that (a) builds run requests from notebook
 * configuration, the cell's session reference, and the composed prompt, and
 * (b) normalizes the engine's raw stream bytes into contract events. Adding
 * an engine requires ONLY a new adapter + a server-side template — never a
 * model or view change.
 */
import type { CellEvent } from "../contract/events";

/**
 * Notebook-level run configuration (specs/agent-notebook, "Notebook-level
 * engine configuration"). Secrets are referenced, never carried: `keyRef`
 * names a server-held secret the registry template resolves (design D4).
 */
export interface NotebookRunConfig {
  /** Engine registry key resolved server-side (e.g. "dsh-headless"). */
  engine: string;
  /** Model identifier picked in the config bar. */
  model?: string;
  /** Reference to a server-held key; NEVER a secret value. */
  keyRef?: string;
  /** Workspace root every run is pinned to (design D6: DSH sessions are per-workspace). */
  cwd: string;
  /**
   * Skill ids this device enables (change add-settings-dialog-sections,
   * task 7.4). The server resolves them to its own discovered skills and
   * prepends a bounded index to the prompt.
   */
  skills?: string[];
}

/** The slice of an agent cell an adapter needs to build a run request. */
export interface AgentCellRunRef {
  id: string;
  /** Engine session recorded from the cell's last run-start; enables resume. */
  sessionId?: string;
}

/**
 * The client → server run request (design D4): data only, never argv. The
 * server resolves the engine template + injected env from `engine`.
 * `model`/`keyRef` are optional additions so the notebook spec scenario
 * "the run request carries the new model" holds end to end; the server may
 * ignore them for engines whose template pins a model.
 */
export interface AgentSpawnRequest {
  engine: string;
  cwd: string;
  prompt: string;
  sessionId?: string;
  model?: string;
  keyRef?: string;
  /**
   * Enabled skill ids (change add-settings-dialog-sections). Omitted when the
   * device has none enabled, so a run without skills sends the same request
   * as before.
   */
  skills?: string[];
}

/**
 * Adapter contract. NORMALIZE IS INCREMENTAL AND STATEFUL (design D8
 * streaming pipeline): feed raw engine stdout bytes as they arrive off the
 * channel; complete NDJSON lines are parsed and mapped, an incomplete tail
 * is retained until a later feed. Use ONE adapter instance per run (or call
 * reset() between runs).
 *
 * Raw-byte discipline (spec "Raw-byte persistence discipline"): the adapter
 * NEVER mutates the stream — persistence happens below it on the verbatim
 * bytes; splitting, \r-stripping, and parsing happen only in here.
 */
export interface EngineAdapter {
  /** Engine registry name this adapter maps (e.g. "dsh-headless"). */
  readonly engine: string;
  /** Engine CLI version stamped onto run-start (run metadata, task 2.3). */
  readonly engineVersion: string;

  /** Build the run request for one cell run. */
  spawnRequest(
    config: NotebookRunConfig,
    cell: AgentCellRunRef,
    composedPrompt: string,
  ): AgentSpawnRequest;

  /** Feed the next chunk of raw engine stdout bytes; returns the contract events completed by this feed. */
  normalize(bytes: Uint8Array): CellEvent[];

  /**
   * Signal end-of-stream: flushes the retained tail (a truncated line
   * becomes raw-fallback, a complete unterminated line still maps) and any
   * pending terminal state (e.g. turn_end seen but no final). Returns the
   * last contract events.
   */
  end(): CellEvent[];

  /** Clear all per-run state so the instance can serve a fresh run. */
  reset(): void;
}
