/**
 * OutlinePanel (UIUX.md §5.6 outline rail, §5.1 status pills in the rail).
 *
 * The sticky 232px rail is the document's map: each chat cell is one entry,
 * its runs nest under it exactly like the output block's tab strip (oldest →
 * newest), and each run's header tree (agent / subagent / tool) nests under
 * its run. Clicking a cell scrolls to the prompt card; clicking a run selects
 * that tab, expands the block, and scrolls to the block after the next paint;
 * clicking a header-tree entry selects its run tab first, then scrolls to the
 * heading/tool section.
 *
 * A run blocked on the user (pending permission/question, §5.3) carries a
 * pulsing amber dot on its run entry and on its cell entry — the rail-side
 * half of "attention is never red, and never only the floating badge".
 *
 * View-local state (selected tab, collapsed block) comes from
 * useNotebookUI, the same store the tab strip writes: the rail and the strip
 * agree on "which run is open" without either owning it.
 */
import * as React from "react";

import { useNotebook, useNotebookUI } from "../controllers/NotebookProvider";
import { deriveOutline, type OutlineEntry } from "../models/outline";
import { hasPendingInteraction } from "../models/outputTree";
import {
  activeTabOf,
  buildRunTabs,
  formatRelativeTime,
} from "../models/runTabs";

/** Relative tab time for the run entry's hover title ("2h ago"). */
function relativeTimeOf(entry: OutlineEntry): string {
  if (entry.kind !== "run") return "";
  return formatRelativeTime(entry.endedAt ?? entry.startedAt);
}

/** Accessible name: factual, and it names waiting because color alone is not enough. */
function ariaLabelOf(entry: OutlineEntry, waiting: boolean): string {
  const base =
    entry.kind === "run"
      ? `Go to run ${entry.ordinal}, ${entry.outcome}`
      : `Go to ${entry.label}`;
  return waiting ? `${base}, waiting for you` : base;
}

/** Native tooltip: the full label plus the meta that does not fit the rail. */
function titleOf(entry: OutlineEntry, waiting: boolean): string {
  const parts = [entry.label];
  const time = relativeTimeOf(entry);
  if (time !== "") parts.push(time);
  if (entry.unavailable) parts.push("unavailable");
  if (waiting) parts.push("waiting for you");
  return parts.join(" · ");
}

const RUN_BLOCK_PREFIX = "cell-output-";
const CELL_PREFIX = "cell-";

/**
 * Anchor resolution without depending on every host stamping ids:
 * `cell-output-<cellId>` targets the chat cell's one output block, and
 * `cell-<cellId>` targets its prompt card. The ids stay the contract; the
 * data-attribute fallback keeps navigation working in hosts that carry the
 * cell/output-block markers but have not derived the ids yet.
 */
function resolveAnchorFallback(anchorId: string): HTMLElement | null {
  if (anchorId.startsWith(RUN_BLOCK_PREFIX)) {
    const cellId = anchorId.slice(RUN_BLOCK_PREFIX.length);
    return document.querySelector<HTMLElement>(
      `[data-output-block][data-cell-id="${CSS.escape(cellId)}"]`,
    );
  }
  if (anchorId.startsWith(CELL_PREFIX)) {
    const cellId = anchorId.slice(CELL_PREFIX.length);
    return document.querySelector<HTMLElement>(
      `[data-cell-id="${CSS.escape(cellId)}"][data-cell-kind="agent"]`,
    );
  }
  return null;
}

export function OutlinePanel() {
  const notebook = useNotebook();
  const { selectedRunByCell, selectRun, setCollapsed } = useNotebookUI();

  const entries = React.useMemo(() => deriveOutline(notebook), [notebook]);

  // Runs blocked on the user: pulsing amber dot on the run + its cell (§5.3).
  const waiting = React.useMemo(() => {
    const runIds = new Set<string>();
    const cellIds = new Set<string>();
    for (const run of Object.values(notebook.runs)) {
      if (run.replay === true) continue;
      if (run.phase === "streaming" && hasPendingInteraction(run.blocks)) {
        runIds.add(run.runId);
        cellIds.add(run.cellId);
      }
    }
    return { runIds, cellIds };
  }, [notebook.runs]);

  // Active run per cell: explicit selection first, newest run as fallback
  // (the same resolve rule the tab strip uses).
  const activeRunByCell = React.useMemo(() => {
    const active = new Map<string, string>();
    for (const cellId of notebook.cellIds) {
      const cell = notebook.cells[cellId];
      if (cell?.kind !== "agent") continue;
      const tab = activeTabOf(
        buildRunTabs(notebook, cellId),
        selectedRunByCell[cellId],
      );
      if (tab !== undefined) active.set(cellId, tab.runId);
    }
    return active;
  }, [notebook, selectedRunByCell]);

  const scrollToAnchor = (anchorId: string): void => {
    const target =
      document.getElementById(anchorId) ?? resolveAnchorFallback(anchorId);
    target?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  const activate = (entry: OutlineEntry): void => {
    // Cell entries only navigate; a run/header entry also makes that run the
    // tab strip's active tab and expands the block so its anchor can mount.
    if (entry.kind === "cell" || entry.runId === undefined) {
      scrollToAnchor(entry.id);
      return;
    }
    selectRun(entry.cellId, entry.runId);
    setCollapsed(entry.cellId, false);
    const anchorId = entry.id;
    const frame = globalThis.requestAnimationFrame;
    if (typeof frame === "function") frame(() => scrollToAnchor(anchorId));
    else globalThis.setTimeout(() => scrollToAnchor(anchorId), 0);
  };

  return (
    <nav
      className="xk-outline flex-[0_0_232px] sticky top-3 max-h-[calc(100vh-24px)] overflow-y-auto px-1.5 py-2 pb-2.5 bg-[var(--xk-card)] border border-[var(--xk-border)] rounded-[var(--xk-radius)] shadow-[var(--xk-shadow-cell)] text-(length:--xk-text-meta)"
      aria-label="Output outline"
    >
      <h2 className="mx-2 my-0.5 mb-2 text-(length:--xk-text-micro) font-semibold tracking-[0.08em] uppercase text-[var(--xk-text-muted)]">
        Outline
      </h2>
      {entries.length === 0 ? (
        <p className="xk-outline-empty m-0 px-2 py-1.5 text-[var(--xk-text-muted)]">
          No output yet
        </p>
      ) : (
        <ul className="xk-outline-list m-0 p-0 list-none">
          {entries.map((entry) => {
            const isWaiting =
              entry.runId !== undefined
                ? waiting.runIds.has(entry.runId)
                : waiting.cellIds.has(entry.cellId);
            const showsDot =
              isWaiting && (entry.kind === "cell" || entry.kind === "run");
            const isActive =
              entry.runId !== undefined &&
              activeRunByCell.get(entry.cellId) === entry.runId;
            const time = relativeTimeOf(entry);
            const title = titleOf(entry, isWaiting);
            return (
              <li
                key={`${entry.kind}:${entry.cellId}:${entry.runId ?? ""}:${entry.id}`}
                className="xk-outline-entry"
                data-outline-level={entry.level}
                data-outline-kind={entry.kind}
                data-outline-cell={entry.cellId}
                data-outline-run={entry.runId}
                data-outline-waiting={showsDot ? "true" : undefined}
                data-outline-unavailable={
                  entry.unavailable ? "true" : undefined
                }
                data-active={isActive ? "true" : undefined}
                style={
                  {
                    "--xk-outline-depth": Math.max(0, entry.level - 1),
                  } as React.CSSProperties
                }
              >
                <button
                  type="button"
                  onClick={() => activate(entry)}
                  aria-label={ariaLabelOf(entry, isWaiting)}
                  aria-current={isActive ? "true" : undefined}
                  title={title}
                >
                  {entry.kind === "run" ? (
                    <span className="xk-outline-label" data-outline-label>
                      <span className="xk-outline-ordinal">
                        run {entry.ordinal}
                      </span>
                    </span>
                  ) : (
                    <span className="xk-outline-label" data-outline-label>
                      {entry.label}
                    </span>
                  )}
                  {entry.kind === "run" && entry.outcome !== undefined ? (
                    <span
                      className="xk-outline-outcome"
                      data-outcome={entry.outcome}
                    >
                      {entry.outcome}
                    </span>
                  ) : null}
                  {entry.kind === "tool" && entry.status !== undefined ? (
                    <span data-tool-status={entry.status}>{entry.status}</span>
                  ) : null}
                  {entry.kind === "run" && time !== "" ? (
                    <span className="xk-outline-time">{time}</span>
                  ) : null}
                  {showsDot ? (
                    <span
                      className="xk-outline-waiting-dot"
                      aria-hidden="true"
                    />
                  ) : null}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </nav>
  );
}
