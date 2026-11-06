// derived from: ttyx/packages/app/src/dock/components/surface/HostTabsRow.tsx @ 15aff70
// Adaptations: every app seam becomes a controlled prop (design D1 of
// extract-dock-layout-into-ui-kit) — the tab list, labels, and themed icons
// arrive from the caller; activation, close, reorder, move-to-host, and the
// zone-drag-out handoff leave through callbacks. The kit owns the strip DOM,
// the dnd-kit sortable chrome and sensor thresholds, the host-move context
// menu, and the drag-out seam the caller's zone-drag gesture waits behind.
// provenance: extract-dock-layout-into-ui-kit (openspec)

import {
  closestCenter,
  DndContext,
  type DragCancelEvent,
  type DragEndEvent,
  type DragStartEvent,
  MouseSensor,
  TouchSensor,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import {
  horizontalListSortingStrategy,
  SortableContext,
  useSortable,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { type ReactNode, useCallback, useEffect, useRef } from "react";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuTrigger,
} from "../../components/context-menu";
import { Tab, Tabs } from "../../components/tabs";
import { useUiKitStrings } from "../../i18n";
import { cn } from "../../lib/utils";
import { DOCK_DROP_HOSTS, type DockDropHost } from "./types";

/** One host tab: the sortable identity plus its resolved chrome. */
export interface DockTab {
  /** Stable tab key — the sortable id, tab value, and `data-zone-tab` anchor. */
  key: string;
  /** The caller's disambiguated label. */
  label: string;
  /** Caller-resolved themed glyph; `null`/omitted for icon-less tabs. */
  icon?: ReactNode | null;
}

/** The row's screen bounds the caller's drag-out gesture measures against. */
export interface DockTabDragBounds {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface DockTabsProps {
  /** The host this strip lists: a zone or the center. */
  host: DockDropHost;
  /** The mixed tabs homed in this host, in the host's order. */
  tabs: readonly DockTab[];
  /** The shown tab's key, or `null` while a panel replaces the pane. */
  activeKey: string | null;
  /** A tab was clicked: activate it. */
  onActivate: (key: string) => void;
  /** A tab's close control was clicked. */
  onClose: (key: string) => void;
  /** A drag settled on another tab of this row: reorder within the host. */
  onReorder: (activeKey: string, overKey: string) => void;
  /** The caller moved a tab to another host via the context menu. */
  onMoveToHost: (key: string, host: DockDropHost) => void;
  /**
   * The drag-out seam. A tab drag starts: the caller may begin its zone-move
   * gesture — called with the tab and the row's screen bounds (the caller
   * decides how far past the bounds the pointer must go).
   */
  onZoneDragStart?: (
    tab: { key: string; label: string },
    bounds: DockTabDragBounds,
  ) => void;
  /**
   * The dnd-kit drag ended: true when the caller's gesture consumed the drop
   * (a host move) and the row must not also reorder.
   */
  onZoneDragEnd?: () => boolean;
  /** The dnd-kit drag cancelled: the caller drops its gesture. */
  onZoneDragCancel?: () => void;
}

/**
 * A host's tab strip: one row of the tabs homed in this host — a zone or the
 * center alike — mixing caller-described tabs in the host's single order, with
 * cross-tab drag reorder, per-tab close and activate, a move menu for every
 * other host, and drag-out that hands the caller the row bounds so its zone
 * move can offer drop targets. Pure layout and gesture chrome: every tab
 * fact, label, icon, and intent arrives through props and callbacks.
 */
export function DockTabs(props: DockTabsProps) {
  // A zone with nothing homed shows no strip; the center keeps its bar. The
  // early return lives here, outside the hook surface, so the strip's hook
  // order never changes (the original's HostTabsRow/TabsRow split).
  if (props.host !== "center" && props.tabs.length === 0) return null;
  return <DockTabStrip {...props} />;
}

function DockTabStrip({
  host,
  tabs,
  activeKey,
  onActivate,
  onClose,
  onReorder,
  onMoveToHost,
  onZoneDragStart,
  onZoneDragEnd,
  onZoneDragCancel,
}: DockTabsProps) {
  const strings = useUiKitStrings();
  const isCenter = host === "center";

  // Drag sensors and activation thresholds ported from the reference strip so
  // drag-vs-click behaves identically: mouse drags need 8px of movement,
  // touch needs a 200ms hold with 6px of tolerance.
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 8 } }),
    useSensor(TouchSensor, {
      activationConstraint: { delay: 200, tolerance: 6 },
    }),
  );

  const rowRef = useRef<HTMLDivElement | null>(null);

  // A drag that leaves the row is a host move, decided at drag start with the
  // row's screen bounds as the boundary; a drag that stays inside reorders.
  const handleDragStart = useCallback(
    (event: DragStartEvent) => {
      const key = String(event.active.id);
      const tab = tabs.find((entry) => entry.key === key);
      const row = rowRef.current;
      if (!tab || !row) return;
      const bounds = row.getBoundingClientRect();
      onZoneDragStart?.(
        { key, label: tab.label },
        {
          left: bounds.left,
          top: bounds.top,
          right: bounds.right,
          bottom: bounds.bottom,
        },
      );
    },
    [tabs, onZoneDragStart],
  );

  const handleDragCancel = useCallback(
    (_event: DragCancelEvent) => {
      onZoneDragCancel?.();
    },
    [onZoneDragCancel],
  );

  const handleDragEnd = useCallback(
    (event: DragEndEvent) => {
      // A drag that left the row was a host move: the caller's gesture already
      // dropped the tab, and the row must not also reorder.
      if (onZoneDragEnd?.()) return;
      const { active, over } = event;
      if (over && active.id !== over.id) {
        onReorder(String(active.id), String(over.id));
      }
    },
    [onReorder, onZoneDragEnd],
  );

  useEffect(() => () => onZoneDragCancel?.(), [onZoneDragCancel]);

  const moveLabel = useCallback(
    (target: DockDropHost): string => {
      switch (target) {
        case "left":
          return strings.dock.moveToLeftZone;
        case "right":
          return strings.dock.moveToRightZone;
        case "bottom":
          return strings.dock.moveToBottomZone;
        case "float":
          return strings.dock.moveToFloatZone;
        default:
          return strings.dock.moveToCenter;
      }
    },
    [strings],
  );

  const sortable = (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCenter}
      onDragStart={handleDragStart}
      onDragCancel={handleDragCancel}
      onDragEnd={handleDragEnd}
    >
      <SortableContext
        items={tabs.map((tab) => tab.key)}
        strategy={horizontalListSortingStrategy}
      >
        {tabs.map((tab) => (
          <HostTab
            key={tab.key}
            host={host}
            tab={tab}
            onClose={onClose}
            onMoveToHost={onMoveToHost}
            moveLabel={moveLabel}
          />
        ))}
      </SortableContext>
    </DndContext>
  );

  // The center keeps the terminal strip's bar; a zone keeps its own row styling.
  if (isCenter) {
    return (
      <div
        ref={rowRef}
        data-terminal-strip=""
        data-zone-tabs="center"
        className=" flex h-9 shrink-0 items-center gap-1 border-b px-2"
      >
        <Tabs
          value={activeKey ?? ""}
          onValueChange={onActivate}
          variant="shadcn"
          overflow="hidden"
          aria-label="Center tabs"
          className="h-full min-w-0 shrink flex-1"
          tabListClassName="h-full gap-0.5 px-0 overscroll-x-contain"
        >
          {sortable}
        </Tabs>
      </div>
    );
  }

  return (
    <div ref={rowRef} data-zone-tabs={host}>
      <Tabs
        value={activeKey ?? ""}
        onValueChange={onActivate}
        variant="shadcn"
        overflow="hidden"
        aria-label={`${host} zone tabs`}
        className="min-w-0"
        tabListClassName="ttyd-zone-tabs"
      >
        {sortable}
      </Tabs>
    </div>
  );
}

function HostTab({
  host,
  tab,
  onClose,
  onMoveToHost,
  moveLabel,
}: {
  host: DockDropHost;
  tab: DockTab;
  onClose: (key: string) => void;
  onMoveToHost: (key: string, host: DockDropHost) => void;
  moveLabel: (host: DockDropHost) => string;
}) {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: tab.key });
  const {
    role: _role,
    tabIndex: _tabIndex,
    ...sortableAttributes
  } = attributes;
  const isCenter = host === "center";

  return (
    <ContextMenu key={tab.key}>
      <Tab
        value={tab.key}
        asChild
        className={cn(
          "max-w-[200px] touch-none",
          isDragging &&
            (isCenter ? "z-10 opacity-60" : "ttyd-zone-tabs__tab--dragging"),
        )}
      >
        <ContextMenuTrigger
          render={
            <div
              ref={setNodeRef}
              style={{
                transform: CSS.Translate.toString(transform),
                transition,
              }}
              {...sortableAttributes}
              {...listeners}
              data-zone-tab={tab.key}
              title={tab.label}
            />
          }
        >
          {tab.icon ?? null}
          <span
            className={isCenter ? "min-w-0 truncate" : "ttyd-zone-tabs__label"}
            title={tab.label}
            dir="auto"
          >
            {tab.label}
          </span>
          <button
            type="button"
            aria-label={`Close ${tab.label}`}
            title="Close"
            className={
              isCenter
                ? cn(
                    "-me-1 shrink-0 rounded-sm px-1 text-sm leading-none opacity-70",
                    "hover:bg-interactive-hover hover:opacity-100",
                  )
                : "ttyd-zone-tabs__close"
            }
            onClick={(event) => {
              event.stopPropagation();
              onClose(tab.key);
            }}
            // Keep the close click out of the sortable drag listeners.
            onPointerDown={(event) => event.stopPropagation()}
          >
            ×
          </button>
        </ContextMenuTrigger>
      </Tab>
      <ContextMenuContent>
        {DOCK_DROP_HOSTS.filter((target) => target !== host).map((target) => (
          <ContextMenuItem
            key={target}
            onClick={() => onMoveToHost(tab.key, target)}
          >
            {moveLabel(target)}
          </ContextMenuItem>
        ))}
      </ContextMenuContent>
    </ContextMenu>
  );
}
