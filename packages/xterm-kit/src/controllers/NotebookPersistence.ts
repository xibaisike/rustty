/**
 * NotebookPersistence (change add-agent-notebook-mvp, task 8.1).
 *
 * Live document open/save wiring over the FileStorage port:
 *  - open(): readText → decodeNotebookDoc → model.hydrate (cells, order,
 *    sessionIds, finalized outputs, handEdited, refs, config); returns the
 *    doc-recorded active-run bindings for task 8.3 recovery.
 *  - save(): encode the current snapshot → optimistic writeText with the
 *    tracked etag. POLICY on 409 file_changed (lead-approved, design's
 *    multi-tab tolerance "last-writer-wins for the sidecar/document"):
 *    republish UNCONDITIONALLY (this tab's live model is its truth), count
 *    the conflict, and surface it through onConflict (the harness shows it
 *    in the status line). A vanished file (not_found on the optimistic PUT
 *    path) also falls back to the unconditional upload.
 *  - startAutoSave(): model subscription + BOUNCED debounce (same shape as
 *    the sidecar's: quiet period, hard maxWait so a busy stream can't
 *    starve saves). Flushes encode-and-diff: unchanged document text is a
 *    no-op write skip, so pure streaming frames (runs map only) never touch
 *    the network. A NEW run appearing forces an immediate save (default on)
 *    so the doc's activeRunId binding is on disk before any mid-run reload.
 *  - pagehide: register flushAutoSave() alongside PagehideFlushPolicy's
 *    sidecar flushes (harness/app level, task 8.2 live wiring).
 *
 * Secrets: the document structurally cannot carry them — the codec reads
 * only declared fields and the mapping only feeds it keyRef (task 8.1
 * "no secret value can appear in serialized output"; asserted live in the
 * acceptance evidence).
 *
 * ═══════════════════════════════════════════════════════════════════════
 * INTEGRATION RECIPE for the app's NotebookSurface (task-7 seam swap;
 * canonical — the dev harness in dev/main.tsx is the reference consumer):
 *
 *   // 1. Compose (all injected; no globals, no harness coupling):
 *   const model = new NotebookModel({ initialConfig: { cwd: wsDefault } });
 *   const channel = new AgentChannel({ transport: createBrowserTransport({ getToken }), getToken });
 *   const storage = createHttpFileStorage({ getToken });
 *   const policy = new PagehideFlushPolicy();               // window pagehide
 *   const controller = new NotebookController({
 *     model, channel,
 *     createSidecar: (runId, seed) => {                     // seed = recovery
 *       // FileStorage-backed sink: streaming-TextDecoder text accumulation,
 *       // full-content upload per flush, failed-chunk identity retry dedupe,
 *       // seeded instances CONTINUE the existing file. Reference impl:
 *       // `HttpSidecarSink` in dev/main.tsx (task 7.2 harness) — lift it (or
 *       // an equivalent) into the app surface; promotion into src/persist/
 *       // is rust-agent's call since that directory is theirs.
 *       const sidecar = new RawByteSidecar({ sink: <FileStorage sidecar sink> });
 *       policy.track(sidecar);                              // 8.2 sidecar flush
 *       return sidecar;
 *     },
 *   });
 *   const persistence = new NotebookPersistence({ model, storage, docPath, onConflict });
 *
 *   // Run history (change add-notebook-run-history): replay + deletion wire
 *   // through the same storage/docPath pair. Construct the replay controller
 *   // BEFORE the NotebookController (its onRunDeleted hook references it):
 *   //   const replay = new RunReplayController({ model, storage, docPath });
 *   //   new NotebookController({ model, channel, createSidecar,
 *   //     deleteRunFile: (runId) => storage.deleteFile(sidecarPathFor(docPath, runId)),
 *   //     onRunDeleted: (runId) => replay.evictRun(runId) });
 *   //   <NotebookContextProvider controller={controller} replay={replay}>
 *   // Opening a DIFFERENT document on the same model: replay.evictAll()
 *   // before persistence.open() so cached bytes never leak across documents.
 *
 *   // 2. Open BEFORE anything renders/runs:
 *   const opened = await persistence.open();
 *   if (!opened.existed)          → NEW doc: seed initial cells/config now
 *                                   (initialConfig/?ws= defaults apply ONLY here);
 *   if ("invalidDocument" in opened) → surface opened.invalidDocument.code/
 *                                   message (app UX); the model is untouched and
 *                                   the next save() republishes over the corrupt
 *                                   file against the tracked etag;
 *   else                          → model is hydrated (ids/order/config exact).
 *
 *   // 3. Recovery (8.3) — after open(), before user runs; async-safe to
 *   //    render first (reconnecting/interrupted badges update live):
 *   await recoverRunsOnOpen({ model, controller, channel, storage, docPath,
 *                             bindings: opened.bindings });
 *   // alive/exited → attachExistingRun (needs the createSidecar seed support
 *   // above: the sink CONTINUES the existing file, never rewrites the seed);
 *   // gone → cell interrupted with sessionId kept. Bindings come from the
 *   // DOC only (activeRunId) — no localStorage anywhere.
 *
 *   // 4. Auto-save + pagehide:
 *   persistence.startAutoSave();   // bounded debounce; force-saves the
 *                                  // activeRunId binding when a new run appears
 *   window.addEventListener("pagehide", () => { void persistence.flushAutoSave(); });
 *
 *   // 5. cwd/config caveat: frontmatter config is AUTHORITATIVE for existing
 *   // docs — hydrate merges doc fields OVER initialConfig, and fields the doc
 *   // OMITS (empty at save time) fall back to initialConfig. So pass ?ws=/
 *   // surface defaults as initialConfig for the NEW-doc case only; do not
 *   // re-apply them after open().
 * ═══════════════════════════════════════════════════════════════════════
 */
import { FileStorageError, type FileStorage } from "../persist/fileStorage";
import {
  NotebookCodecError,
  decodeNotebookDoc,
  encodeNotebookDoc,
  type NotebookDoc,
} from "../persist/docCodec";
import type { NotebookModel } from "../models/NotebookModel";
import { activeBindingsFromDoc, docFromSnapshot, hydrationFromDoc, type ActiveRunBinding } from "./notebookDocMapping";

export interface NotebookPersistenceOptions {
  model: NotebookModel;
  storage: FileStorage;
  /** Files-API-relative document path, e.g. "nb/notebook.md". */
  docPath: string;
  /** Quiet period before an auto-save; default 400 ms. */
  autoSaveDebounceMs?: number;
  /** Hard bound on auto-save delay under continuous change; default 2000 ms. */
  autoSaveMaxWaitMs?: number;
  /** Notified after a last-writer-wins republish (409 file_changed). */
  onConflict?: (info: { docPath: string; conflicts: number }) => void;
  /** Notified after every real write. */
  onSaved?: (info: { version: string | undefined; conflict: boolean }) => void;
}

export interface SaveResult {
  /** False when the encoded document was unchanged (write skipped). */
  written: boolean;
  /** True when a 409 forced the last-writer-wins republish. */
  conflict: boolean;
  version: string | undefined;
}

/**
 * Result of open(): `existed:false` (fresh workspace), a decoded document, or
 * a typed INVALID-DOCUMENT state (decode failure) the consuming UX can
 * surface — the model is left untouched in that case, and a subsequent
 * save() republishes the live model over the corrupt file using the tracked
 * etag (optimistic; a concurrent fixer still gets its 409 → LWW path).
 */
export type OpenResult =
  | { existed: false; bindings: ActiveRunBinding[] }
  | { existed: true; doc: NotebookDoc; bindings: ActiveRunBinding[] }
  | { existed: true; invalidDocument: { code: string; message: string }; bindings: ActiveRunBinding[] };

const DEFAULT_DEBOUNCE_MS = 400;
const DEFAULT_MAX_WAIT_MS = 2000;

function isFileStorageError(error: unknown, code: string): boolean {
  return error instanceof FileStorageError && error.code === code;
}

export class NotebookPersistence {
  readonly #model: NotebookModel;
  readonly #storage: FileStorage;
  readonly #docPath: string;
  readonly #debounceMs: number;
  readonly #maxWaitMs: number;
  readonly #onConflict: NotebookPersistenceOptions["onConflict"];
  readonly #onSaved: NotebookPersistenceOptions["onSaved"];

  /** Last known server etag (optimistic concurrency); undefined = never read/written. */
  #version: string | undefined;
  #lastSavedText: string | undefined;
  #conflicts = 0;
  #unsub: (() => void) | null = null;
  #timer: ReturnType<typeof setTimeout> | null = null;
  #firstPendingAt: number | null = null;
  #saving: Promise<SaveResult> | null = null;

  constructor(options: NotebookPersistenceOptions) {
    this.#model = options.model;
    this.#storage = options.storage;
    this.#docPath = options.docPath;
    this.#debounceMs = options.autoSaveDebounceMs ?? DEFAULT_DEBOUNCE_MS;
    this.#maxWaitMs = options.autoSaveMaxWaitMs ?? DEFAULT_MAX_WAIT_MS;
    this.#onConflict = options.onConflict;
    this.#onSaved = options.onSaved;
  }

  get docPath(): string {
    return this.#docPath;
  }

  get version(): string | undefined {
    return this.#version;
  }

  get conflicts(): number {
    return this.#conflicts;
  }

  /** Encode the live model into the document text (pure; no I/O). */
  encodeCurrent(): string {
    return encodeNotebookDoc(docFromSnapshot(this.#model.getSnapshot()));
  }

  /** Read + decode + hydrate. A missing document leaves the model untouched. */
  async open(): Promise<OpenResult> {
    const read = await this.#storage.readText(this.#docPath);
    if (read === null) return { existed: false, bindings: [] };
    this.#version = read.version;
    let doc: NotebookDoc;
    try {
      doc = decodeNotebookDoc(read.content);
    } catch (error) {
      // Corrupt/hand-mangled document: surface the typed state (app UX per
      // lead's API guidance); the model keeps whatever it currently holds
      // and lastSavedText stays unset so the next save() rewrites from the
      // live model (against the tracked etag — never blind).
      this.#lastSavedText = undefined;
      return {
        existed: true,
        invalidDocument: {
          code: error instanceof NotebookCodecError ? error.code : "decode_error",
          message: error instanceof Error ? error.message : String(error),
        },
        bindings: [],
      };
    }
    this.#lastSavedText = read.content;
    this.#model.hydrate(hydrationFromDoc(doc));
    return { existed: true, doc, bindings: activeBindingsFromDoc(doc) };
  }

  /**
   * Write the live document. Unchanged text → skipped no-op. Optimistic
   * (tracked etag); file_changed → last-writer-wins republish + conflict
   * accounting (policy rationale in the module header).
   */
  async save(): Promise<SaveResult> {
    const text = this.encodeCurrent();
    if (text === this.#lastSavedText) {
      return { written: false, conflict: false, version: this.#version };
    }
    let version: string;
    let conflict = false;
    try {
      version = await this.#storage.writeText(this.#docPath, text, this.#version);
    } catch (error) {
      const vanished = isFileStorageError(error, "not_found");
      if (!vanished && !isFileStorageError(error, "file_changed")) throw error;
      if (!vanished) {
        this.#conflicts += 1;
        this.#onConflict?.({ docPath: this.#docPath, conflicts: this.#conflicts });
      }
      conflict = !vanished;
      // Last-writer-wins (or recreate): unconditional upload.
      version = await this.#storage.writeText(this.#docPath, text);
    }
    this.#version = version;
    this.#lastSavedText = text;
    this.#onSaved?.({ version, conflict });
    return { written: true, conflict, version };
  }

  /**
   * Subscribe to the model and auto-save on doc-relevant changes (bounded
   * debounce). A NEW run forces an immediate save by default
   * (forceSaveOnNewRun) so the doc's activeRunId binding reaches disk before
   * any mid-run reload — call this AFTER open() so hydrated run stubs count
   * as known. Returns the stop function.
   */
  startAutoSave(options?: { forceSaveOnNewRun?: boolean }): () => void {
    if (this.#unsub) return this.#unsub;
    const forceOnNewRun = options?.forceSaveOnNewRun ?? true;
    const knownRuns = new Set(Object.keys(this.#model.getSnapshot().runs));
    // Run-history mutations (terminal transitions, interruption recording,
    // deletion) force the SAME immediate save: the persisted index entry is
    // the only record of the run file (change add-notebook-run-history 3.2).
    let lastHistoryVersion = this.#model.getSnapshot().runHistoryVersion;
    this.#unsub = this.#model.subscribe(() => {
      const snapshot = this.#model.getSnapshot();
      const historyVersion = snapshot.runHistoryVersion;
      if (historyVersion !== lastHistoryVersion) {
        lastHistoryVersion = historyVersion;
        void this.#autoFlush(); // immediate: the history entry must survive a reload NOW
        return;
      }
      if (forceOnNewRun) {
        let sawNewRun = false;
        for (const runId of Object.keys(snapshot.runs)) {
          if (!knownRuns.has(runId)) {
            knownRuns.add(runId);
            sawNewRun = true;
          }
        }
        if (sawNewRun) {
          void this.#autoFlush(); // immediate: the binding must survive a reload NOW
          return;
        }
      }
      this.#scheduleAutoSave();
    });
    const stop = (): void => {
      this.#unsub?.();
      this.#unsub = null;
      this.#clearTimer();
    };
    return stop;
  }

  /** Immediate save if dirty (pagehide, run-end forcing, tests). */
  async flushAutoSave(): Promise<SaveResult> {
    this.#clearTimer();
    this.#firstPendingAt = null;
    return this.save();
  }

  /** True when the live document differs from the last saved text. */
  isDirty(): boolean {
    return this.encodeCurrent() !== this.#lastSavedText;
  }

  dispose(): void {
    this.#unsub?.();
    this.#unsub = null;
    this.#clearTimer();
  }

  #scheduleAutoSave(): void {
    const now = Date.now();
    if (this.#firstPendingAt === null) this.#firstPendingAt = now;
    if (now - this.#firstPendingAt >= this.#maxWaitMs) {
      void this.#autoFlush();
      return;
    }
    this.#clearTimer();
    this.#timer = setTimeout(() => {
      this.#timer = null;
      void this.#autoFlush();
    }, this.#debounceMs);
  }

  async #autoFlush(): Promise<void> {
    this.#clearTimer();
    this.#firstPendingAt = null;
    if (this.#saving) {
      // A save is in flight; re-check afterwards so late changes persist.
      await this.#saving.catch(() => undefined);
    }
    if (!this.isDirty()) return;
    this.#saving = this.save();
    try {
      await this.#saving;
    } catch {
      // Auto-save failures are recoverable (the next change retries; the
      // model stays authoritative). Surface through lastError-style silence:
      // onConflict/onSaved stay for the explicit paths.
    } finally {
      this.#saving = null;
    }
  }

  #clearTimer(): void {
    if (this.#timer !== null) {
      clearTimeout(this.#timer);
      this.#timer = null;
    }
  }
}
