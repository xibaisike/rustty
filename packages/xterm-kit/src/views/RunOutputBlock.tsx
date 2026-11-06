/**
 * RunOutputBlock — the ONE output block of a chat cell (UIUX.md §2.4, §5.7).
 *
 * A cell has exactly one output block however often it has run: runs are
 * TABS inside it, ordered chronologically (oldest → newest), all equal weight
 * (no run is promoted; only state colour and the active accent underline
 * differ). The block header is the complete run history — there is no second
 * history surface to keep in sync.
 *
 * Content resolution per selected tab (UIUX.md §2.4/§5.7):
 *  - the LIVE run streams inside its panel, followed by its pending
 *    permission/question cards (§5.3);
 *  - a terminal run WITH a persisted finalized markdown cell renders that
 *    body instantly (it is already in the document — no fetch, no replay
 *    animation);
 *  - a terminal run WITHOUT such a cell (legacy/imported document)
 *    lazy-loads its sidecar through the RunReplayController on first select,
 *    replays it progressively inside the panel, and offers `Skip to end`;
 *  - an unavailable run renders a dashed explanation and, when it has a saved
 *    body, that saved body underneath.
 *
 * Selection: an explicit user choice always wins; otherwise the newest tab is
 * active (activeTabOf). Pressing Run appends a tab and follows it; streaming
 * never steals an explicitly selected older tab (the live tab shows a pulsing
 * dot in the strip instead). Collapse state and selection are view-local
 * (`useNotebookUI`) and never persisted.
 *
 * The head's MAX action widens the cell group (this block and its prompt
 * card) from the 880 measure to the body width — a wider document column,
 * never a viewport overlay, so the outline rail stays visible (§2.3/§2.4).
 * Max state is view-local and Escape exits it.
 */
import { Icon, Tab, Tabs } from "@ttyx/ui-kit";
import * as React from "react";

import { useNotebook, useNotebookUI } from "../controllers/NotebookProvider";
import { isPendingInteraction } from "../models/outputTree";
import {
  activeTabOf,
  buildRunTabs,
  formatRelativeTime,
  type RunTab,
} from "../models/runTabs";
import { ApprovalCard, QuestionCard } from "./InteractionCards";
import { MarkdownCell } from "./MarkdownCell";

export interface RunOutputBlockProps {
  cellId: string;
}

const CONFIRM_TIMEOUT_MS = 4000;

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Relative time from the tab's meta only — no file fetch (UIUX.md §2.4). */
function tabTime(tab: RunTab): string {
  const relative = formatRelativeTime(tab.endedAt ?? tab.startedAt);
  return relative.length > 0 ? relative : "—";
}

export function RunOutputBlock({ cellId }: RunOutputBlockProps) {
  const api = useNotebook();
  const {
    selectedRunByCell,
    collapsedByCell,
    selectRun,
    forgetRun,
    setCollapsed,
  } = useNotebookUI();
  const {
    cells,
    runs,
    replayAvailable,
    deleteRun,
    openRunReplay,
    skipRunReplay,
    closeRunReplay,
    editMarkdownCell,
  } = api;

  // Snapshot projection: every tab's meta renders from the document index
  // alone (ordinal, outcome, time, engine/model). Zero sidecar fetches.
  const tabs = buildRunTabs(api, cellId);
  const selected = activeTabOf(tabs, selectedRunByCell[cellId]);
  const selectedRunId = selected?.runId;
  const collapsed = collapsedByCell[cellId] === true;
  const panelId = `${cellId}-run-panel`;
  const tabIdFor = (runId: string): string => `${cellId}-run-tab-${runId}`;

  const [confirming, setConfirming] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [overflowing, setOverflowing] = React.useState(false);
  /** Widened to the body width (view-local, never persisted). */
  const [maxed, setMaxed] = React.useState(false);

  // Escape leaves max mode; the toggle itself does too.
  React.useEffect(() => {
    if (!maxed) return;
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === "Escape") setMaxed(false);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [maxed]);

  const runCount = React.useRef(tabs.length);
  /** Replays this block opened; all are released on unmount. */
  const openedReplays = React.useRef<Set<string>>(new Set());
  /** Entry paths whose lazy load was already requested (no duplicate opens). */
  const requestedReplays = React.useRef<Set<string>>(new Set());
  const scrollRef = React.useRef<HTMLDivElement | null>(null);

  // Pressing Run appends a tab and selects it (UIUX.md §2.4): detect history
  // growth against the previous render and restore "follow the newest".
  React.useEffect(() => {
    if (tabs.length > runCount.current) selectRun(cellId, undefined);
    runCount.current = tabs.length;
  }, [tabs.length, cellId, selectRun]);

  // The selected run can disappear (deleted elsewhere): clear the stale
  // selection so activeTabOf falls back to a chronological neighbour.
  const selectedMissing =
    selectedRunId !== undefined &&
    !tabs.some((tab) => tab.runId === selectedRunId);
  React.useEffect(() => {
    if (selectedMissing && selectedRunId !== undefined)
      forgetRun(cellId, selectedRunId);
  }, [selectedMissing, selectedRunId, cellId, forgetRun]);

  // `‹`/`›` appear only while the strip actually overflows (never wraps).
  React.useEffect(() => {
    const strip =
      scrollRef.current?.querySelector<HTMLDivElement>(".xk-run-tabs");
    if (strip == null) return;
    const measure = (): void =>
      setOverflowing(strip.scrollWidth > strip.clientWidth + 1);
    measure();
    const observer =
      typeof ResizeObserver === "function" ? new ResizeObserver(measure) : null;
    observer?.observe(strip);
    window.addEventListener("resize", measure);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [tabs.length, collapsed]);

  // Confirm-armed delete: blur or a short timeout disarms it.
  React.useEffect(() => {
    if (confirming === null) return;
    const timer = window.setTimeout(
      () => setConfirming(null),
      CONFIRM_TIMEOUT_MS,
    );
    return () => window.clearTimeout(timer);
  }, [confirming]);

  // Replay lifecycle: every replay this block opened is closed on unmount.
  React.useEffect(() => {
    const opened = openedReplays.current;
    return () => {
      for (const replayId of opened) closeRunReplay(replayId);
      opened.clear();
    };
  }, [closeRunReplay]);

  // First select of a legacy tab (terminal run, no persisted body) lazy-loads
  // its sidecar and replays it inside the panel.
  const replayTarget =
    selected !== undefined &&
    !selected.streaming &&
    selected.outputCellId === undefined &&
    selected.unavailable === undefined &&
    replayAvailable
      ? selected
      : undefined;
  const replayEntry = replayTarget?.entryPath;
  const replayLoaded =
    replayTarget !== undefined && runs[replayTarget.replayId] !== undefined;
  React.useEffect(() => {
    if (replayEntry === undefined || replayLoaded) return;
    if (requestedReplays.current.has(replayEntry)) return;
    requestedReplays.current.add(replayEntry);
    void openRunReplay(cellId, replayEntry)
      .then((replayId) => {
        if (replayId !== undefined) openedReplays.current.add(replayId);
      })
      .catch((openError: unknown) => setError(errorMessage(openError)));
  }, [replayEntry, replayLoaded, cellId, openRunReplay]);

  if (tabs.length === 0) return null; // a cell without runs has no output block

  const scrollStrip = (direction: -1 | 1): void => {
    const strip =
      scrollRef.current?.querySelector<HTMLDivElement>(".xk-run-tabs");
    if (strip == null) return;
    const step = Math.max(120, Math.round(strip.clientWidth * 0.6));
    if (typeof strip.scrollBy === "function")
      strip.scrollBy({ left: direction * step, behavior: "auto" });
    else strip.scrollLeft += direction * step;
  };

  const onDelete = (tab: RunTab): void => {
    if (confirming !== tab.runId) {
      setConfirming(tab.runId);
      return;
    }
    setConfirming(null);
    setError(null);
    void deleteRun(cellId, tab.runId)
      .then(() => {
        closeRunReplay(tab.replayId);
        openedReplays.current.delete(tab.replayId);
        forgetRun(cellId, tab.runId);
      })
      .catch((deleteError: unknown) => setError(errorMessage(deleteError)));
  };

  const renderTabBody = (tab: RunTab): React.ReactNode => {
    const outputCellId = tab.outputCellId;
    const output = outputCellId !== undefined ? cells[outputCellId] : undefined;
    const savedOutput =
      output !== undefined && output.kind === "markdown" ? (
        <MarkdownCell
          cellId={output.id}
          markdown={output.text}
          mode="finalized"
          runId={tab.runId}
          handEdited={output.handEdited}
          onEdit={(text) => editMarkdownCell(output.id, text)}
        />
      ) : null;

    // A run whose sidecar vanished keeps its meta and explains itself; a saved
    // body is still shown so the record never silently disappears.
    if (tab.unavailable !== undefined) {
      return (
        <>
          <p className="xk-output-note">
            This run's file is missing from disk.
            {outputCellId !== undefined
              ? " Its saved output is shown below."
              : ""}
          </p>
          {savedOutput}
        </>
      );
    }

    // The live run streams inside its own tab, interaction cards included.
    if (tab.streaming) {
      const run = runs[tab.runId];
      if (run === undefined) {
        return (
          <p className="xk-output-note">This run is no longer available.</p>
        );
      }
      const pending = run.blocks.filter(isPendingInteraction);
      return (
        <>
          <MarkdownCell
            cellId={`${cellId}-run-${tab.runId}`}
            markdown={run.markdown}
            mode="streaming"
            runId={tab.runId}
          />
          {pending.map((block) =>
            block.kind === "permission" ? (
              <ApprovalCard
                key={block.requestId}
                cellId={cellId}
                block={block}
              />
            ) : (
              <QuestionCard
                key={block.questionId}
                cellId={cellId}
                block={block}
              />
            ),
          )}
        </>
      );
    }

    // The normal terminal case: the body is already persisted in the document,
    // so the tab is instant (no fetch, no replay animation).
    if (savedOutput !== null) return savedOutput;

    // Legacy/imported document: replay the sidecar inside the block.
    const replay = runs[tab.replayId];
    if (replay === undefined) {
      return (
        <p className="xk-output-note">
          {replayAvailable
            ? "Loading run…"
            : "Run replay is not available in this view."}
        </p>
      );
    }
    return (
      <div className="xk-output-replay" data-replay-id={tab.replayId}>
        <MarkdownCell
          cellId={`${cellId}-replay-${tab.runId}`}
          markdown={replay.markdown}
          mode={replay.phase === "streaming" ? "streaming" : "finalized"}
          runId={tab.runId}
        />
        {replay.phase === "streaming" ? (
          <div className="xk-output-actions">
            <button
              type="button"
              className="xk-output-skip"
              onClick={() => skipRunReplay(tab.replayId)}
            >
              Skip to end
            </button>
          </div>
        ) : null}
      </div>
    );
  };

  const panelUnavailable = selected?.unavailable !== undefined;

  return (
    <section
      className={
        maxed
          ? "xk-cell xk-output-block xk-output-block--max"
          : "xk-cell xk-output-block"
      }
      id={`cell-output-${cellId}`}
      data-cell-id={cellId}
      data-output-block="true"
      data-collapsed={collapsed ? "true" : undefined}
      data-maxed={maxed ? "true" : undefined}
      aria-label="Run output"
    >
      <div className="xk-output-head">
        <div className="xk-run-tabs-shell" ref={scrollRef}>
          <Tabs
            value={selectedRunId}
            onValueChange={(runId) => {
              setError(null);
              selectRun(cellId, runId);
            }}
            aria-label="Run history"
            className="xk-run-tabs-container"
            tabListClassName="xk-run-tabs"
            overflow="hidden"
            variant="ghost"
          >
            {tabs.map((tab) => {
              const active = selectedRunId === tab.runId;
              // Delete is reveal-on-hover on non-active, settled tabs only: the
              // active run is the one being read, the live run cannot be deleted.
              const showDelete = !active && !tab.streaming;
              const timeValue = tab.endedAt ?? tab.startedAt;
              return (
                <div
                  key={tab.runId}
                  role="presentation"
                  className="xk-run-tab"
                  data-run-id={tab.runId}
                  data-active={active ? "true" : undefined}
                  data-live={tab.streaming ? "true" : undefined}
                  data-unavailable={
                    tab.unavailable !== undefined ? "true" : undefined
                  }
                  data-has-delete={showDelete ? "true" : undefined}
                >
                  <Tab
                    value={tab.runId}
                    id={tabIdFor(tab.runId)}
                    aria-controls={panelId}
                    className="xk-run-tab-trigger"
                    data-run-id={tab.runId}
                  >
                    <span
                      className="xk-status-badge xk-run-tab-pill"
                      data-status={tab.outcome}
                    >
                      {tab.outcome === "running" ||
                      tab.outcome === "reconnecting" ? (
                        <span className="xk-live-dot" aria-hidden="true" />
                      ) : null}
                    </span>
                    <span className="xk-run-tab-ordinal">
                      run {tab.ordinal}
                    </span>

                    {timeValue !== undefined ? (
                      <time className="xk-run-tab-time" dateTime={timeValue}>
                        {tabTime(tab)}
                      </time>
                    ) : (
                      <span className="xk-run-tab-time">—</span>
                    )}
                    <span
                      className="xk-run-tab-meta"
                      title={[tab.engine, tab.model]
                        .filter((value) => value !== undefined)
                        .join(" · ")}
                    >
                      {tab.model ?? tab.engine ?? "—"}
                    </span>
                  </Tab>

                  {showDelete ? (
                    <button
                      type="button"
                      className="xk-run-tab-delete"
                      data-confirming={
                        confirming === tab.runId ? "true" : undefined
                      }
                      aria-label={`Delete run ${tab.ordinal}`}
                      title={
                        confirming === tab.runId
                          ? "Confirm deletion"
                          : "Delete this run"
                      }
                      onClick={() => onDelete(tab)}
                      onBlur={() =>
                        setConfirming((current) =>
                          current === tab.runId ? null : current,
                        )
                      }
                      onKeyDown={(event) => {
                        if (
                          ["ArrowLeft", "ArrowRight", "Home", "End"].includes(
                            event.key,
                          )
                        ) {
                          event.stopPropagation();
                        }
                      }}
                    >
                      {confirming === tab.runId ? (
                        "Delete"
                      ) : (
                        <Icon name="close" aria-hidden />
                      )}
                    </button>
                  ) : null}
                </div>
              );
            })}
          </Tabs>
        </div>

        {overflowing ? (
          <>
            <button
              type="button"
              className="xk-run-scroll"
              aria-label="Scroll run tabs left"
              onClick={() => scrollStrip(-1)}
            >
              <Icon name="arrow-left-s" aria-hidden />
            </button>
            <button
              type="button"
              className="xk-run-scroll"
              aria-label="Scroll run tabs right"
              onClick={() => scrollStrip(1)}
            >
              <Icon name="arrow-right-s" aria-hidden />
            </button>
          </>
        ) : null}

        <button
          type="button"
          className="xk-output-max"
          aria-label={
            maxed ? "Restore run output width" : "Maximize run output"
          }
          aria-pressed={maxed}
          title={maxed ? "Restore width" : "Maximize"}
          onClick={() => setMaxed((value) => !value)}
        >
          <Icon name={maxed ? "fullscreen-exit" : "fullscreen"} aria-hidden />
        </button>
      </div>

      {collapsed ? (
        error !== null ? (
          <p className="xk-output-error" role="alert">
            {error}
          </p>
        ) : null
      ) : (
        <div
          className={
            panelUnavailable
              ? "xk-output-panel xk-output-panel--unavailable"
              : "xk-output-panel"
          }
          id={panelId}
          role="tabpanel"
          aria-labelledby={
            selected !== undefined ? tabIdFor(selected.runId) : undefined
          }
          data-unavailable={panelUnavailable ? "true" : undefined}
          data-streaming={selected?.streaming ? "true" : undefined}
        >
          {selected !== undefined ? renderTabBody(selected) : null}
          {error !== null ? (
            <p className="xk-output-error" role="alert">
              {error}
            </p>
          ) : null}
        </div>
      )}
    </section>
  );
}
