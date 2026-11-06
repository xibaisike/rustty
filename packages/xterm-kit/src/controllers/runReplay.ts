/**
 * RunReplayController (change add-notebook-run-history, tasks 4.2/4.3,
 * design D3).
 *
 * Replays a recorded run file through the SAME engine-adapter normalize path
 * and the model's frame-coalesced pipeline as a live stream — identical
 * bytes in, identical rendering out (the MockReplayAdapter equivalence
 * discipline, productized). Replay runs live in the model under
 * `replay:<entry-path>` ids: view-only, never persisted, never finalized
 * into markdown cells.
 *
 * Lazy + progressive:
 *  - bytes load via the run-file loader (text read, or paged ranges past
 *    the server's text limit) and feed the adapter in slices paced one
 *    frame apart, so the output visibly "runs";
 *  - skipReplay() feeds everything remaining in one pass (skip-to-end);
 *  - loaded bytes cache per session keyed by the document-relative entry
 *    path — re-opening never refetches; deleteRun/document-close evict.
 *
 * Persistence discipline: nothing here writes — the bytes are already on
 * disk; no sidecar, no channel, no document mutation.
 */
import type { EngineAdapter } from "../engines/types";
import type { NotebookModel } from "../models/NotebookModel";
import type { RunPhase } from "../models/outputTree";
import { runIdFromHistoryPath } from "../persist/docCodec";
import { FileStorageError, type FileStorage } from "../persist/fileStorage";
import { loadRunFile } from "../persist/runFileLoader";
import { defaultCreateAdapter } from "./NotebookController";

/** The replay id namespace (design D3): can never collide with a server run id. */
export function replayIdFor(entryPath: string): string {
  return `replay:${entryPath}`;
}

export interface RunReplayControllerOptions {
  model: NotebookModel;
  storage: FileStorage;
  /** Files-API-relative notebook document path (anchors entry resolution). */
  docPath: string;
  /** Engine → adapter factory; defaults to the built-in registry. */
  createAdapter?: (engine: string) => EngineAdapter;
  /** Bytes fed to the adapter per pacing tick; default 64 KiB. */
  sliceBytes?: number;
  /**
   * Pacing clock between slices; the default waits ~1.5 frames so the
   * model's per-frame coalescing produces VISIBLE progression. Tests inject
   * a manual stepper (or `() => Promise.resolve()` for full-speed drives).
   */
  nextSlice?: () => Promise<void>;
}

interface ActiveReplay {
  cancelled: boolean;
  skipping: boolean;
  /** Releases the in-flight pacing wait (skip/cancel), if any. */
  pending: (() => void) | null;
  cancel(): void;
  skip(): void;
}

function newControl(): ActiveReplay {
  return {
    cancelled: false,
    skipping: false,
    pending: null,
    cancel() {
      this.cancelled = true;
      this.pending?.();
    },
    skip() {
      this.skipping = true;
      this.pending?.();
    },
  };
}

function defaultNextSlice(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 24));
}

function isNotFound(error: unknown): boolean {
  return error instanceof FileStorageError && error.code === "not_found";
}

/** The recorded stub phase as a replay settle phase (undefined → interrupted). */
function terminalOr(phase: RunPhase | undefined): RunPhase {
  return phase !== undefined && phase !== "streaming" ? phase : "interrupted";
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export class RunReplayController {
  readonly #model: NotebookModel;
  readonly #storage: FileStorage;
  readonly #docPath: string;
  readonly #createAdapter: (engine: string) => EngineAdapter;
  readonly #sliceBytes: number;
  readonly #nextSlice: () => Promise<void>;

  /** Session cache of loaded run bytes by document-relative entry path. */
  readonly #cache = new Map<string, Uint8Array>();
  readonly #active = new Map<string, ActiveReplay>();

  constructor(options: RunReplayControllerOptions) {
    this.#model = options.model;
    this.#storage = options.storage;
    this.#docPath = options.docPath;
    this.#createAdapter = options.createAdapter ?? defaultCreateAdapter;
    this.#sliceBytes = options.sliceBytes ?? 64 * 1024;
    this.#nextSlice = options.nextSlice ?? defaultNextSlice;
  }

  get docPath(): string {
    return this.#docPath;
  }

  /** True while the entry's replay is open (streaming or terminal). */
  isOpen(entryPath: string): boolean {
    return this.#model.getSnapshot().runs[replayIdFor(entryPath)] !== undefined;
  }

  /**
   * Open (or return the already-open) replay for a history entry: loads the
   * bytes lazily, drives them through the adapter paced across frames, and
   * settles the run at end-of-bytes. Returns the replay id, or `undefined`
   * when the file is unavailable (the entry is marked unavailable instead).
   */
  async openReplay(cellId: string, entryPath: string): Promise<string | undefined> {
    const snapshot = this.#model.getSnapshot();
    const replayId = replayIdFor(entryPath);
    const existing = snapshot.runs[replayId];
    if (existing) {
      // Re-open: cached bytes, instantly at the settled state.
      if (existing.phase !== "streaming") return replayId;
      return replayId; // a drive is already in flight
    }
    const cell = snapshot.cells[cellId];
    if (!cell || cell.kind !== "agent") {
      throw new Error(`RunReplayController.openReplay: unknown agent cell "${cellId}"`);
    }
    const adapter = this.#createAdapter(cell.engine ?? snapshot.config.engine);
    const control = newControl();
    this.#active.set(replayId, control);
    this.#model.beginReplay(cellId, replayId);
    try {
      const cached = this.#cache.get(entryPath);
      if (cached !== undefined) {
        await this.#feedSliced(replayId, adapter, cached, control);
      } else {
        const chunks: Uint8Array[] = [];
        await loadRunFile(entryPath, {
          storage: this.#storage,
          docPath: this.#docPath,
          onChunk: async (chunk) => {
            chunks.push(chunk);
            if (!control.cancelled) await this.#feedSliced(replayId, adapter, chunk, control);
          },
        });
        this.#cache.set(entryPath, concat(chunks));
      }
      if (control.cancelled) return undefined;
      const tail = adapter.end();
      if (tail.length > 0) this.#model.applyEvents(replayId, tail);
      // Settle at the history entry's RECORDED outcome when the bytes carry
      // no terminal event (real engines may never emit one: the live run
      // completed via the process-exit path, and the doc recorded the truth).
      const recordedPhase = this.#model.getSnapshot().runs[runIdFromHistoryPath(entryPath)]?.phase;
      this.#model.endReplay(replayId, terminalOr(recordedPhase));
      // The file exists and loaded: clear any stale unavailable mark.
      this.#model.setRunUnavailable(entryPath, undefined);
      return replayId;
    } catch (error) {
      this.#active.delete(replayId);
      this.#model.removeReplay(replayId);
      if (isNotFound(error)) {
        this.#model.setRunUnavailable(entryPath, message(error));
        return undefined;
      }
      throw error;
    } finally {
      this.#active.delete(replayId);
    }
  }

  /** Skip-to-end: feed every remaining byte without pacing (one pass). */
  skipReplay(replayId: string): void {
    this.#active.get(replayId)?.skip();
  }

  /** Close an open replay (view unmount / user dismiss): drops view state. */
  closeReplay(replayId: string): void {
    this.#active.get(replayId)?.cancel();
    this.#active.delete(replayId);
    this.#model.removeReplay(replayId);
  }

  /**
   * Evict everything a deleted run owned (wired to NotebookController's
   * onRunDeleted): the cached bytes, an open replay's state, and any
   * unavailable mark for its entry path.
   */
  evictRun(runId: string): void {
    const entryPath = `runs/${runId}.ndjson`;
    const replayId = replayIdFor(entryPath);
    this.#active.get(replayId)?.cancel();
    this.#active.delete(replayId);
    this.#model.removeReplay(replayId);
    this.#cache.delete(entryPath);
    this.#model.setRunUnavailable(entryPath, undefined);
  }

  /** Drop every cached file and open replay (document close). */
  evictAll(): void {
    for (const control of this.#active.values()) control.cancel();
    this.#active.clear();
    this.#cache.clear();
    // Settled replays are view state too: a document close drops them all.
    for (const run of Object.values(this.#model.getSnapshot().runs)) {
      if (run.replay === true) this.#model.removeReplay(run.runId);
    }
  }

  /**
   * Pacing wait between slices: the injected clock, released EARLY when the
   * replay is skipped or cancelled so a parked loop never hangs.
   */
  async #pace(control: ActiveReplay): Promise<void> {
    let release: (() => void) | null = null;
    const early = new Promise<void>((resolve) => {
      release = resolve;
    });
    control.pending = release;
    try {
      await Promise.race([this.#nextSlice(), early]);
    } finally {
      control.pending = null;
    }
  }

  /** Feed bytes through the adapter in paced slices (progressive replay). */
  async #feedSliced(
    replayId: string,
    adapter: EngineAdapter,
    bytes: Uint8Array,
    control: ActiveReplay,
  ): Promise<void> {
    for (let offset = 0; offset < bytes.length; offset += this.#sliceBytes) {
      if (control.cancelled) return;
      const events = adapter.normalize(bytes.subarray(offset, offset + this.#sliceBytes));
      if (events.length > 0) this.#model.applyEvents(replayId, events);
      if (!control.skipping && offset + this.#sliceBytes < bytes.length) {
        await this.#pace(control);
      }
    }
  }
}

function concat(chunks: Uint8Array[]): Uint8Array {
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
