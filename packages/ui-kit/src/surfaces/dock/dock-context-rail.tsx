// derived from: ttyx/packages/app/src/dock/components/rail/ContextPanelRail.tsx @ 15aff70
// Adaptations: the store reads (lit surfaces, badge facts, zone moves, the
// drag-out gesture) leave as controlled props and intent callbacks (design
// D1 of extract-dock-layout-into-ui-kit); the surface facts arrive as plain
// item descriptors; glyphs and copy run through the kit Icon and i18n seams.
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
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import {
  type KeyboardEvent,
  type ReactNode,
  type PointerEvent as ReactPointerEvent,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuTrigger,
} from "../../components/context-menu";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "../../components/tooltip";
import { useUiKitStrings } from "../../i18n";
import { Icon } from "../../icon/Icon";
import type { DockZone } from "./types";

// Ported from the reference rail: a short hover delay, opening toward the
// workspace the rail faces (the side follows the rail's orientation: left
// beside the right edge, top under the bottom edge).
const RAIL_TOOLTIP_DELAY_MS = 150;

// The badge corner chip is 16px tall; cap large counts so the pill stays
// compact on the 28px rail button, as in the reference.
const formatRailBadgeCount = (count: number): string =>
  count > 99 ? "99+" : String(count);

/** One surface the rail shows, resolved by the caller. */
export interface DockRailItemDescriptor {
  id: string;
  label: string;
  /** The one-line description under the label in the hover tooltip. */
  description?: string | null;
  /** The 18px glyph (an Icon-sized svg node). */
  icon: ReactNode;
  /** The zone the surface currently shows in (never offered as a move). */
  currentZone?: DockZone | null;
  /**
   * The move destinations the caller offers for this item, one menu entry
   * each (the item's current zone is never offered). Omitted: no moves.
   */
  moveDestinations?: readonly DockRailMoveDestination[];
  /** A positive count badges the icon; the aria label and description cover it. */
  badge?: {
    count: number;
    ariaLabel: string;
    description: string;
  } | null;
}

/** A destination an item's context menu offers: a zone, or the left rail. */
export type DockRailMoveDestination = DockZone | "left-rail";

/** "Move to …" for a surface: the menu form of the drag-out gesture. */
function DockRailMoveMenuItems({
  item,
  onMoveToZone,
  onMoveToLeftRail,
}: {
  item: DockRailItemDescriptor;
  onMoveToZone?: (id: string, zone: DockZone) => void;
  onMoveToLeftRail?: (id: string) => void;
}) {
  const strings = useUiKitStrings();
  return (
    <>
      {(item.moveDestinations ?? [])
        .filter((destination) => destination !== item.currentZone)
        .map((destination) =>
          destination === "left-rail" ? (
            <ContextMenuItem
              key={destination}
              onClick={() => onMoveToLeftRail?.(item.id)}
            >
              <Icon name="layout-left" />
              {strings.dock.moveToLeftRail}
            </ContextMenuItem>
          ) : (
            <ContextMenuItem
              key={destination}
              onClick={() => onMoveToZone?.(item.id, destination)}
            >
              <Icon
                name={
                  destination === "bottom" ? "layout-bottom" : "layout-right"
                }
              />
              {destination === "bottom"
                ? strings.dock.moveToBottomZone
                : strings.dock.moveToRightZone}
            </ContextMenuItem>
          ),
        )}
    </>
  );
}

/**
 * One icon button on the right context rail: 28px rounded button, 18px glyph
 * (sized through the Icon seam), tonal active state instead of the activity
 * bar's border indicator. The icon is its own drag activator: in-rail drags
 * reorder, a drag past the rail's edge is the caller's zone move.
 */
export interface DockContextRailItemProps {
  item: DockRailItemDescriptor;
  isActive: boolean;
  onSelect: (id: string) => void;
  buttonRef?: (el: HTMLButtonElement | null) => void;
  /**
   * The pointer rested on this icon: ask to preview the surface. The pointer
   * type rides along — a touch press is a click, never a hover.
   */
  onHover?: (id: string, pointerType: string) => void;
  /** The pointer left this icon: end its pending or live preview. */
  onLeaveHover?: () => void;
  /** Some icon is being dragged: hover is an intention to move, not to look. */
  suppressHover?: boolean;
  /** This surface's preview card is on screen. */
  isPeeking?: boolean;
  /** Right-click offers the item's listed moves. */
  onMoveToZone?: (id: string, zone: DockZone) => void;
  /** Right-click's left-rail move, for the items that list it. */
  onMoveToLeftRail?: (id: string) => void;
  /** 1-based digit position, revealed while the chord modifier is held. */
  orderNumber?: number | null;
  showOrderNumber?: boolean;
  /**
   * Which side of the icon the hover tooltip opens toward: `left` for the
   * vertical rail on the shell's right edge, `top` for the horizontal rail
   * under the shell's bottom edge.
   */
  tooltipSide?: "left" | "top";
}

export function DockContextRailItem({
  item,
  isActive,
  onSelect,
  buttonRef,
  onHover,
  onLeaveHover,
  suppressHover = false,
  isPeeking = false,
  onMoveToZone,
  onMoveToLeftRail,
  orderNumber = null,
  showOrderNumber = false,
  tooltipSide = "left",
}: DockContextRailItemProps) {
  const displayBadgeCount =
    item.badge != null && item.badge.count > 0
      ? formatRailBadgeCount(item.badge.count)
      : null;

  // The icon button is its own drag activator (reference pattern): the
  // MouseSensor's 8px activation distance keeps a plain click from starting a
  // drag, so click-to-toggle survives reordering being enabled.
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: item.id });

  // The hover rules ride beside dnd-kit's own listeners (a drag starts from
  // pointerdown, so the two do not compete); a dragging icon never asks for a
  // preview, and the rail's drag start cancels whatever is pending.
  const handlePointerEnter = (event: ReactPointerEvent<HTMLButtonElement>) => {
    if (isDragging || suppressHover) return;
    onHover?.(item.id, event.pointerType);
  };
  const handlePointerLeave = () => {
    if (isDragging || suppressHover) return;
    onLeaveHover?.();
  };

  return (
    <ContextMenu>
      <ContextMenuTrigger render={<div />}>
        <Tooltip
          delayDuration={RAIL_TOOLTIP_DELAY_MS}
          onOpenChange={(nextOpen, details) => {
            // The card floats into the tooltip's own space: once a surface is
            // previewed, its icon says so tonally instead of in two labels.
            if (nextOpen && isPeeking) details.cancel();
          }}
        >
          <TooltipTrigger asChild>
            <button
              ref={(el) => {
                setNodeRef(el);
                buttonRef?.(el);
              }}
              type="button"
              style={{
                transform: CSS.Translate.toString(transform),
                transition,
              }}
              {...attributes}
              {...listeners}
              // After the spreads: dnd-kit's attributes carry their own
              // `aria-pressed` (drag state); the rail's pressed-ness is panel
              // activity, and the panel label is the accessible name.
              className={`ttyd-context-rail__item${
                isActive ? " ttyd-context-rail__item--active" : ""
              }${isPeeking ? " ttyd-context-rail__item--peeking" : ""}${
                isDragging ? " ttyd-context-rail__item--dragging" : ""
              }`}
              data-rail-peeking={isPeeking ? item.id : undefined}
              aria-label={item.badge?.ariaLabel ?? item.label}
              aria-pressed={isActive}
              onPointerEnter={handlePointerEnter}
              onPointerLeave={handlePointerLeave}
              onClick={() => onSelect(item.id)}
            >
              {item.icon}
              {showOrderNumber && orderNumber != null ? (
                <span aria-hidden="true" className="ttyd-context-rail__number">
                  {orderNumber === 10 ? "0" : orderNumber}
                </span>
              ) : displayBadgeCount ? (
                <span aria-hidden="true" className="ttyd-context-rail__badge">
                  {displayBadgeCount}
                </span>
              ) : null}
            </button>
          </TooltipTrigger>
          {/* The card floats into the tooltip's own space: while a surface is
              previewed the icon carries the hint tonally and the card says
              what the tooltip would. */}
          {!isPeeking && (
            <TooltipContent side={tooltipSide} sideOffset={8}>
              <div className="flex flex-col gap-0.5">
                <span>{item.label}</span>
                {item.description ? (
                  <span className="typography-micro text-muted-foreground">
                    {item.description}
                  </span>
                ) : null}
                {item.badge?.description ? (
                  <span className="typography-micro text-muted-foreground">
                    {item.badge.description}
                  </span>
                ) : null}
              </div>
            </TooltipContent>
          )}
        </Tooltip>
      </ContextMenuTrigger>
      <ContextMenuContent>
        {item.moveDestinations?.length ? (
          <DockRailMoveMenuItems
            item={item}
            onMoveToZone={onMoveToZone}
            onMoveToLeftRail={onMoveToLeftRail}
          />
        ) : null}
      </ContextMenuContent>
    </ContextMenu>
  );
}

export interface DockContextRailProps {
  /** The visible surfaces in the user's saved order. */
  items: ReadonlyArray<DockRailItemDescriptor>;
  /** The surfaces lit in the caller's zone state (one or several open zones). */
  litIds: ReadonlySet<string>;
  /**
   * Activating an icon. The caller decides what a toggle means (close the
   * open zone on its surface, otherwise activate and open it).
   */
  onToggle: (id: string) => void;
  /** A rail drag settled on another icon: reorder (ids are the rail's). */
  onReorderItem?: (activeId: string, overId: string) => void;
  /**
   * The drag-out seam. An icon drag starts: the caller may begin its zone
   * move gesture — called with the surface and the rail edge the drag
   * crosses (the strip's left edge in the vertical rail, its top edge in
   * the narrow horizontal one).
   */
  onZoneDragStart?: (
    item: { id: string; label: string },
    railEdge: number,
  ) => void;
  /**
   * The dnd-kit drag ended: true when the caller's gesture consumed the drop
   * (a zone move) and the rail must not also reorder.
   */
  onZoneDragEnd?: () => boolean;
  /** The dnd-kit drag cancelled: the caller drops its gesture. */
  onZoneDragCancel?: () => void;
  // (Hover intents are suppressed rail-wide while any drag is in flight.)
  /** Menu form of the drag-out gesture, per surface. */
  onMoveToZone?: (id: string, zone: DockZone) => void;
  /** The left-rail move, for the items that list it as a destination. */
  onMoveToLeftRail?: (id: string) => void;
  /** The rail's foot (the caller's configure affordance). */
  footer?: ReactNode;
  /** Reveal each icon's digit position (while Ctrl/Cmd is held). */
  showOrderNumbers?: boolean;
  /** The pointer rested on an icon: ask for that surface's hover preview. */
  onHoverItem?: (id: string, pointerType: string) => void;
  /** The pointer left the rail: end the pending or live preview. */
  onLeaveItems?: () => void;
  /** The surface whose preview card is on screen; its icon shows it. */
  peekedId?: string | null;
  /**
   * Narrow viewport mode (the shell's `narrow` layout): the rail runs
   * horizontally along the shell's bottom edge instead of vertically along
   * its right edge — items flow in a row, Left/Right arrows navigate, the
   * tooltips open upward, and a drag past the strip's top edge is the
   * zone-move gesture.
   */
  narrow?: boolean;
  /**
   * The rest of the caller's right column, rendered beside the strip: the
   * docked right zone and its hover-preview card. They live here so the rail
   * and the panel next to it read as one surface — `.ttyd-context-column`
   * fuses the edge they share. The rail neither reads nor drives what they
   * render: it only holds the same column.
   */
  children?: ReactNode;
}

/**
 * The shell's right column: the icon strip plus whatever the caller docks
 * beside it (its `children`). The strip is 44px and never scrolls. In the
 * narrow viewport mode the same strip lies along the shell's bottom edge
 * as a 44px-tall floor, items flowing left to right.
 */
export function DockContextRail({
  items,
  litIds,
  onToggle,
  onReorderItem,
  onZoneDragStart,
  onZoneDragEnd,
  onZoneDragCancel,
  onMoveToZone,
  onMoveToLeftRail,
  footer,
  showOrderNumbers = false,
  onHoverItem,
  onLeaveItems,
  peekedId = null,
  narrow = false,
  children,
}: DockContextRailProps) {
  const strings = useUiKitStrings();
  const iconsRef = useRef<(HTMLButtonElement | null)[]>([]);
  // A drag lives from DndContext's onDragStart to its end/cancel; while it
  // does, hovering other icons starts no preview.
  const [dragInFlight, setDragInFlight] = useState(false);

  // Arrow-key navigation following the rail's flow, as on the caller's left
  // activity bar: down/up in the vertical rail, right/left in the narrow
  // horizontal one — both wrap at the ends.
  const handleKeyDown = useCallback(
    (e: KeyboardEvent<HTMLDivElement>) => {
      const len = items.length;
      if (len === 0) return;

      const focused = document.activeElement;
      const idx = iconsRef.current.indexOf(focused as HTMLButtonElement);

      const forward = narrow ? "ArrowRight" : "ArrowDown";
      const backward = narrow ? "ArrowLeft" : "ArrowUp";
      if (e.key === forward) {
        e.preventDefault();
        iconsRef.current[(idx + 1) % len]?.focus();
      } else if (e.key === backward) {
        e.preventDefault();
        iconsRef.current[(idx - 1 + len) % len]?.focus();
      }
    },
    [items.length, narrow],
  );

  // Drag sensors and activation thresholds ported from the reference rail so
  // drag-vs-click behaves identically: mouse drags need 8px of movement,
  // touch needs a 200ms hold with 6px of tolerance.
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 8 } }),
    useSensor(TouchSensor, {
      activationConstraint: { delay: 200, tolerance: 6 },
    }),
  );

  const handleDragEnd = useCallback(
    (event: DragEndEvent) => {
      setDragInFlight(false);
      // A drag that left the rail was the caller's zone move: the gesture
      // already dropped the surface, and the rail must not also reorder.
      if (onZoneDragEnd?.()) {
        return;
      }
      const { active, over } = event;
      if (!over || active.id === over.id || !onReorderItem) return;
      onReorderItem(String(active.id), String(over.id));
    },
    [onReorderItem, onZoneDragEnd],
  );

  // An icon dragged out of the rail toward the workspace is the caller's zone
  // move, decided at drag start with the strip's inner edge as the boundary:
  // its left edge in the vertical rail, its top edge in the narrow horizontal
  // one.
  const railRef = useRef<HTMLElement | null>(null);
  const handleDragStart = useCallback(
    (event: DragStartEvent) => {
      setDragInFlight(true);
      // A drag is an intention to move a surface, not to look at one: the
      // preview yields to it (and its dwell timer, if it had not landed).
      onLeaveItems?.();
      const item = items.find((entry) => entry.id === event.active.id);
      const rect = railRef.current?.getBoundingClientRect();
      const railEdge = narrow ? rect?.top : rect?.left;
      if (!item || railEdge === undefined) return;
      onZoneDragStart?.({ id: item.id, label: item.label }, railEdge);
    },
    [items, onLeaveItems, onZoneDragStart, narrow],
  );
  const handleDragCancel = useCallback(
    (_event: DragCancelEvent) => {
      setDragInFlight(false);
      onZoneDragCancel?.();
    },
    [onZoneDragCancel],
  );
  useEffect(() => () => onZoneDragCancel?.(), [onZoneDragCancel]);

  return (
    <div className="ttyd-context-column">
      {/* The caller's docked right zone and preview card, first: the fused
          edge is the rail's left one, and the strip stays out of their way. */}
      {children}
      <nav
        ref={railRef}
        className={`ttyd-context-rail${
          narrow ? " ttyd-context-rail--narrow" : ""
        }`}
        aria-label={strings.dock.railLabel}
        // Belt for the braces: an icon that unmounts or reorders mid-hover
        // never fires its own pointerleave.
        onPointerLeave={onLeaveItems}
      >
        <div className="ttyd-context-rail__content">
          <div
            className="ttyd-context-rail__items"
            role="toolbar"
            aria-orientation={narrow ? "horizontal" : "vertical"}
            onKeyDown={handleKeyDown}
          >
            <DndContext
              sensors={sensors}
              collisionDetection={closestCenter}
              onDragStart={handleDragStart}
              onDragCancel={handleDragCancel}
              onDragEnd={handleDragEnd}
            >
              <SortableContext
                items={items.map((item) => item.id)}
                strategy={
                  narrow
                    ? horizontalListSortingStrategy
                    : verticalListSortingStrategy
                }
              >
                {items.map((item, i) => (
                  <DockContextRailItem
                    key={item.id}
                    item={item}
                    isActive={litIds.has(item.id)}
                    onSelect={onToggle}
                    buttonRef={(el) => {
                      iconsRef.current[i] = el;
                    }}
                    onHover={onHoverItem}
                    onLeaveHover={onLeaveItems}
                    suppressHover={dragInFlight}
                    isPeeking={peekedId === item.id}
                    onMoveToZone={onMoveToZone}
                    onMoveToLeftRail={onMoveToLeftRail}
                    orderNumber={i + 1}
                    showOrderNumber={showOrderNumbers}
                    tooltipSide={narrow ? "top" : "left"}
                  />
                ))}
              </SortableContext>
            </DndContext>
          </div>
          <div className="ttyd-context-rail__foot">{footer}</div>
        </div>
      </nav>
    </div>
  );
}
