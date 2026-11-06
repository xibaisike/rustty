/**
 * Dev harness entry (change add-agent-notebook-mvp, tasks 7.2/7.3 + 8.1–8.3).
 *
 * Binds the real stack end to end: NotebookView → NotebookController →
 * AgentChannel (runtime, via createBrowserTransport + the /token auth flow)
 * → the REAL ttyd server (same origin: page, REST, WS, files API) → the
 * dsh-headless engine.
 *
 * Persistence (task 8.1, the same API packages/app's NotebookSurface will
 * consume): NotebookPersistence over createHttpFileStorage — open() on load
 * (decode → model.hydrate; typed invalid-document surfacing), bounded-
 * debounce AUTO-SAVE on doc-relevant changes (run-start binding, run-end
 * finalization, edits), explicit Save button, last-writer-wins conflict
 * counting, pagehide flush (task 8.2 live wiring alongside the
 * PagehideFlushPolicy sidecar flushes). Sidecars persist to
 * `nb-harness-ws/runs/<runId>.ndjson` (sidecarPathFor); first writes ride
 * the server's upload?mkdir=1 (no manual mkdir workaround anymore).
 *
 * Reload/reopen recovery (tasks 7.3 + 8.3): active-run bindings come from
 * the DOCUMENT (docCodec `activeRunId`); recoverRunsOnOpen reconciles them
 * with channel.listRuns(): alive/exited → controller.attachExistingRun
 * (sidecar replay + attach at the persisted offset, reconnecting badge);
 * gone (server restart) → cell `interrupted` keeping its sessionId.
 *
 * Automation hooks: window.__xkHarness / window.__xkHarnessReady.
 */
import * as React from "react";
import { createRoot } from "react-dom/client";
import { useSyncExternalStore } from "react";

import { NotebookController, type SidecarSeed } from "../src/controllers/NotebookController";
import { NotebookContextProvider } from "../src/controllers/NotebookProvider";
import { NotebookPersistence, type SaveResult } from "../src/controllers/NotebookPersistence";
import type { ActiveRunBinding } from "../src/controllers/notebookDocMapping";
import { recoverRunsOnOpen, type RecoveryOutcome } from "../src/controllers/runRecovery";
import { RunReplayController } from "../src/controllers/runReplay";
import { NotebookModel } from "../src/models/NotebookModel";
import { sidecarPathFor } from "../src/persist/docCodec";
import { createHttpFileStorage, type FileStorage } from "../src/persist/fileStorage";
import { PagehideFlushPolicy } from "../src/persist/flushPolicy";
import { RawByteSidecar, type SidecarSink } from "../src/persist/sidecar";
import { AgentChannel } from "../src/runtime/AgentChannel";
import { createBrowserTransport, fetchAuthToken } from "../src/runtime/transport";
import { NotebookDocument } from "../src/views/NotebookView";

import "../src/style/kit.css";
import "./harness.css";

// ---------- harness configuration (URL params with acceptance defaults) ----------

const params = new URLSearchParams(window.location.search);
const FILE_ROOT = (params.get("root") ?? "/home/xibai").replace(/\/+$/, "");
const WS_ABS = (params.get("ws") ?? "/home/xibai/nb-harness-ws").replace(/\/+$/, "");
const WS_REL = WS_ABS.startsWith(`${FILE_ROOT}/`) ? WS_ABS.slice(FILE_ROOT.length + 1) : WS_ABS.replace(/^\/+/, "");
/** Files-API-relative notebook document path (doc + sidecar placement anchor). */
const NB_REL = `${WS_REL}/notebook.md`;
const DEFAULT_PROMPT = "list files, then reply ok";

// ---------- automation hooks ----------

interface HarnessRecovery {
  bindings: ActiveRunBinding[];
  outcomes: RecoveryOutcome[] | null;
  reconnectingObserved: boolean;
}

interface HarnessHooks {
  wsAbs: string;
  nbRel: string;
  docPath: string;
  recovery: HarnessRecovery | null;
  invalidDocument: { code: string; message: string } | null;
  ready: boolean;
  activeRun(): { runId: string; cellId: string; phase: string } | null;
  runs(): Record<
    string,
    { phase: string; eventCount: number; blocks: number; toolBlocks: number; finalizedCellId: string | null }
  >;
  sidecar(runId: string): { persistedLength: number; receivedLength: number; pendingLength: number } | null;
  cellStatuses(): Record<string, string>;
  sessionIds(): Record<string, string | undefined>;
  /** Run history (add-notebook-run-history): doc-index entries per cell. */
  history(cellId: string): { runId: string; phase: string; endedAt?: string }[];
  unavailableRuns(): Record<string, string>;
  openReplay(cellId: string, entryPath: string): Promise<string | undefined>;
  skipReplay(replayId: string): void;
  closeReplay(replayId: string): void;
  deleteRun(cellId: string, runId: string): Promise<void>;
  persistence: {
    version(): string | undefined;
    conflicts(): number;
    dirty(): boolean;
    save(): Promise<SaveResult>;
  };
}

declare global {
  interface Window {
    __xkHarness?: HarnessHooks;
    __xkHarnessReady?: boolean;
  }
}

// ---------- HTTP-backed sidecar sink (byte-faithful text accumulation) ----------

/**
 * FileStorage is a TEXT port; the sidecar is bytes. The sink decodes with a
 * streaming TextDecoder (a partial multi-byte tail is held until its
 * continuation arrives — never written, never replaced) and writes the full
 * accumulated text per flush (upload = atomic overwrite). For valid UTF-8
 * streams encode(decode(bytes)) === bytes, so the file stays byte-identical
 * to the received stream; recovery derives its attach offset from the FILE's
 * bytes (encode(content).length), never from ack counters, so a held
 * partial-character tail can never create a gap. A failed write is retried
 * by the sidecar with the SAME merged chunk object (re-queue-at-front), so
 * chunk identity dedupes the retry. Seeded instances (recovery) continue the
 * existing file content instead of recreating it.
 */
class HttpSidecarSink implements SidecarSink {
  readonly #storage: FileStorage;
  readonly #path: string;
  readonly #decoder = new TextDecoder("utf-8");
  #text: string;
  #failedChunk: Uint8Array | null = null;

  constructor(storage: FileStorage, path: string, seedText = "") {
    this.#storage = storage;
    this.#path = path;
    this.#text = seedText;
  }

  get text(): string {
    return this.#text;
  }

  async write(chunk: Uint8Array): Promise<void> {
    if (chunk !== this.#failedChunk) {
      this.#text += this.#decoder.decode(chunk, { stream: true });
    }
    this.#failedChunk = null;
    try {
      await this.#storage.writeText(this.#path, this.#text);
    } catch (error) {
      this.#failedChunk = chunk; // retry must not re-decode the same bytes
      throw error;
    }
  }

  /** Flush the decoder tail + final write (call after the last sidecar flush). */
  async finish(): Promise<void> {
    const tail = this.#decoder.decode(new Uint8Array(0));
    if (tail.length > 0) {
      this.#text += tail;
      await this.#storage.writeText(this.#path, this.#text);
    }
  }
}

// ---------- harness chrome (save affordance + status) ----------

function HarnessChrome(props: {
  model: NotebookModel;
  persistence: NotebookPersistence;
  recovery: HarnessRecovery | null;
  invalidDocument: { code: string; message: string } | null;
}) {
  const { model, persistence, recovery, invalidDocument } = props;
  // Re-render on every model change so the dirty indicator tracks reality.
  useSyncExternalStore(model.subscribe, model.getSnapshot, model.getSnapshot);
  const [saveLabel, setSaveLabel] = React.useState(() =>
    persistence.version ? `saved (${persistence.version})` : "not saved yet",
  );

  const onSave = (): void => {
    void persistence
      .save()
      .then((result) => {
        setSaveLabel(
          result.written
            ? result.conflict
              ? `saved (LWW over conflict #${persistence.conflicts})`
              : `saved (${result.version ?? "?"})`
            : "unchanged (already saved)",
        );
      })
      .catch((error: unknown) =>
        setSaveLabel(`save failed: ${error instanceof Error ? error.message : String(error)}`),
      );
  };

  return (
    <div className="xk-harness-bar">
      <span data-testid="harness-status">
        ws <code>{WS_ABS}</code> · doc <code>{NB_REL}</code>
        {persistence.conflicts > 0 ? ` · conflicts: ${persistence.conflicts}` : ""}
        {recovery ? ` · recovery: ${recovery.bindings.map((binding) => binding.runId).join(",")}` : ""}
        {invalidDocument ? ` · INVALID DOC (${invalidDocument.code})` : ""}
      </span>
      <button type="button" data-testid="save-notebook" onClick={onSave}>
        Save notebook
      </button>
      <span data-testid="save-state">{saveLabel}</span>
      <span data-testid="dirty-state">{persistence.isDirty() ? "dirty" : "clean"}</span>
    </div>
  );
}

// ---------- bootstrap ----------

async function main(): Promise<void> {
  // Auth: same token flow as the app; credential-less servers answer with an
  // EMPTY token (or fail) — both mean "no auth" here.
  let token: string | undefined;
  try {
    const fetched = await fetchAuthToken();
    token = fetched.length > 0 ? fetched : undefined;
  } catch {
    token = undefined;
  }
  const getToken = (): string | undefined => token;

  const transport = createBrowserTransport({ getToken });
  const channel = new AgentChannel({ transport, getToken });
  const storage = createHttpFileStorage({ getToken });
  const policy = new PagehideFlushPolicy();

  const model = new NotebookModel({
    initialConfig: {
      engine: "dsh-headless",
      model: "qwen3.8-max",
      keyRef: "DEEPSEEK_API_KEY", // REFERENCE name only — the server resolves the value
      cwd: WS_ABS,
      contextBlock: "",
    },
  });

  // Sidecar registry: runId → {sidecar, sink}; recovery seeds continue files.
  const sidecars = new Map<string, { sidecar: RawByteSidecar; sink: HttpSidecarSink }>();
  const makeSidecar = (runId: string, seed?: SidecarSeed): RawByteSidecar => {
    const existing = sidecars.get(runId);
    if (existing) return existing.sidecar;
    const sink = new HttpSidecarSink(storage, sidecarPathFor(NB_REL, runId), seed?.text ?? "");
    const sidecar = new RawByteSidecar({ sink, debounceMs: 250, maxWaitMs: 1000 });
    policy.track(sidecar);
    sidecars.set(runId, { sidecar, sink });
    return sidecar;
  };

  // Run history (change add-notebook-run-history): replay lazily loads
  // recorded run files through the file API; deletion is file-first with the
  // replay cache evicted via onRunDeleted (design D4 ordering).
  const replay = new RunReplayController({ model, storage, docPath: NB_REL });
  const controller = new NotebookController({
    model,
    channel,
    createSidecar: makeSidecar,
    deleteRunFile: (runId) => storage.deleteFile(sidecarPathFor(NB_REL, runId)),
    onRunDeleted: (runId) => replay.evictRun(runId),
  });
  const persistence = new NotebookPersistence({ model, storage, docPath: NB_REL });

  const hooks: HarnessHooks = {
    wsAbs: WS_ABS,
    nbRel: NB_REL,
    docPath: NB_REL,
    recovery: null,
    invalidDocument: null,
    ready: false,
    activeRun: () => {
      const snapshot = model.getSnapshot();
      const streaming = Object.values(snapshot.runs).find((run) => run.phase === "streaming");
      return streaming ? { runId: streaming.runId, cellId: streaming.cellId, phase: streaming.phase } : null;
    },
    runs: () => {
      const snapshot = model.getSnapshot();
      const out: ReturnType<HarnessHooks["runs"]> = {};
      for (const run of Object.values(snapshot.runs)) {
        out[run.runId] = {
          phase: run.phase,
          eventCount: run.eventCount,
          blocks: run.blocks.length,
          toolBlocks: run.blocks.filter((block) => block.kind === "tool").length,
          finalizedCellId: run.finalizedCellId ?? null,
        };
      }
      return out;
    },
    sidecar: (runId) => {
      const entry = sidecars.get(runId);
      if (!entry) return null;
      return {
        persistedLength: entry.sidecar.persistedLength,
        receivedLength: entry.sidecar.receivedLength,
        pendingLength: entry.sidecar.pendingLength,
      };
    },
    cellStatuses: () => {
      const snapshot = model.getSnapshot();
      const out: Record<string, string> = {};
      for (const cell of Object.values(snapshot.cells)) {
        if (cell.kind === "agent") out[cell.id] = cell.status;
      }
      return out;
    },
    sessionIds: () => {
      const snapshot = model.getSnapshot();
      const out: Record<string, string | undefined> = {};
      for (const cell of Object.values(snapshot.cells)) {
        if (cell.kind === "agent") out[cell.id] = cell.sessionId;
      }
      return out;
    },
    history: (cellId) => {
      const snapshot = model.getSnapshot();
      const cell = snapshot.cells[cellId];
      if (!cell || cell.kind !== "agent") return [];
      const out: { runId: string; phase: string; endedAt?: string }[] = [];
      for (const runId of cell.runIds) {
        const run = snapshot.runs[runId];
        if (!run || run.replay === true || run.phase === "streaming") continue;
        const entry: { runId: string; phase: string; endedAt?: string } = { runId, phase: run.phase };
        if (run.endedAt !== undefined) entry.endedAt = run.endedAt;
        out.push(entry);
      }
      return out;
    },
    unavailableRuns: () => ({ ...model.getSnapshot().unavailableRuns }),
    openReplay: (cellId, entryPath) => replay.openReplay(cellId, entryPath),
    skipReplay: (replayId) => replay.skipReplay(replayId),
    closeReplay: (replayId) => replay.closeReplay(replayId),
    deleteRun: (cellId, runId) => controller.deleteRun(cellId, runId),
    persistence: {
      version: () => persistence.version,
      conflicts: () => persistence.conflicts,
      dirty: () => persistence.isDirty(),
      save: () => persistence.save(),
    },
  };
  window.__xkHarness = hooks;

  // ---------- open the document (task 8.1) ----------
  const opened = await persistence.open();
  if (opened.existed && "invalidDocument" in opened) {
    hooks.invalidDocument = opened.invalidDocument;
    // Usable fresh state; the next save republishes over the corrupt doc.
    model.insertAgentCell({ prompt: DEFAULT_PROMPT });
  } else if (!opened.existed) {
    model.insertAgentCell({ prompt: DEFAULT_PROMPT }); // fresh-workspace convenience
  }

  // ---------- recovery from DOC-recorded bindings (tasks 7.3 + 8.3) ----------
  if (opened.bindings.length > 0) {
    const recovery: HarnessRecovery = { bindings: opened.bindings, outcomes: null, reconnectingObserved: false };
    hooks.recovery = recovery;
    // Observe the reconnecting badge (it can be a sub-frame flash on localhost).
    model.subscribe(() => {
      if (recovery.reconnectingObserved) return;
      const statuses = Object.values(model.getSnapshot().cells);
      if (statuses.some((cell) => cell.kind === "agent" && cell.status === "reconnecting")) {
        recovery.reconnectingObserved = true;
      }
    });
    recovery.outcomes = await recoverRunsOnOpen({
      model,
      controller,
      channel,
      storage,
      docPath: NB_REL,
      bindings: opened.bindings,
    });
  }

  // ---------- auto-save (task 8.1) ----------
  // startAutoSave force-saves immediately when a NEW run appears (built into
  // NotebookPersistence) so the doc's activeRunId binding is on disk before
  // any mid-run reload; other doc-relevant changes ride the bounded debounce.
  persistence.startAutoSave();
  window.addEventListener("pagehide", () => {
    // Task 8.2 live wiring: forced doc flush + sidecar flushes (the policy).
    void persistence.flushAutoSave().catch(() => undefined);
  });

  // ---------- render ----------
  const root = createRoot(document.getElementById("root")!);
  root.render(
    <>
      <HarnessChrome
        model={model}
        persistence={persistence}
        recovery={hooks.recovery}
        invalidDocument={hooks.invalidDocument}
      />
      <NotebookContextProvider controller={controller} replay={replay}>
        <NotebookDocument />
      </NotebookContextProvider>
    </>,
  );
  hooks.ready = true;
  window.__xkHarnessReady = true;
}

void main().catch((error) => {
  const root = document.getElementById("root");
  if (root) {
    root.textContent = `harness bootstrap failed: ${error instanceof Error ? error.stack : String(error)}`;
  }
  window.__xkHarnessReady = true; // unblock automation so it can report the failure
});
