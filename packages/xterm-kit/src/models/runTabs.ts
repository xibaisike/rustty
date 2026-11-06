/**
 * runTabs — the run-tab projection (UIUX.md §2.4 multi-run output block,
 * §5.6 outline run entries, §5.7 open/replay/delete).
 *
 * PURE snapshot → `RunTab[]`. The tab strip, the outline rail and the tab
 * panel all read this one projection, so every piece of tab meta (ordinal,
 * outcome, time, engine/model, availability) renders from the document index
 * alone — zero sidecar fetches. The projection deliberately lives in
 * models/ (not views/): it is derived state, testable without a DOM, and the
 * outline model needs the same truth.
 */
import { runEntryPath } from "../persist/docCodec";
import {
  isRunOutputCell,
  type NotebookSnapshot,
  type RunState,
} from "./NotebookModel";
import type { RunPhase } from "./outputTree";

/** Outcome vocabulary the tab strip and the outline share (UIUX.md §5.1). */
export type RunOutcome =
  | "running"
  | "reconnecting"
  | "done"
  | "failed"
  | "cancelled"
  | "interrupted";

export interface RunTab {
  cellId: string;
  runId: string;
  /** `run <n>` — stable per-cell ordinal, oldest = 1. */
  ordinal: number;
  phase: RunPhase;
  /** Display outcome (the same word the status pill shows). */
  outcome: RunOutcome;
  /** True while the run's own bytes are still arriving (not a replay). */
  streaming: boolean;
  startedAt?: string;
  endedAt?: string;
  engine?: string;
  model?: string;
  /** Document-relative sidecar path; also the display key for unavailable. */
  entryPath: string;
  /** The persisted finalized markdown cell that IS this tab's body, if any. */
  outputCellId?: string;
  handEdited: boolean;
  /** View-only replay run id namespace (`replay:<entryPath>`). */
  replayId: string;
  /** Lazy-load failure reason when the sidecar is missing from disk. */
  unavailable?: string;
}

/** Replay id for an entry path — matches controllers/runReplay.replayIdFor. */
export function replayIdForEntry(entryPath: string): string {
  return `replay:${entryPath}`;
}

function outcomeOf(phase: RunPhase, reconnecting: boolean): RunOutcome {
  if (phase === "streaming") return reconnecting ? "reconnecting" : "running";
  if (phase === "completed") return "done";
  return phase;
}

function engineOf(run: RunState): string | undefined {
  return run.metadata?.engine ?? run.engine;
}

/**
 * Every tab of one chat cell, CHRONOLOGICAL (oldest → newest) — the order the
 * strip renders and the plan the selection rules follow (UIUX.md §2.4).
 * Replay runs are view-only artifacts and never become tabs.
 */
export function buildRunTabs(
  snapshot: NotebookSnapshot,
  cellId: string,
): RunTab[] {
  const cell = snapshot.cells[cellId];
  if (!cell || cell.kind !== "agent") return [];
  const reconnecting = cell.status === "reconnecting";
  const tabs: RunTab[] = [];
  for (let index = 0; index < cell.runIds.length; index += 1) {
    const runId = cell.runIds[index]!;
    const run = snapshot.runs[runId];
    if (!run || run.replay === true) continue;
    const entryPath = runEntryPath(runId);
    const output =
      run.finalizedCellId !== undefined
        ? snapshot.cells[run.finalizedCellId]
        : undefined;
    const tab: RunTab = {
      cellId,
      runId,
      ordinal: run.seq >= 1 ? run.seq : index + 1,
      phase: run.phase,
      outcome: outcomeOf(run.phase, reconnecting),
      streaming: run.phase === "streaming",
      entryPath,
      handEdited:
        output !== undefined && output.kind === "markdown"
          ? output.handEdited
          : false,
      replayId: replayIdForEntry(entryPath),
    };
    if (run.startedAt !== undefined) tab.startedAt = run.startedAt;
    if (run.endedAt !== undefined) tab.endedAt = run.endedAt;
    const engine = engineOf(run);
    if (engine !== undefined) tab.engine = engine;
    if (run.model !== undefined) tab.model = run.model;
    if (isRunOutputCell(output)) tab.outputCellId = output.id;
    const unavailable = snapshot.unavailableRuns[entryPath];
    if (unavailable !== undefined) tab.unavailable = unavailable;
    tabs.push(tab);
  }
  return tabs;
}

/** The tab the selection rules fall back to: the newest run. */
export function newestTab(tabs: RunTab[]): RunTab | undefined {
  return tabs.length > 0 ? tabs[tabs.length - 1] : undefined;
}

/**
 * Resolve the tab that should be active: an explicit user selection wins
 * (streaming must never steal it), otherwise the live/newest run.
 */
export function activeTabOf(
  tabs: RunTab[],
  selectedRunId: string | undefined,
): RunTab | undefined {
  if (tabs.length === 0) return undefined;
  if (selectedRunId !== undefined) {
    const selected = tabs.find((tab) => tab.runId === selectedRunId);
    if (selected !== undefined) return selected;
  }
  return newestTab(tabs);
}

/** A tab that has been selected before but whose sidecar is gone (UIUX.md §5.7). */
export function isTabUnavailable(tab: RunTab): boolean {
  return tab.unavailable !== undefined;
}

/**
 * Relative time for the tab strip ("2h ago", "just now"). Deterministic
 * against a supplied clock so tests need no fake timers.
 */
export function formatRelativeTime(
  iso: string | undefined,
  nowMs: number = Date.now(),
): string {
  if (iso === undefined) return "";
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return "";
  const seconds = Math.max(0, Math.round((nowMs - then) / 1000));
  if (seconds < 45) return "just now";
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.round(hours / 24);
  if (days < 30) return `${days}d ago`;
  const months = Math.round(days / 30);
  return `${months}mo ago`;
}

/** "12.4k"-style compact count for data readouts (UIUX.md §8 copy). */
export function formatCompactCount(value: number): string {
  if (!Number.isFinite(value)) return "0";
  if (Math.abs(value) < 1000) return `${Math.round(value)}`;
  if (Math.abs(value) < 1_000_000) {
    const thousands = value / 1000;
    return `${thousands >= 100 ? Math.round(thousands) : Math.round(thousands * 10) / 10}k`;
  }
  const millions = value / 1_000_000;
  return `${millions >= 100 ? Math.round(millions) : Math.round(millions * 10) / 10}M`;
}

/** Context-window usage as a whole percent, for the prompt stats line. */
export function formatContextPercent(
  usedTokens: number,
  windowTokens: number,
): string {
  if (!Number.isFinite(windowTokens) || windowTokens <= 0) return "";
  const percent = Math.min(
    100,
    Math.max(0, Math.round((usedTokens / windowTokens) * 100)),
  );
  return `${percent}%`;
}
