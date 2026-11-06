/**
 * MarkdownCell (change add-agent-notebook-mvp, task 5.1) — the rendering
 * seam for both markdown states:
 *  - STREAMING: the run's derived draft (models/outputTree serializer),
 *    wrapped in a section carrying the outline anchor id `run-<runId>`;
 *    re-renders are throttled by the model's per-frame coalescing plus the
 *    memoized lexer in ./markdown (design D8 pipeline).
 *  - FINALIZED: the plain-text output cell (design D7: "finalized markdown
 *    cells become plain editable text; editing and re-running are
 *    decoupled"). Editing uses a plain Textarea behind this seam for MVP-0;
 *    the Monaco upgrade (ui-kit /monaco) swaps inside this file only —
 *    onEdit persists through the model (editMarkdownCell marks handEdited,
 *    and runs NEVER touch existing finalized cells).
 */
import { Button, Textarea } from "@ttyx/ui-kit";
import * as React from "react";

import { MarkdownContent } from "./markdown";

export interface MarkdownCellProps {
  cellId: string;
  /** Markdown source: finalized cell text, or the streaming run draft. */
  markdown: string;
  mode: "streaming" | "finalized";
  /**
   * Run whose output this section shows — anchors the outline's agent entry
   * at `run-<runId>` in BOTH modes (streaming draft and finalized cell).
   */
  runId?: string;
  handEdited?: boolean;
  /** Present → finalized cells show the Edit affordance. */
  onEdit?: (text: string) => void;
  /**
   * Mount straight into edit mode (a just-inserted text cell: the caret
   * belongs in the source field — UIUX.md §2.3 reveal+focus). Initialization
   * only: later prop flips never change the mode, since NotebookDocument
   * consumes the insert request right after mount.
   */
  autoEdit?: boolean;
}

export function MarkdownCell({
  cellId,
  markdown,
  mode,
  runId,
  handEdited = false,
  onEdit,
  autoEdit = false,
}: MarkdownCellProps) {
  const [editing, setEditing] = React.useState(autoEdit);
  const [draft, setDraft] = React.useState(markdown);

  if (mode === "streaming") {
    return (
      <section
        data-cell-id={cellId}
        data-mode="streaming"
        id={runId !== undefined ? `run-${runId}` : undefined}
        className="xk-cell xk-markdown-cell xk-markdown-streaming min-w-0 p-2.5 bg-[var(--xk-card)] border border-[var(--xk-border)] rounded-[var(--xk-radius)] shadow-[var(--xk-shadow-cell)]"
        aria-label="streaming run output"
      >
        <MarkdownContent markdown={markdown} />
        <span className="xk-stream-caret" aria-hidden="true" />
      </section>
    );
  }

  const startEdit = (): void => {
    setDraft(markdown); // re-sync on every entry: external prop changes win
    setEditing(true);
  };

  return (
    <section
      data-cell-id={cellId}
      data-cell-kind="markdown"
      data-mode="finalized"
      data-hand-edited={handEdited ? "true" : undefined}
      id={runId !== undefined ? `run-${runId}` : undefined}
      className="xk-cell xk-markdown-cell xk-markdown-finalized min-w-0 p-2.5 bg-[var(--xk-card)] border border-[var(--xk-border)] rounded-[var(--xk-radius)] shadow-[var(--xk-shadow-cell)]"
      title={onEdit ? "Double-click to edit" : undefined}
      onDoubleClick={
        onEdit === undefined
          ? undefined
          : (event) => {
              // Double-click anywhere on the rendered card enters the editor,
              // like a text document. Keep the Edit button's own click path
              // inert here (it already calls startEdit).
              if (editing) return;
              if (
                event.target instanceof Element &&
                event.target.closest("button, a, input, textarea") !== null
              ) {
                return;
              }
              startEdit();
            }
      }
    >
      {editing ? (
        <div className="flex flex-col gap-2">
          <Textarea
            aria-label="markdown source"
            value={draft}
            rows={Math.min(24, draft.split("\n").length + 1)}
            onChange={(event) => setDraft(event.target.value)}
          />
          <div className="flex justify-end gap-2">
            <Button
              type="button"
              onClick={() => {
                onEdit?.(draft);
                setEditing(false);
              }}
            >
              Save
            </Button>
            <Button type="button" onClick={() => setEditing(false)}>
              Cancel
            </Button>
          </div>
        </div>
      ) : (
        <>
          <MarkdownContent markdown={markdown} />
          {onEdit ? (
            <div className="xk-markdown-cell-actions flex justify-end mt-1.5">
              <Button type="button" onClick={startEdit}>
                Edit
              </Button>
            </div>
          ) : null}
        </>
      )}
    </section>
  );
}
