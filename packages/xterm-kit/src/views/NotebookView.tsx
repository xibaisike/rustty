/**
 * NotebookView (change add-agent-notebook-mvp, tasks 5.2 + 5.3; UIUX.md
 * implementation round).
 *
 * Root view, canon layout (UIUX.md §2.1): header chrome only (theme +
 * settings), then the document column beside the sticky 232px outline rail.
 * There is NO config bar: notebook configuration lives exclusively in the
 * Settings dialog.
 *
 * Cell flow: a chat cell renders TWO stacked cards (its prompt card + the one
 * run-output block, UIUX.md §2.3/§2.4) while run-output markdown cells stay in
 * the persisted document but are HIDDEN from the document flow — their body is
 * rendered inside the tab that owns them. Hand-authored markdown and terminal
 * cells render as ordinary cards.
 *
 * Cells are drag-reorderable (dnd-kit) and insertable in place: a hover zone
 * between every pair of visible cells offers Chat / Text / Terminal inserts at
 * exactly that position; dropping maps the VISIBLE order back onto the model's
 * full cell order (hidden run outputs follow their chat cell). Every insert
 * affordance (toolbar, zone, empty state) lands the user ON the new cell: the
 * commit that grows the document also reveals it (scrollIntoView, nearest) and
 * focuses its primary input — see ./cellFocus. Only these user-facing inserts
 * request focus; hydration, run outputs, and direct model inserts never do.
 *
 * Per-mount ownership: one NotebookProvider per NotebookView, so multiple
 * notebook surfaces hold independent state; all of it lives in the model
 * outside React (design D8).
 */
import {
  closestCenter,
  DndContext,
  type DragEndEvent,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import {
  SortableContext,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { Button, Icon } from "@ttyx/ui-kit";
import * as React from "react";

import {
  NotebookProvider,
  type NotebookProviderProps,
  useNotebook,
} from "../controllers/NotebookProvider";
import { isRunOutputCell } from "../models/NotebookModel";
import {
  localEchoPtyFactory,
  type PtyTransportFactory,
} from "../terminal/index";
import { AgentCell } from "./AgentCell";
import { AppHeader } from "./AppHeader";
import { AttentionBadge } from "./AttentionBadge";
import { dragEndToMove } from "./cellDnd";
import { cellSectionSelector, revealNewCell } from "./cellFocus";
import { MarkdownCell } from "./MarkdownCell";
import { OutlinePanel } from "./OutlinePanel";
import { SettingsDialog } from "./SettingsDialog";
import { SortableCell } from "./SortableCell";
import { XtermCell } from "./XtermCell";

/**
 * The insert affordances' shared call shape (toolbar, hover zone, empty
 * state): grow the document by one cell of `kind` and — via NotebookDocument's
 * pendingFocusId — reveal + focus it (UIUX.md §2.3, ./cellFocus).
 */
type InsertCellFn = (
  kind: "agent" | "markdown" | "xterm",
  options?: {
    prompt?: string;
    text?: string;
    title?: string;
    atIndex?: number;
  },
) => void;

/** A hand-authored markdown cell (run-output cells render inside their tab). */
function MarkdownCellView({
  cellId,
  autoEdit,
}: {
  cellId: string;
  /** Just-inserted: mount with the source editor up so the reveal can focus it. */
  autoEdit?: boolean;
}) {
  const { cells, editMarkdownCell } = useNotebook();
  const cell = cells[cellId];
  if (!cell || cell.kind !== "markdown") return null;
  return (
    <MarkdownCell
      cellId={cellId}
      markdown={cell.text}
      mode="finalized"
      handEdited={cell.handEdited}
      autoEdit={autoEdit}
      onEdit={(text) => editMarkdownCell(cellId, text)}
    />
  );
}

/** The hover-revealed insert affordance BETWEEN cells (and after the last). */
function InsertZone({
  atIndex,
  labelIndex,
  onInsert,
}: {
  atIndex: number;
  labelIndex: number;
  onInsert: InsertCellFn;
}) {
  return (
    <div
      className="xk-insert-zone"
      role="group"
      aria-label={`Insert cell at position ${labelIndex + 1}`}
    >
      <span className="xk-insert-line" aria-hidden />
      <span className="xk-insert-buttons">
        <button type="button" onClick={() => onInsert("agent", { atIndex })}>
          <Icon name="chat-3" aria-hidden /> Chat
        </button>
        <button type="button" onClick={() => onInsert("markdown", { atIndex })}>
          <Icon name="file-2" aria-hidden /> Text
        </button>
        <button type="button" onClick={() => onInsert("xterm", { atIndex })}>
          <Icon name="terminal-box" aria-hidden /> Terminal
        </button>
      </span>
      <span className="xk-insert-line" aria-hidden />
    </div>
  );
}

/** Zero-cell state: a dashed drop zone offering the three cell kinds. */
function EmptyState({ onInsert }: { onInsert: InsertCellFn }) {
  return (
    <div className="xk-empty-state my-6 px-6 py-9 border-[1.5px] border-dashed border-[var(--xk-border-strong)] rounded-[var(--xk-radius)] text-center">
      <p className="mb-1 font-[650]">This notebook is empty</p>
      <p className="mb-4 text-(length:--xk-text-meta) text-[var(--xk-text-muted)]">
        Chat cells drive agents, text cells hold notes, terminal cells run a
        live shell.
      </p>
      <div className="flex justify-center gap-2 flex-wrap">
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => onInsert("agent", { prompt: "" })}
        >
          <Icon name="chat-3" aria-hidden /> New chat cell
        </Button>
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => onInsert("markdown", { text: "" })}
        >
          <Icon name="file-2" aria-hidden /> New text cell
        </Button>
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => onInsert("xterm", {})}
        >
          <Icon name="terminal-box" aria-hidden /> New terminal cell
        </Button>
      </div>
    </div>
  );
}

export interface NotebookDocumentProps {
  /** PTY factory for xterm cells; defaults to the local echo development shell. */
  createPtyTransport?: PtyTransportFactory;
}

export function NotebookDocument({
  createPtyTransport = localEchoPtyFactory,
}: NotebookDocumentProps) {
  const { cellIds, cells, moveCell, insertCell } = useNotebook();
  const [settingsOpen, setSettingsOpen] = React.useState(false);
  const settingsButtonRef = React.useRef<HTMLButtonElement | null>(null);
  /**
   * The cell the document just grew by (UIUX.md §2.3): set by every insert
   * affordance, consumed once by the reveal effect below after the cell has
   * committed. Only USER inserts set it — hydration, run outputs, and direct
   * model inserts (tests, dev harness) never steal focus or scroll.
   */
  const [pendingFocusId, setPendingFocusId] = React.useState<string | null>(
    null,
  );
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor),
  );

  /** Insert one cell and queue its reveal+focus (all three affordances). */
  const insertAndFocus = React.useCallback<InsertCellFn>(
    (kind, options = {}) => {
      const cellId =
        kind === "agent"
          ? insertCell("agent", options)
          : kind === "xterm"
            ? insertCell("xterm", options)
            : insertCell("markdown", options);
      setPendingFocusId(cellId);
    },
    [insertCell],
  );

  // Reveal + focus the just-inserted cell once its card is in the DOM. The
  // model write and setPendingFocusId share one commit, so this effect sees
  // the rendered cell; child effects (xterm's term.open, the markdown editor's
  // mount) have already run, so the focus targets exist. One-shot: the request
  // is consumed even when the lookup fails (cell deleted mid-flight).
  React.useEffect(() => {
    if (pendingFocusId === null) return;
    const cellId = pendingFocusId;
    setPendingFocusId(null);
    const cell = cells[cellId];
    if (cell === undefined) return;
    const section = document.querySelector<HTMLElement>(
      cellSectionSelector(cellId),
    );
    if (section === null) return;
    revealNewCell(section, cell.kind);
  }, [pendingFocusId, cells]);

  /** Document cells that are drawn in the flow (run outputs render in tabs). */
  const visibleCellIds = React.useMemo(
    () => cellIds.filter((cellId) => !isRunOutputCell(cells[cellId])),
    [cellIds, cells],
  );

  /**
   * Visible position → index in the model's full cell order. Inserting at a
   * visible boundary must land at that cell's own index so hidden run-output
   * cells keep following their chat cell.
   */
  const modelIndexForVisible = (visibleIndex: number): number => {
    if (visibleIndex >= visibleCellIds.length) return cellIds.length;
    const anchor = visibleCellIds[visibleIndex];
    return anchor === undefined ? cellIds.length : cellIds.indexOf(anchor);
  };

  const onDragEnd = (event: DragEndEvent): void => {
    // Pure translation (unit-tested in cellDnd) over the VISIBLE order, then
    // mapped onto the full order (hidden outputs regroup in the model).
    const move = dragEndToMove(visibleCellIds, event);
    if (!move) return;
    const overId = visibleCellIds[move.toIndex];
    if (overId === undefined) return;
    moveCell(move.cellId, cellIds.indexOf(overId));
  };

  return (
    <div className="xk-notebook flex flex-col min-h-full box-border px-5 pb-6  text-[var(--xk-text)]">
      <AppHeader
        onOpenSettings={() => setSettingsOpen(true)}
        settingsButtonRef={settingsButtonRef}
      />
      <SettingsDialog
        open={settingsOpen}
        onOpenChange={setSettingsOpen}
        returnFocusTo={settingsButtonRef}
      />
      <div className="xk-notebook-body flex items-start gap-5 w-full  mx-auto">
        <div className="xk-notebook-main flex-1 min-w-0 flex flex-col gap-2">
          <div
            className="xk-notebook-toolbar flex items-center gap-2 pt-0.5 pb-1.5 pl-[37px]"
            role="toolbar"
            aria-label="Add cells"
          >
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => insertAndFocus("agent", { prompt: "" })}
            >
              <Icon name="add" aria-hidden /> Chat cell
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => insertAndFocus("markdown", { text: "" })}
            >
              <Icon name="add" aria-hidden /> Text cell
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => insertAndFocus("xterm", {})}
            >
              <Icon name="add" aria-hidden /> Terminal cell
            </Button>
          </div>
          <DndContext
            sensors={sensors}
            collisionDetection={closestCenter}
            onDragEnd={onDragEnd}
          >
            <SortableContext
              items={visibleCellIds}
              strategy={verticalListSortingStrategy}
            >
              <div className="flex flex-col">
                {visibleCellIds.length === 0 ? (
                  <EmptyState onInsert={insertAndFocus} />
                ) : null}
                {visibleCellIds.map((cellId, index) => {
                  const cell = cells[cellId];
                  if (!cell) return null;
                  return (
                    <React.Fragment key={cellId}>
                      <InsertZone
                        atIndex={modelIndexForVisible(index)}
                        labelIndex={index}
                        onInsert={insertAndFocus}
                      />
                      <SortableCell cellId={cellId}>
                        {cell.kind === "agent" ? (
                          <AgentCell cellId={cellId} />
                        ) : cell.kind === "xterm" ? (
                          <XtermCell
                            cellId={cellId}
                            createTransport={createPtyTransport}
                          />
                        ) : (
                          <MarkdownCellView
                            cellId={cellId}
                            autoEdit={pendingFocusId === cellId}
                          />
                        )}
                      </SortableCell>
                    </React.Fragment>
                  );
                })}
                <InsertZone
                  atIndex={modelIndexForVisible(visibleCellIds.length)}
                  labelIndex={visibleCellIds.length}
                  onInsert={insertAndFocus}
                />
              </div>
            </SortableContext>
          </DndContext>
        </div>
        <OutlinePanel />
      </div>
      <AttentionBadge />
    </div>
  );
}

export type NotebookViewProps = NotebookProviderProps & NotebookDocumentProps;

export function NotebookView({
  createPtyTransport,
  ...providerProps
}: NotebookViewProps) {
  return (
    <NotebookProvider {...providerProps}>
      <NotebookDocument createPtyTransport={createPtyTransport} />
    </NotebookProvider>
  );
}
