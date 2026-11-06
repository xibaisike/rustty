/**
 * SortableCell (change add-agent-notebook-mvp, task 5.3; redesign round).
 *
 * dnd-kit sortable wrapper for notebook cells with the canon's LEFT GUTTER:
 * a quiet column carrying the drag grip (the ONLY drag handle, so pointers
 * inside editors/terminals never start a drag; keyboard-focusable) and a
 * delete button below it. Both rest dimmed and firm up on row hover or
 * focus-within — a long document must not accumulate chrome noise.
 *
 * Delete rules: a cell with a busy run can't be deleted (stop it first) —
 * deleting mid-run would orphan the run's bookkeeping.
 */
import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { Icon } from "@ttyx/ui-kit";
import type * as React from "react";

import { useNotebook } from "../controllers/NotebookProvider";

export interface SortableCellProps {
  cellId: string;
  children: React.ReactNode;
}

export function SortableCell({ cellId, children }: SortableCellProps) {
  const { cells, deleteCell } = useNotebook();
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: cellId });
  const cell = cells[cellId];
  const busy =
    cell?.kind === "agent" &&
    (cell.status === "running" || cell.status === "reconnecting");
  const style: React.CSSProperties = {
    transform: CSS.Translate.toString(transform),
    transition,
  };
  return (
    <div
      ref={setNodeRef}
      style={style}
      data-sortable-id={cellId}
      data-dragging={isDragging ? "true" : undefined}
      className="xk-sortable-cell relative flex items-start gap-1 py-0.5"
    >
      <div className="xk-cell-gutter flex-[0_0_30px] flex flex-col items-center gap-0.5 pt-2.5">
        <button
          type="button"
          className="xk-drag-handle inline-flex items-center justify-center w-6 h-6 p-0 border border-transparent rounded-[var(--xk-radius-sm)] bg-transparent text-[var(--xk-text-muted)] cursor-pointer opacity-0"
          aria-label={`Reorder cell ${cellId}`}
          title="Drag to reorder"
          {...attributes}
          {...listeners}
        >
          <Icon name="draggable" />
        </button>
        <button
          type="button"
          className="xk-cell-delete inline-flex items-center justify-center w-6 h-6 p-0 border border-transparent rounded-[var(--xk-radius-sm)] bg-transparent text-[var(--xk-text-muted)] cursor-pointer opacity-0"
          aria-label={`Delete cell ${cellId}`}
          title={busy ? "Stop the run to delete this cell" : "Delete cell"}
          disabled={busy}
          onClick={() => deleteCell(cellId)}
        >
          <Icon name="delete-bin-6" />
        </button>
      </div>
      {/* A chat cell yields two stacked cards (prompt + run-output block); a
          markdown/terminal cell yields one. The column keeps them together
          while the gutter stays outside the 880px reading measure. */}
      <div className="xk-sortable-cell-body">{children}</div>
    </div>
  );
}
