/**
 * Cell drag-reordering helper (change add-agent-notebook-mvp, task 5.3).
 *
 * The dnd-kit drag-end → model-move translation as a pure function, so the
 * reorder path is unit-testable without simulating pointer sensors (jsdom
 * rect measurement makes full sensor simulation unreliable; the wiring —
 * DndContext/SortableContext/handles — is asserted at render level).
 * Semantics match @dnd-kit/sortable's arrayMove: remove at the active index,
 * insert at the over index (NotebookModel.moveCell does exactly this).
 */
import type { DragEndEvent } from "@dnd-kit/core";

export interface CellMove {
  cellId: string;
  toIndex: number;
}

export function dragEndToMove(cellIds: readonly string[], event: DragEndEvent): CellMove | null {
  const { active, over } = event;
  if (!over) return null;
  const cellId = String(active.id);
  const overId = String(over.id);
  if (cellId === overId) return null;
  if (!cellIds.includes(cellId)) return null;
  const toIndex = cellIds.indexOf(overId);
  if (toIndex < 0) return null;
  return { cellId, toIndex };
}
