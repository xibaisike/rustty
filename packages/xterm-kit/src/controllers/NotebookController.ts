/**
 * NotebookController (change add-agent-notebook-mvp, task 4.3).
 *
 * House MVC controller: the ONLY place that knows both the model and the run
 * transport. Orchestrates runCell (compose prompt → spawn request → channel
 * startRun → byte routing), cancelRun (kill + cancelled-with-partial-output),
 * and cell management passthroughs (insert/delete/move).
 *
 * D5 raw-byte discipline (non-negotiable ordering in #deliverBytes):
 * every onBytes chunk goes to the run's RawByteSidecar VERBATIM *first*
 * (persistence below normalization), and only then through the engine
 * adapter's normalize() into model events. The channel itself is
 * transport-pure: it never sees the sidecar or the adapter (agreed port
 * contract with runtime/AgentChannel, task 7.1).
 *
 * React binding lives in ./useNotebookController (useSyncExternalStore
 * bridge); this class imports nothing from React.
 */

import type { CellEvent, PermissionDecision } from "../contract/index";
import { DshHeadlessAdapter } from "../engines/dsh-headless";
import type { AgentSpawnRequest, EngineAdapter } from "../engines/types";
import type { NotebookModel, NotebookSnapshot } from "../models/NotebookModel";
import { RawByteSidecar, type SidecarSink } from "../persist/sidecar";

// ---------- run channel port (approved shape; AgentChannel satisfies it structurally) ----------

/** Optional per-run channel options (aligned with runtime/AgentChannel's RunStreamOptions). */
export interface RunChannelOptions {
  /**
   * Resume-offset provider (exactly-once rule, design D5): returns the
   * sidecar's PERSISTED byte length. May be async so a channel reattach can
   * force-flush pending sidecar writes first (persisted catches up to
   * received → the server's replay starts exactly where the sidecar ends,
   * duplication-free in-session reconnect). The controller wires it to the
   * active run's sidecar; the channel never holds the sidecar itself.
   */
  getPersistedLength?: () => number | Promise<number>;
}

/** Per-run delivery sink. Contract: invoked only after startRun/attachRun resolves; onExit is terminal. */
export interface RunByteSink {
  /** Raw engine STDOUT bytes, verbatim, in arrival order, unframed. */
  onBytes: (bytes: Uint8Array) => void;
  /** STDERR bytes — separate tag; never sidecar-appended (log = stdout only). */
  onStderr?: (bytes: Uint8Array) => void;
  /** Engine process exited; code null = killed/unknown. Terminal. */
  onExit?: (exit: { code: number | null }) => void;
  /** Transport failure (drop without reattach, HTTP error). Run may still be alive server-side. */
  onError?: (error: unknown) => void;
  /** Connection lifecycle for the cell's reconnecting badge (task 7.x). */
  onConnectionState?: (state: "attached" | "reconnecting") => void;
}

export interface RunHandle {
  /** Server-issued run id (keys model runs and sidecar files runs/<runId>.ndjson). */
  runId: string;
  /** Terminate server-side (DELETE); resolves when acknowledged. */
  kill: () => Promise<void>;
}

export interface RunChannelPort {
  /** Create + attach a fresh run (POST /api/agent/runs, then WS attach since_bytes=0). */
  startRun(
    request: AgentSpawnRequest,
    sink: RunByteSink,
    opts?: RunChannelOptions,
  ): Promise<RunHandle>;
  /** Reattach to a live run from a byte offset = sidecar.persistedLength (tasks 7.x/8.3). */
  attachRun?(
    runId: string,
    sinceBytes: number,
    sink: RunByteSink,
    opts?: RunChannelOptions,
  ): Promise<RunHandle>;
  /**
   * Forward a user answer (question answer / permission decision) to the
   * engine (surface-brief unresolved decision: the Rust POST endpoint is a
   * follow-up slice; channels without it resolve locally only).
   */
  postRunMessage?(runId: string, message: unknown): Promise<void>;
}

/**
 * Detect the "server no longer knows this run" signal (restart / stale id).
 * Canonical vocabulary: runtime/errors.ts `AgentChannelError.code ===
 * "unknown_run"` (PROTOCOL.md); `kind` is accepted as a legacy alias of the
 * original 4.3 sketch. Duck-typed on purpose — the controller must not
 * import the runtime module (ports are consumer-owned; channels satisfy them
 * structurally).
 */
export function isUnknownRunChannelError(value: unknown): boolean {
  if (!(value instanceof Error)) return false;
  const candidate = value as { code?: unknown; kind?: unknown };
  return candidate.code === "unknown_run" || candidate.kind === "unknown_run";
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

// ---------- controller ----------

const DSH_ENGINE = "dsh-headless";

/** Default adapter registry (design D2: engines plug in as thin adapters). */
export function defaultCreateAdapter(engine: string): EngineAdapter {
  if (engine === DSH_ENGINE) return new DshHeadlessAdapter();
  throw new Error(
    `NotebookController: no adapter registered for engine "${engine}"`,
  );
}

/** Sink that discards — the default until task 8.1 binds the workspace file API. */
export const noopSidecarSink: SidecarSink = { write: () => undefined };

export interface ActiveRun {
  runId: string;
  cellId: string;
  handle: RunHandle;
  adapter: EngineAdapter;
  sidecar: RawByteSidecar;
  cancelled: boolean;
}

/** Seed content for a sidecar whose file already exists (recovery attach). */
export interface SidecarSeed {
  /** The persisted document text the sink must continue from (no re-write of it). */
  text: string;
}

export interface NotebookControllerOptions {
  model: NotebookModel;
  channel: RunChannelPort;
  /** Engine → adapter factory; defaults to the built-in registry (dsh-headless). */
  createAdapter?: (engine: string) => EngineAdapter;
  /**
   * Sidecar factory per run; defaults to a noop-sink sidecar (MVP-0). The
   * optional seed carries already-persisted content for recovery attaches
   * (task 8.3): the sink continues the file instead of recreating it.
   */
  createSidecar?: (runId: string, seed?: SidecarSeed) => RawByteSidecar;
  /**
   * Run-file deletion port (change add-notebook-run-history, task 5.2):
   * deletes the run's sidecar FILE; wired by the composition root to
   * `storage.deleteFile(sidecarPathFor(docPath, runId))`. Without it,
   * deleteRun throws (feature not wired).
   */
  deleteRunFile?: (runId: string) => Promise<void>;
  /**
   * Post-deletion hook (wired to RunReplayController.evictRun): drops the
   * deleted run's cached bytes and any open replay state.
   */
  onRunDeleted?: (runId: string) => void;
  /**
   * Enabled skill ids for THIS device (change add-settings-dialog-sections,
   * task 7.4). Read per run, not per mount, so a skill enabled in Settings
   * applies to the next run of an already-open notebook. Absent = no skills.
   */
  getEnabledSkills?: () => readonly string[];
}

/** Composed-prompt marker for an injected cell reference (greppable, task 9.2 UI). */
export function refMarker(refCellId: string): string {
  return `[@ref ${refCellId}]`;
}

export class NotebookController {
  readonly #model: NotebookModel;
  readonly #channel: RunChannelPort;
  readonly #createAdapter: (engine: string) => EngineAdapter;
  readonly #createSidecar: (
    runId: string,
    seed?: SidecarSeed,
  ) => RawByteSidecar;
  readonly #deleteRunFile?: (runId: string) => Promise<void>;
  readonly #onRunDeleted?: (runId: string) => void;
  readonly #getEnabledSkills?: () => readonly string[];
  #activeByCell = new Map<string, ActiveRun>();
  #activeByRun = new Map<string, ActiveRun>();

  constructor(options: NotebookControllerOptions) {
    this.#model = options.model;
    this.#channel = options.channel;
    this.#createAdapter = options.createAdapter ?? defaultCreateAdapter;
    // Injected factories name runs/<runId>.ndjson (task 8.1); the MVP-0
    // default discards after the byte-identity invariants are exercised.
    this.#createSidecar =
      options.createSidecar ??
      (() => new RawByteSidecar({ sink: noopSidecarSink }));
    this.#deleteRunFile = options.deleteRunFile;
    this.#onRunDeleted = options.onRunDeleted;
    this.#getEnabledSkills = options.getEnabledSkills;
  }

  get model(): NotebookModel {
    return this.#model;
  }

  activeRunFor(cellId: string): ActiveRun | undefined {
    return this.#activeByCell.get(cellId);
  }

  /**
   * Compose the run prompt (specs/agent-notebook "Prompt composition"):
   * notebook context block + resolved @-references (finalized outputs of the
   * referenced cells) + the cell's own prompt. This composed string — and
   * only it — is what the run receives.
   */
  composePrompt(cellId: string): string {
    const state = this.#model.getSnapshot();
    const cell = state.cells[cellId];
    if (!cell || cell.kind !== "agent") {
      throw new Error(
        `NotebookController.composePrompt: unknown agent cell "${cellId}"`,
      );
    }
    const parts: string[] = [];
    const context = state.config.contextBlock.trim();
    if (context.length > 0) parts.push(context);
    for (const refId of cell.refs) {
      const resolved = resolveRefOutput(state, refId);
      if (resolved === undefined) continue; // unknown ref or no finalized output yet: skipped, documented
      parts.push(`${refMarker(refId)}\n${resolved}`);
    }
    parts.push(cell.prompt);
    return parts.join("\n\n");
  }

  async summarizeCellTitle(cellId: string): Promise<string> {
    const state = this.#model.getSnapshot();
    const cell = state.cells[cellId];
    if (!cell || cell.kind !== "agent") {
      throw new Error(
        `NotebookController.summarizeCellTitle: unknown agent cell "${cellId}"`,
      );
    }

    const engine = cell.engine ?? state.config.engine;
    const model = cell.model ?? state.config.model;
    const latestRunId = cell.runIds[cell.runIds.length - 1];
    const latestRun =
      latestRunId !== undefined ? state.runs[latestRunId] : undefined;
    const latestAnswer =
      latestRun !== undefined && latestRun.phase !== "streaming"
        ? latestRun.markdown.slice(-8000)
        : "";
    const titlePrompt = [
      "Create a concise title for this agent cell in the same language as its content.",
      "Return only the title on one line, without quotes or markdown.",
      `Cell prompt:\n${cell.prompt.slice(0, 8000)}`,
      latestAnswer.length > 0 ? `Latest answer:\n${latestAnswer}` : "",
    ]
      .filter(Boolean)
      .join("\n\n");
    const adapter = this.#createAdapter(engine);
    const request = adapter.spawnRequest(
      {
        engine,
        model: model.length > 0 ? model : undefined,
        keyRef:
          state.config.keyRef.length > 0 ? state.config.keyRef : undefined,
        cwd: cell.cwd ?? state.config.cwd,
      },
      { id: cellId },
      titlePrompt,
    );

    return new Promise<string>((resolve, reject) => {
      let settled = false;
      let finalText: string | undefined;
      let messageText = "";
      let runError: string | undefined;
      const finish = (error?: Error, title?: string): void => {
        if (settled) return;
        settled = true;
        if (error !== undefined) reject(error);
        else if (title !== undefined) {
          this.#model.setCellTitle(cellId, title);
          resolve(title);
        } else reject(new Error("The engine returned an empty title."));
      };
      const collect = (events: CellEvent[]): void => {
        for (const event of events) {
          if (event.type === "final") finalText = event.text;
          else if (event.type === "message-chunk" && event.kind === "text")
            messageText += event.text;
          else if (event.type === "run-end" && event.status === "error")
            runError = event.error?.message ?? "The title request failed.";
        }
      };
      const sink: RunByteSink = {
        onBytes: (bytes) => collect(adapter.normalize(bytes)),
        onExit: ({ code }) => {
          collect(adapter.end());
          if (runError !== undefined) {
            finish(new Error(runError));
            return;
          }
          if (code !== 0) {
            finish(
              new Error("The title request did not complete successfully."),
            );
            return;
          }
          const rawTitle = (finalText ?? messageText)
            .trim()
            .split(/\r?\n/, 1)[0]!
            .replace(/^#{1,6}\s+/, "")
            .replace(/^["'“”‘’`]+|["'“”‘’`]+$/g, "")
            .trim();
          const title = Array.from(rawTitle).slice(0, 80).join("");
          finish(undefined, title || undefined);
        },
        onError: (error) =>
          finish(error instanceof Error ? error : new Error(String(error))),
      };
      void this.#channel
        .startRun(request, sink)
        .catch((error: unknown) =>
          finish(error instanceof Error ? error : new Error(String(error))),
        );
    });
  }

  /**
   * Run an agent cell: compose → spawn request (resume via the cell's
   * recorded sessionId) → channel.startRun → pipe bytes (sidecar FIRST, then
   * adapter → model). Resolves with the server-issued runId.
   */
  async runCell(cellId: string): Promise<string> {
    const state = this.#model.getSnapshot();
    const cell = state.cells[cellId];
    if (!cell || cell.kind !== "agent") {
      throw new Error(
        `NotebookController.runCell: unknown agent cell "${cellId}"`,
      );
    }
    if (this.#activeByCell.has(cellId)) {
      throw new Error(
        `NotebookController.runCell: cell "${cellId}" already has an active run`,
      );
    }
    const engine = cell.engine ?? state.config.engine;
    // Per-cell settings override the notebook defaults for THIS cell only.
    const model = cell.model ?? state.config.model;
    const cwd = cell.cwd ?? state.config.cwd;
    // Skipped @-references are stated in the run's FIRST record line instead
    // of vanishing silently (UIUX.md §5.10 composition result).
    const skippedNotes = cell.refs
      .filter((refId) => resolveRefOutput(state, refId) === undefined)
      .map((refId) => `@${refId} skipped — no finalized output yet`);
    const adapter = this.#createAdapter(engine);
    const skills = this.#getEnabledSkills?.() ?? [];
    const request = adapter.spawnRequest(
      {
        engine,
        model: model.length > 0 ? model : undefined,
        keyRef:
          state.config.keyRef.length > 0 ? state.config.keyRef : undefined,
        cwd,
        skills: skills.length > 0 ? [...skills] : undefined,
      },
      { id: cellId, sessionId: cell.sessionId },
      this.composePrompt(cellId),
    );

    // Bytes arriving before the ActiveRun registration are buffered (the port
    // contract says the sink fires post-resolve; buffering keeps a violating
    // transport from losing the head of the stream).
    const holder: { active?: ActiveRun } = {};
    const preHandle: Uint8Array[] = [];
    const sink = this.#createRunSink(holder, preHandle);

    const handle = await this.#channel.startRun(request, sink, {
      // Async provider (runtime RunStreamOptions alignment): force-flush the
      // sidecar first so an auto-reattach resumes from persisted == received
      // — duplication-free in-session reconnect. A failed flush re-queues its
      // bytes (sidecar contract), so the prefix length stays valid.
      getPersistedLength: async () => {
        const sidecar = holder.active?.sidecar;
        if (!sidecar) return 0;
        try {
          await sidecar.flush();
        } catch {
          // lastError stays on the sidecar; persisted prefix is still valid
        }
        return sidecar.persistedLength;
      },
    });
    const sidecar = this.#createSidecar(handle.runId);
    const active: ActiveRun = {
      runId: handle.runId,
      cellId,
      handle,
      adapter,
      sidecar,
      cancelled: false,
    };
    holder.active = active;
    this.#activeByCell.set(cellId, active);
    this.#activeByRun.set(handle.runId, active);
    this.#model.beginRun(cellId, handle.runId, {
      engine,
      model: model.length > 0 ? model : undefined,
      notes: skippedNotes,
    });
    for (const bytes of preHandle) this.#deliverBytes(active, bytes);
    return handle.runId;
  }

  /**
   * Attach an EXISTING server run to a cell (task 8.3 recovery: mid-run
   * reload / reopen). The run's persisted sidecar content is replayed into
   * the model FIRST (seedText — bytes the file already holds, never appended
   * to it again), the cell shows `reconnecting`, then the channel attaches
   * at exactly the seed's byte length (design D5 resume point) and streams
   * the remainder — covering both benign races: the run is still alive, or
   * it finished while disconnected (replay tail + exit frame → finalize,
   * spec scenario "The run finished while disconnected").
   */
  async attachExistingRun(
    cellId: string,
    runId: string,
    options: { seedText?: string } = {},
  ): Promise<void> {
    const state = this.#model.getSnapshot();
    const cell = state.cells[cellId];
    if (!cell || cell.kind !== "agent") {
      throw new Error(
        `NotebookController.attachExistingRun: unknown agent cell "${cellId}"`,
      );
    }
    if (this.#activeByCell.has(cellId)) {
      throw new Error(
        `NotebookController.attachExistingRun: cell "${cellId}" already has an active run`,
      );
    }
    if (typeof this.#channel.attachRun !== "function") {
      throw new Error(
        "NotebookController.attachExistingRun: channel does not support attachRun",
      );
    }
    const adapter = this.#createAdapter(cell.engine ?? state.config.engine);
    const seedText = options.seedText ?? "";
    const seedBytes = new TextEncoder().encode(seedText);
    const seed = seedText.length > 0 ? { text: seedText } : undefined;

    const holder: { active?: ActiveRun } = {};
    const preHandle: Uint8Array[] = [];
    const sink = this.#createRunSink(holder, preHandle);
    const sidecar = this.#createSidecar(runId, seed);

    const handle = await this.#channel.attachRun(
      runId,
      seedBytes.length,
      sink,
      {
        getPersistedLength: async () => {
          try {
            await sidecar.flush();
          } catch {
            // re-queued; the persisted prefix stays the valid resume point
          }
          return seedBytes.length + sidecar.persistedLength;
        },
      },
    );

    const active: ActiveRun = {
      runId,
      cellId,
      handle,
      adapter,
      sidecar,
      cancelled: false,
    };
    const engine = cell.engine ?? state.config.engine;
    const model = cell.model ?? state.config.model;
    this.#model.beginRun(cellId, runId, {
      engine,
      model: model.length > 0 ? model : undefined,
    });
    if (seedBytes.length > 0) {
      // Rebuild model state from the PERSISTED bytes only; the server
      // replays everything from this offset onward (exactly-once).
      this.#model.applyEvents(runId, adapter.normalize(seedBytes));
      this.#model.flushNow();
    }
    const run = this.#model.getSnapshot().runs[runId];
    if (run?.phase === "streaming") {
      this.#model.setCellStatus(cellId, "reconnecting");
    }
    holder.active = active;
    this.#activeByCell.set(cellId, active);
    this.#activeByRun.set(runId, active);
    for (const bytes of preHandle) this.#deliverBytes(active, bytes);
  }

  /**
   * Cancel: mark cancelled locally FIRST (deactivating the sink so a racing
   * exit frame cannot re-label the run), keep the streamed text (the model
   * finalizes partial output with a cancelled footer), best-effort kill
   * server-side, then flush the sidecar. A kill rejection does not undo the
   * local cancel — cancel intent is authoritative (spec: "Cancelling SHALL
   * kill the run and mark the partial output cancelled").
   */
  async cancelRun(cellId: string): Promise<void> {
    const active = this.#activeByCell.get(cellId);
    if (!active) return; // nothing active: cancel is a no-op
    active.cancelled = true;
    this.#deactivate(active);
    this.#model.markRunCancelled(active.runId); // flushNow() inside: partial output complete
    try {
      await active.handle.kill();
    } catch {
      // transport already gone; local cancel still applies
    }
    await this.#flushSidecar(active);
  }

  // ---------- cell management passthroughs ----------

  insertCell(
    kind: "agent",
    options?: { prompt?: string; atIndex?: number },
  ): string;
  insertCell(
    kind: "markdown",
    options?: { text?: string; atIndex?: number },
  ): string;
  insertCell(
    kind: "xterm",
    options?: { title?: string; atIndex?: number },
  ): string;
  insertCell(
    kind: "agent" | "markdown" | "xterm",
    options: {
      prompt?: string;
      text?: string;
      title?: string;
      atIndex?: number;
    } = {},
  ): string {
    if (kind === "agent")
      return this.#model.insertAgentCell({
        prompt: options.prompt,
        atIndex: options.atIndex,
      });
    if (kind === "xterm")
      return this.#model.insertXtermCell({
        title: options.title,
        atIndex: options.atIndex,
      });
    return this.#model.insertMarkdownCell({
      text: options.text,
      atIndex: options.atIndex,
    });
  }

  deleteCell(cellId: string): void {
    this.#model.deleteCell(cellId);
  }

  /**
   * Delete a recorded run (change add-notebook-run-history, task 5.2,
   * design D4). FILE-FIRST ordering: the sidecar file is deleted through the
   * injected port; only on success are the model stub + document index entry
   * removed and the replay cache evicted — so a failed deletion leaves the
   * index truthful, and a lost document save afterwards degrades to a
   * gracefully-unavailable entry instead of an orphaned file.
   *
   * The run's output cell is removed WITH it (UIUX.md §2.4: the tab and its
   * content are the same record); a hand-edited output is demoted to a plain
   * markdown cell instead of being destroyed (design D7). Active runs are
   * rejected (cancel first); replay ids are not deletable here.
   */
  async deleteRun(cellId: string, runId: string): Promise<void> {
    const state = this.#model.getSnapshot();
    const cell = state.cells[cellId];
    if (!cell || cell.kind !== "agent") {
      throw new Error(
        `NotebookController.deleteRun: unknown agent cell "${cellId}"`,
      );
    }
    if (this.#activeByRun.has(runId)) {
      throw new Error(
        `NotebookController.deleteRun: run "${runId}" is active (cancel it first)`,
      );
    }
    const run = state.runs[runId];
    if (
      !run ||
      run.replay === true ||
      run.cellId !== cellId ||
      !cell.runIds.includes(runId)
    ) {
      throw new Error(
        `NotebookController.deleteRun: cell "${cellId}" has no recorded run "${runId}"`,
      );
    }
    if (this.#deleteRunFile === undefined) {
      throw new Error(
        "NotebookController.deleteRun: no deleteRunFile port wired",
      );
    }
    await this.#deleteRunFile(runId); // FILE FIRST (design D4 ordering)
    this.#onRunDeleted?.(runId);
    this.#model.removeRun(cellId, runId);
  }

  moveCell(cellId: string, toIndex: number): void {
    this.#model.moveCell(cellId, toIndex);
  }

  /**
   * Answer a pending question on the cell's active run: the model records
   * the answer into the run's blocks (the document shows the decision), then
   * the channel forwards it to the engine when it supports postRunMessage.
   */
  async answerQuestion(
    cellId: string,
    questionId: string,
    answer: string,
  ): Promise<void> {
    const active = this.#activeByCell.get(cellId);
    if (!active) return;
    this.#model.resolveQuestion(active.runId, questionId, answer);
    await this.#channel.postRunMessage?.(active.runId, {
      type: "question-answer",
      questionId,
      answer,
    });
  }

  /** Resolve a pending permission request on the cell's active run. */
  async resolvePermission(
    cellId: string,
    requestId: string,
    decision: PermissionDecision,
  ): Promise<void> {
    const active = this.#activeByCell.get(cellId);
    if (!active) return;
    this.#model.resolvePermission(active.runId, requestId, decision);
    await this.#channel.postRunMessage?.(active.runId, {
      type: "permission-response",
      requestId,
      decision,
    });
  }

  dispose(): void {
    for (const active of [...this.#activeByCell.values()]) {
      void active.handle.kill().catch(() => undefined);
      this.#deactivate(active);
    }
    this.#model.dispose();
  }

  // ---------- internals ----------

  /**
   * The per-run byte sink shared by runCell and attachExistingRun: routes
   * through the holder (bytes before registration buffer into preHandle) and
   * applies the D5 discipline inside #deliverBytes.
   */
  #createRunSink(
    holder: { active?: ActiveRun },
    preHandle: Uint8Array[],
  ): RunByteSink {
    return {
      onBytes: (bytes) => {
        if (holder.active) this.#deliverBytes(holder.active, bytes);
        else preHandle.push(bytes);
      },
      // stderr is diagnostics-only; never sidecar-appended, never normalized.
      onStderr: () => undefined,
      onExit: (exit) => {
        if (holder.active) void this.#handleExit(holder.active, exit.code);
      },
      onError: (error) => {
        if (holder.active) this.#handleChannelError(holder.active, error);
      },
      onConnectionState: (connectionState) => {
        if (holder.active)
          this.#handleConnectionState(holder.active, connectionState);
      },
    };
  }

  /** D5 ordering: sidecar append VERBATIM first, normalize second. */
  #deliverBytes(active: ActiveRun, bytes: Uint8Array): void {
    // Persistence stays verbatim even post-cancel so the sidecar length
    // remains a valid replay offset; normalization stops for cancelled runs.
    active.sidecar.append(bytes);
    if (active.cancelled) return;
    const events = active.adapter.normalize(bytes);
    if (events.length > 0) this.#model.applyEvents(active.runId, events);
  }

  async #handleExit(active: ActiveRun, code: number | null): Promise<void> {
    if (!this.#activeByRun.has(active.runId)) return; // cancelled/deactivated already
    const tail = active.adapter.end();
    if (tail.length > 0) this.#model.applyEvents(active.runId, tail);
    this.#model.markRunEndedFromExit(active.runId, code);
    await this.#flushSidecar(active);
    this.#deactivate(active);
  }

  #handleChannelError(active: ActiveRun, error: unknown): void {
    if (!this.#activeByRun.has(active.runId)) return;
    if (isUnknownRunChannelError(error)) {
      // Run is gone server-side (restart): interrupted, sessionId retained
      // for a resuming re-run (task 8.3 UX).
      this.#model.setCellStatus(active.cellId, "interrupted");
      this.#deactivate(active);
      void this.#flushSidecar(active);
      return;
    }
    this.#model.markRunFailed(active.runId, {
      code: "CHANNEL",
      message: errorMessage(error),
    });
    this.#deactivate(active);
    void this.#flushSidecar(active);
  }

  #handleConnectionState(
    active: ActiveRun,
    connectionState: "attached" | "reconnecting",
  ): void {
    if (!this.#activeByRun.has(active.runId)) return;
    if (connectionState === "reconnecting") {
      this.#model.setCellStatus(active.cellId, "reconnecting");
      return;
    }
    // Re-attached: back to running only while the run is still streaming.
    const snapshot = this.#model.getSnapshot();
    const cell = snapshot.cells[active.cellId];
    const run = snapshot.runs[active.runId];
    if (
      cell?.kind === "agent" &&
      cell.status === "reconnecting" &&
      run?.phase === "streaming"
    ) {
      this.#model.setCellStatus(active.cellId, "running");
    }
  }

  async #flushSidecar(active: ActiveRun): Promise<void> {
    try {
      await active.sidecar.flush();
    } catch {
      // The sidecar re-queued the failed bytes and keeps lastError; the next
      // flush (append cycle, run-end, pagehide hook) retries. Persistence
      // failures must never break run bookkeeping.
    }
  }

  #deactivate(active: ActiveRun): void {
    this.#activeByCell.delete(active.cellId);
    this.#activeByRun.delete(active.runId);
  }
}

/**
 * Resolve one @-reference to finalized output text: a markdown cell
 * reference resolves to its text; an agent cell reference resolves to the
 * text of its LATEST finalized output cell (undefined when it has none).
 */
export function resolveRefOutput(
  state: NotebookSnapshot,
  refCellId: string,
): string | undefined {
  const cell = state.cells[refCellId];
  if (!cell) return undefined;
  if (cell.kind === "markdown") return cell.text;
  if (cell.kind !== "agent") return undefined; // xterm cells carry no referencable output
  for (let index = cell.runIds.length - 1; index >= 0; index -= 1) {
    const run = state.runs[cell.runIds[index]!];
    if (run?.finalizedCellId === undefined) continue;
    const output = state.cells[run.finalizedCellId];
    if (output && output.kind === "markdown") return output.text;
  }
  return undefined;
}
