/**
 * Interrupted-run recovery planner (change add-agent-notebook-mvp, task 8.3).
 *
 * specs/agent-notebook "Server restart marks the run interrupted": on
 * document open, the doc's recorded active-run bindings are reconciled
 * against the server's run registry (channel.listRuns):
 *  - binding present + run ALIVE  → attach-recovery (replay the persisted
 *    sidecar into the model, attach at the persisted offset, keep streaming
 *    — the 7.3-proven path via controller.attachExistingRun),
 *  - binding present + run EXITED → same attach path: the server replays
 *    the remaining log and sends the exit frame → the run finalizes (spec
 *    scenario "The run finished while disconnected"),
 *  - binding present + run GONE   → server restarted: the cell is marked
 *    `interrupted`, KEEPING its sessionId so the next runCell resumes the
 *    engine conversation (--session-id),
 *  - binding absent               → nothing to recover.
 *
 * The planner is transport-agnostic: `RunLister` is the minimal structural
 * listing surface (AgentChannel and MockRunChannel both satisfy it), and the
 * sidecar seed comes through the FileStorage port.
 */
import { sidecarPathFor } from "../persist/docCodec";
import type { FileStorage } from "../persist/fileStorage";
import type { NotebookModel } from "../models/NotebookModel";
import type { NotebookController } from "./NotebookController";
import type { ActiveRunBinding } from "./notebookDocMapping";

/** Minimal run-listing surface (structurally satisfied by AgentChannel). */
export interface RunLister {
  listRuns(): Promise<{ id: string; state: string }[]>;
}

export interface RunRecoveryOptions {
  model: NotebookModel;
  controller: NotebookController;
  channel: RunLister;
  storage: FileStorage;
  /** Files-API-relative notebook.md path (anchors runs/<runId>.ndjson). */
  docPath: string;
  bindings: ActiveRunBinding[];
}

export type RecoveryOutcomeKind =
  /** attachExistingRun succeeded; the stream is (re)flowing. */
  | "attaching"
  /** Run gone server-side: cell marked interrupted, sessionId retained. */
  | "interrupted"
  /** Binding names a cell the restored model doesn't have (stale doc). */
  | "cell-missing"
  /** Attach failed (transport/auth); the cell keeps its hydrated status. */
  | "attach-failed"
  /** listRuns itself failed (server unreachable at open). */
  | "list-failed";

export interface RecoveryOutcome {
  binding: ActiveRunBinding;
  result: RecoveryOutcomeKind;
  /** For "attaching": the persisted sidecar byte length used as the resume offset. */
  sinceBytes?: number;
  error?: string;
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export async function recoverRunsOnOpen(options: RunRecoveryOptions): Promise<RecoveryOutcome[]> {
  const { model, controller, channel, storage, docPath, bindings } = options;
  if (bindings.length === 0) return [];

  let reports: { id: string; state: string }[];
  try {
    reports = await channel.listRuns();
  } catch (error) {
    // Server unreachable at open: leave cells as hydrated (idle); the next
    // open retries. Never mark interrupted on a mere transport failure —
    // "gone" must be an authoritative registry answer.
    return bindings.map((binding) => ({ binding, result: "list-failed" as const, error: message(error) }));
  }

  const byId = new Map<string, { id: string; state: string }>();
  for (const report of reports) byId.set(report.id, report);

  const outcomes: RecoveryOutcome[] = [];
  for (const binding of bindings) {
    const cell = model.getSnapshot().cells[binding.cellId];
    if (!cell || cell.kind !== "agent") {
      outcomes.push({ binding, result: "cell-missing" });
      continue;
    }
    if (!byId.has(binding.runId)) {
      // Authoritative "gone": interrupted, sessionId kept for the resuming
      // re-run (the controller's spawnRequest already carries cell.sessionId).
      model.setCellStatus(binding.cellId, "interrupted");
      // Record the stranded run's sidecar in the cell's persisted history
      // (change add-notebook-run-history, task 3.3): the partial file on disk
      // stays reachable from the document — replayable and deletable.
      // Idempotent: an already-recorded run is a no-op.
      model.recordInterruptedRun(binding.cellId, binding.runId);
      outcomes.push({ binding, result: "interrupted" });
      continue;
    }
    // Alive or exited-while-away: replay-from-sidecar + attach at the
    // persisted offset (attachExistingRun handles both terminal races).
    let seedText = "";
    try {
      seedText = (await storage.readText(sidecarPathFor(docPath, binding.runId)))?.content ?? "";
    } catch {
      seedText = ""; // unreadable sidecar: attach from 0 replays the full log
    }
    try {
      await controller.attachExistingRun(binding.cellId, binding.runId, { seedText });
      outcomes.push({ binding, result: "attaching", sinceBytes: new TextEncoder().encode(seedText).length });
    } catch (error) {
      outcomes.push({ binding, result: "attach-failed", error: message(error) });
    }
  }
  return outcomes;
}
