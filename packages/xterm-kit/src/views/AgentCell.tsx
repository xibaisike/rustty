/**
 * AgentCell — the chat cell's PROMPT CARD (UIUX.md §2.3; the multi-run output
 * lives in RunOutputBlock, §2.4).
 *
 * Anatomy:
 *  - header: status pill + engine session mono id on the left; the right side
 *    carries the effective model id and the per-cell engine selector. The
 *    header wraps by priority on narrow widths (flex-wrap); the engine
 *    selector is the control that wraps first;
 *  - body: the prompt, focus-toggled between two modes (§2.3): at rest the
 *    prompt renders as a READ-ONLY markdown block; focusing the cell (click /
 *    Enter on the preview) swaps in the input box (PromptEditor owns the
 *    @-mention menu, §5.10); blur swaps back. An EMPTY prompt always shows
 *    the input box — there is nothing to render and the field is the
 *    invitation;
 *  - stats: ONE compact line from the latest run — `tok · cache · ctx` in
 *    compact counts (no invented context percentage: no window size exists in
 *    the data);
 *  - footer: the reference chips left, Run/Cancel right.
 *
 * This card never grows with run count: streaming output and finished runs
 * live inside RunOutputBlock, which is rendered as the sibling card directly
 * below (it owns the widen/max action). Pressing Run never moves focus into
 * that block.
 */
import { Button, Icon } from "@ttyx/ui-kit";
import * as React from "react";

import { useNotebook } from "../controllers/NotebookProvider";
import type { AgentCellState, RunState } from "../models/NotebookModel";
import { cellLabelOf } from "../models/outline";
import { formatCompactCount } from "../models/runTabs";
import { AgentCellSettings } from "./AgentCellSettings";
import { MarkdownContent } from "./markdown";
import { PromptEditor } from "./PromptEditor";
import { RefsPicker } from "./RefsPicker";
import { RunOutputBlock } from "./RunOutputBlock";

export interface AgentCellProps {
  cellId: string;
}

/**
 * The stats readout (UIUX.md §2.3): one line, English, compact counts only —
 * `tok 12.4k · cache 8.1k · ctx 12.4k`. No raw token integers, no invented
 * context percentage (the data carries no window size).
 */
function RunStats({ run }: { run: RunState | undefined }) {
  if (run === undefined) return null;
  const { usage } = run;
  const total = usage.inputTokens + usage.outputTokens;
  return (
    <div className="xk-agent-stats" aria-label="run token usage">
      <span className="xk-agent-stat">
        <span className="xk-agent-stat-label">tok</span>
        <span className="xk-agent-stat-value">{formatCompactCount(total)}</span>
      </span>
      <span className="xk-agent-stat-sep" aria-hidden="true">
        ·
      </span>
      <span className="xk-agent-stat">
        <span className="xk-agent-stat-label">cache</span>
        <span className="xk-agent-stat-value">
          {formatCompactCount(usage.cacheReadTokens)}
        </span>
      </span>
      <span className="xk-agent-stat-sep" aria-hidden="true">
        ·
      </span>
      <span className="xk-agent-stat">
        <span className="xk-agent-stat-label">ctx</span>
        <span className="xk-agent-stat-value">
          {formatCompactCount(usage.inputTokens)}
        </span>
      </span>
    </div>
  );
}

export function AgentCell({ cellId }: AgentCellProps) {
  const {
    cells,
    runs,
    latestRunByCell,
    config,
    engines,
    setCellEngine,
    runCell,
    cancelRun,
  } = useNotebook();
  const latestRunId = latestRunByCell[cellId];
  const latestRun = latestRunId !== undefined ? runs[latestRunId] : undefined;
  const [collapsed, setCollapsed] = React.useState(false);

  /**
   * Focus-toggle (view-local, never persisted): the prompt is a rendered
   * markdown block at rest and an input box while focused. An empty prompt
   * has nothing to render, so it always shows the input box.
   */
  const [promptFocused, setPromptFocused] = React.useState(false);
  const previewRef = React.useRef<HTMLDivElement>(null);

  const cell = cells[cellId];
  if (!cell || cell.kind !== "agent") return null; // order changes unmounted us
  const agent = cell as AgentCellState;
  const busy = agent.status === "running" || agent.status === "reconnecting";
  const engine = agent.engine ?? config.engine;
  // The model id this cell answers with: the newest run's recorded model when
  // known (§5.9: past runs keep the model recorded at run start; read the
  // chronological history, since hydrated records never enter
  // latestRunByCell), else the cell override, else the notebook default; empty
  // means "engine default".
  const newestRunId = agent.runIds[agent.runIds.length - 1];
  const newestRun = newestRunId !== undefined ? runs[newestRunId] : undefined;
  const modelId = newestRun?.model ?? agent.model ?? config.model;

  const editing = promptFocused || agent.prompt.trim() === "";

  const onRun = (): void => {
    // A failed spawn leaves the cell as it was; the document is the error
    // surface, never a console stack (notebook-view test contract).
    void runCell(cellId).catch(() => undefined);
  };
  const onCancel = (): void => {
    void cancelRun(cellId).catch(() => undefined);
  };

  /**
   * Edit mode is entered by activating the preview (click / Enter / Space)
   * OR by focusing an editor that is already up (a cell with an EMPTY prompt
   * shows the input box without activation — its focus must then pin the
   * editor open, or the first typed character would flip it to the preview
   * mid-keystroke). Focusing the PREVIEW itself never flips the mode, so
   * tabbing past the cell and the Escape return-focus are safe.
   */
  const onPromptFocus = (event: React.FocusEvent<HTMLDivElement>): void => {
    if (event.target === previewRef.current) return; // the preview, not the field
    setPromptFocused(true);
  };
  const onPromptBlur = (event: React.FocusEvent<HTMLDivElement>): void => {
    const next = event.relatedTarget;
    if (next instanceof Node && event.currentTarget.contains(next)) return;
    setPromptFocused(false);
  };
  const onPromptKeyDown = (
    event: React.KeyboardEvent<HTMLDivElement>,
  ): void => {
    // Esc leaves edit mode (the mention menu swallows its own Esc first —
    // PromptEditor stops that propagation). Focus lands back on the preview
    // so keyboard users keep their place. stopPropagation keeps the output
    // block's document-level Esc (exit max) from firing on the same keypress.
    if (event.key !== "Escape") return;
    event.stopPropagation();
    setPromptFocused(false);
    requestAnimationFrame(() => previewRef.current?.focus());
  };

  const collapseIcon = (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      className="xk-output-collapse"
      aria-label={collapsed ? "Expand run output" : "Collapse run output"}
      aria-expanded={!collapsed}
      onClick={() => setCollapsed(!collapsed)}
    >
      <Icon name={collapsed ? "arrow-right-s" : "arrow-down-s"} aria-hidden />
    </Button>
  );

  return (
    <div className="xk-agent-cell-group" data-agent-group={cellId}>
      <section
        className="xk-cell xk-agent-cell"
        id={`cell-${cellId}`}
        data-cell-id={cellId}
        data-cell-kind="agent"
        data-status={agent.status}
      >
        {/* ── header ─────────────────────────────────────────────────── */}
        <header className="xk-agent-cell-header">
          {collapseIcon}
          <span className="xk-agent-cell-title">
            {agent.title ?? cellLabelOf(agent)}
          </span>
          <AgentCellSettings cellId={cellId} cell={agent} config={config} />
        </header>

        {/* ── prompt body: markdown at rest, input box while focused ── */}
        <div
          className="xk-agent-prompt"
          onFocus={onPromptFocus}
          onBlur={onPromptBlur}
          onKeyDown={onPromptKeyDown}
        >
          {editing ? (
            <PromptEditor cellId={cellId} focusOnMount={promptFocused} />
          ) : (
            <div
              ref={previewRef}
              className="xk-agent-prompt-preview"
              role="button"
              tabIndex={0}
              aria-label={`edit prompt ${cellId}`}
              onClick={() => setPromptFocused(true)}
              onKeyDown={(event) => {
                if (event.key !== "Enter" && event.key !== " ") return;
                event.preventDefault();
                setPromptFocused(true);
              }}
            >
              <MarkdownContent markdown={agent.prompt} />
            </div>
          )}
        </div>

        <RunStats run={latestRun} />

        <footer className="xk-agent-footer">
          <div className="xk-agent-refs">
            <RefsPicker cellId={cellId} />
          </div>
          <div className="xk-agent-actions">
            <Button type="button" size="sm" onClick={onRun} disabled={busy}>
              <Icon name="arrow-right-s" aria-hidden />
              Run
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={onCancel}
              disabled={!busy}
            >
              Cancel
            </Button>
          </div>
        </footer>
      </section>

      {/* ONE output block per cell — runs are tabs inside it, never cards. */}
      <RunOutputBlock cellId={cellId} />
    </div>
  );
}

/** Memo boundary: cells re-render only when THEIR slice identities change. */
export const MemoAgentCell = React.memo(AgentCell);
