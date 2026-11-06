import { useMemo, useRef, type KeyboardEvent } from "react";
import {
  DndContext,
  KeyboardSensor,
  MouseSensor,
  TouchSensor,
  closestCenter,
  useSensor,
  useSensors,
  type Announcements,
  type DragEndEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  arrayMove,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import {
  Checkbox,
} from "@ttyx/ui-kit";
import { sortRightPanels, type SidebarPanelDef } from "../../surface/SidebarRegistry";
import { DragHandleIcon } from "../../../components/icons";

interface RowProps {
  panel: SidebarPanelDef;
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
}

/** One dialog row: drag handle (the activator), visibility checkbox, label. */
function SurfaceRow({ panel, checked, onCheckedChange }: RowProps) {
  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: panel.id });

  return (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={`relative flex items-center gap-2${
        isDragging ? " z-10 opacity-60" : ""
      }`}
    >
      <button
        ref={setActivatorNodeRef}
        type="button"
        {...attributes}
        {...listeners}
        aria-label={`Drag ${panel.label} to reorder`}
        className="shrink-0 cursor-grab touch-none select-none rounded-md p-1 text-muted-foreground hover:bg-interactive-hover active:cursor-grabbing"
      >
        <DragHandleIcon />
      </button>
      <div
        className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 rounded px-1 py-1"
        onClick={(event) => {
          // Only clicks that are not on an interactive control toggle the
          // row (the handle must not flip visibility while aiming for a
          // drag).
          if ((event.target as HTMLElement).closest("button, [role=checkbox]")) {
            return;
          }
          onCheckedChange(!checked);
        }}
      >
        {/* The Checkbox stops its own click, so the row handler never
            double-toggles it. */}
        <Checkbox
          checked={checked}
          onChange={onCheckedChange}
          ariaLabel={panel.label}
        />
        <span className="truncate typography-meta text-foreground">
          {panel.label}
        </span>
      </div>
    </div>
  );
}

interface Props {
  /** Every registered right-side panel, visible and hidden alike. */
  registry: ReadonlyArray<SidebarPanelDef>;
  savedOrder: readonly string[];
  hidden: readonly string[];
  onOrderChange: (order: string[]) => void;
  onHiddenChange: (hidden: string[]) => void;
}

/**
 * Rail panel arrangement dialog, ported from openchamber's
 * `ContextRailSurfacesDialog`. Visibility is stored as the *hidden* set so a
 * panel added in a later release appears for everyone; hidden panels also
 * leave the digit shortcuts (the rail and the shortcut share one visibility
 * filter). Row handles reorder the same rail order the rail's own drag uses.
 */
export function RailSurfacesSection({
  registry,
  savedOrder,
  hidden,
  onOrderChange,
  onHiddenChange,
}: Props) {
  const panels = useMemo(
    () => sortRightPanels(registry, savedOrder),
    [registry, savedOrder],
  );

  const allVisible = hidden.length === 0;
  const noneVisible = panels.every((panel) => hidden.includes(panel.id));
  const dragging = useRef(false);

  // Same mouse/touch thresholds as the rail, plus a keyboard sensor so rows
  // can be reordered without a pointer (reference behavior).
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 8 } }),
    useSensor(TouchSensor, {
      activationConstraint: { delay: 200, tolerance: 6 },
    }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const handleDragEnd = ({ active, over }: DragEndEvent) => {
    dragging.current = false;
    if (!over || active.id === over.id) return;
    const from = panels.findIndex((panel) => panel.id === active.id);
    const to = panels.findIndex((panel) => panel.id === over.id);
    if (from < 0 || to < 0) return;
    onOrderChange(arrayMove(panels.map((panel) => panel.id), from, to));
  };

  const accessibility = useMemo(() => {
    const position = (activeId: string | number, overId?: string | number) => {
      const panel = panels.find((item) => item.id === activeId);
      if (!panel) return undefined;
      const index = panels.findIndex((item) => item.id === (overId ?? activeId));
      return `${panel.label}, position ${index + 1} of ${panels.length}.`;
    };
    const announcements: Announcements = {
      onDragStart: ({ active }) => position(active.id),
      onDragOver: ({ active, over }) =>
        over ? position(active.id, over.id) : undefined,
      onDragEnd: ({ active, over }) =>
        over ? position(active.id, over.id) : "Reordering cancelled.",
      onDragCancel: () => "Reordering cancelled.",
    };
    return {
      screenReaderInstructions: {
        draggable:
          "Press Space to pick up a panel, use the arrow keys to move it, and press Space to drop. Press Escape to cancel.",
      },
      announcements,
    };
  }, [panels]);

  return (
    <section
      className="flex flex-col gap-3"
      aria-label="Rail panels"
      onKeyDown={(event: KeyboardEvent) => {
        // Let dnd-kit receive arrow keys while a keyboard reorder is active.
        if (
          dragging.current &&
          ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(event.key)
        ) {
          event.preventDefault();
          event.stopPropagation();
        }
      }}
    >
      <div>
        <h3 className="typography-meta font-semibold text-foreground">Rail panels</h3>
        <p className="typography-micro text-muted-foreground">
          Choose which panels the rail shows. Hidden panels keep their data and
          rejoin the rail from here.
        </p>
      </div>
        <DndContext
          sensors={sensors}
          collisionDetection={closestCenter}
          onDragStart={() => {
            dragging.current = true;
          }}
          onDragCancel={() => {
            dragging.current = false;
          }}
          onDragEnd={handleDragEnd}
          accessibility={accessibility}
        >
          <SortableContext items={panels} strategy={verticalListSortingStrategy}>
            <div className="flex flex-col">
              {panels.map((panel) => (
                <SurfaceRow
                  key={panel.id}
                  panel={panel}
                  checked={!hidden.includes(panel.id)}
                  onCheckedChange={(checked) =>
                    onHiddenChange(
                      checked
                        ? hidden.filter((id) => id !== panel.id)
                        : [...hidden, panel.id],
                    )
                  }
                />
              ))}
            </div>
          </SortableContext>
        </DndContext>

        {!allVisible ? (
          <div className="flex items-center justify-between border-t pt-3">
            {noneVisible ? (
              <span className="typography-micro text-destructive">
                All panels are hidden.
              </span>
            ) : (
              <span />
            )}
            <button
              type="button"
              onClick={() => onHiddenChange([])}
              className="typography-meta text-muted-foreground hover:text-foreground"
            >
              Show all
            </button>
          </div>
        ) : null}
    </section>
  );
}
