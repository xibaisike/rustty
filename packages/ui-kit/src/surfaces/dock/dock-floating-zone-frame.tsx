// derived from: ttyx/packages/app/src/dock/components/zone/ContextPanel.tsx @ 15aff70
// Adaptations: the floating presentation split out of dock-zone-frame.tsx. The
// caller owns the rect, the maximized/minimized/name state, and what the embed
// action does; the card owns the move and resize gestures, the in-place
// rename, and the window controls (kit-authored over the ported frame grammar).
// provenance: extract-dock-layout-into-ui-kit (openspec)
import {
  type CSSProperties,
  type ReactElement,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { useUiKitStrings } from "../../i18n";
import { cn } from "../../lib/utils";
import type { DockZoneFrameProps } from "./dock-zone-frame";
import {
  closeDockZoneOnEscape,
  type DockFloatingRect,
  ZONE_MIN_HEIGHT,
  ZONE_MIN_WIDTH,
} from "./dock-zone-frame-shared";
import {
  useZoneRename,
  ZoneHeaderActions,
  ZoneHeaderTitle,
} from "./dock-zone-header";
import { useMinimizeFlight } from "./use-minimize-flight";

type FloatingZoneFrameSharedProps = Pick<
  DockZoneFrameProps,
  | "open"
  | "expanded"
  | "ariaLabel"
  | "title"
  | "tabs"
  | "children"
  | "onClose"
  | "onToggleExpanded"
  | "onEmbedToCenter"
  | "onBodyMount"
  | "onHeaderSlotMount"
  | "floatingRect"
  | "minimized"
  | "name"
  | "onMinimize"
  | "onRectCommit"
  | "onRenameCommit"
>;

export type DockFloatingZoneFrameProps = FloatingZoneFrameSharedProps & {
  /**
   * The host the card reports at `data-context-zone`. A floating presentation
   * can carry a docked zone's identity or the dock's separate `float` zone.
   */
  zone: string;
};

const FLOATING_DEFAULT_RECT: DockFloatingRect = {
  x: 80,
  y: 80,
  width: 420,
  height: 360,
};

/** The CSS base layer of `.ttyd-zone--floating`. */
const FLOATING_Z_BASE = 50;

/** The highest stacking order any floating card has claimed so far. Cards
 * start on the CSS base layer; an interaction lifts one above the rest. */
const topFloatingZIndex = (): number => {
  if (typeof document === "undefined") return FLOATING_Z_BASE;
  let top = FLOATING_Z_BASE;
  for (const card of document.querySelectorAll<HTMLElement>(
    "[data-floating-zone]",
  )) {
    const zIndex = Number.parseInt(card.style.zIndex, 10);
    if (Number.isFinite(zIndex) && zIndex > top) top = zIndex;
  }
  return top;
};

/** Keep a dragged card inside the viewport. A card larger than the viewport
 * pins to the top-left corner instead of going negative. */
const clampFloatingPosition = (
  rect: DockFloatingRect,
  x: number,
  y: number,
): DockFloatingRect => {
  const viewportWidth = typeof window === "undefined" ? 0 : window.innerWidth;
  const viewportHeight = typeof window === "undefined" ? 0 : window.innerHeight;
  return {
    ...rect,
    x: Math.round(
      Math.min(Math.max(x, 0), Math.max(0, viewportWidth - rect.width)),
    ),
    y: Math.round(
      Math.min(Math.max(y, 0), Math.max(0, viewportHeight - rect.height)),
    ),
  };
};

/** The eight grips a floating card resizes from. */
type FloatingResizeDirection =
  | "n"
  | "s"
  | "e"
  | "w"
  | "ne"
  | "nw"
  | "se"
  | "sw";

const FLOATING_RESIZE_DIRECTIONS: readonly FloatingResizeDirection[] = [
  "n",
  "s",
  "e",
  "w",
  "ne",
  "nw",
  "se",
  "sw",
];

const FLOATING_RESIZE_CURSORS: Record<FloatingResizeDirection, string> = {
  n: "ns-resize",
  s: "ns-resize",
  e: "ew-resize",
  w: "ew-resize",
  ne: "nesw-resize",
  sw: "nesw-resize",
  nw: "nwse-resize",
  se: "nwse-resize",
};

/**
 * A resize drag: the edges the direction names follow the pointer, the
 * opposite edges stay put. The card keeps the docked zone minimum and never
 * grows past the viewport edge it is dragged toward.
 */
const resizedFloatingRect = (
  start: DockFloatingRect,
  direction: FloatingResizeDirection,
  dx: number,
  dy: number,
): DockFloatingRect => {
  const viewportWidth = typeof window === "undefined" ? 0 : window.innerWidth;
  const viewportHeight = typeof window === "undefined" ? 0 : window.innerHeight;
  const startRight = start.x + Math.max(start.width, ZONE_MIN_WIDTH);
  const startBottom = start.y + Math.max(start.height, ZONE_MIN_HEIGHT);
  let left = start.x;
  let top = start.y;
  let right = startRight;
  let bottom = startBottom;

  if (direction.includes("w")) {
    left = Math.min(Math.max(start.x + dx, 0), startRight - ZONE_MIN_WIDTH);
  } else if (direction.includes("e")) {
    right = Math.max(
      Math.min(startRight + dx, viewportWidth),
      left + ZONE_MIN_WIDTH,
    );
  }
  if (direction.includes("n")) {
    top = Math.min(Math.max(start.y + dy, 0), startBottom - ZONE_MIN_HEIGHT);
  } else if (direction.includes("s")) {
    bottom = Math.max(
      Math.min(startBottom + dy, viewportHeight),
      top + ZONE_MIN_HEIGHT,
    );
  }

  return {
    x: Math.round(left),
    y: Math.round(top),
    width: Math.round(right - left),
    height: Math.round(bottom - top),
  };
};

/**
 * The floating presentation of a dock zone: a fixed-position card whose
 * viewport rect, maximized/minimized flags, and name the caller owns. The card
 * owns the move gesture, the eight resize grips, the in-place rename editor,
 * the window controls (embed in center, minimize, maximize, close), and Escape
 * closing (a rename draft takes Escape first; a minimized card is inert).
 * Closing unmounts it — there is no docked chrome to animate into.
 */
export function DockFloatingZoneFrame({
  zone,
  open: isOpen,
  expanded: isExpanded,
  ariaLabel,
  title,
  tabs,
  children,
  onClose,
  onToggleExpanded,
  onEmbedToCenter,
  onBodyMount,
  onHeaderSlotMount,
  floatingRect,
  minimized = false,
  name,
  onMinimize,
  onRectCommit,
  onRenameCommit,
}: DockFloatingZoneFrameProps): ReactElement | null {
  const rect = floatingRect ?? FLOATING_DEFAULT_RECT;
  const rename = useZoneRename({ name, onRenameCommit });
  const canMove = onRectCommit !== undefined && !isExpanded && !minimized;
  const canResize = onRectCommit !== undefined && !isExpanded && !minimized;

  const strings = useUiKitStrings();
  const panelRef = useRef<HTMLElement | null>(null);

  // The minimize gesture: a ghost of the card flies into the bottom bar's
  // pill while the card itself fades out underneath.
  const { cardRef: minimizeCardRef, begin: beginMinimizeFlight } =
    useMinimizeFlight(zone, minimized);
  const handleMinimize = useCallback(() => {
    beginMinimizeFlight();
    onMinimize?.();
  }, [beginMinimizeFlight, onMinimize]);

  // Stacking follows the last interaction: whichever floating card the user
  // clicked into or focused sits above its peers, regardless of mount order.
  const [raisedZIndex, setRaisedZIndex] = useState<number | null>(null);
  const raiseFloatingZone = useCallback(() => {
    setRaisedZIndex((current) => {
      const top = topFloatingZIndex();
      // Already the top card (or a child moving focus inside it): keep the
      // order stable and let the counter only grow on real hand-offs.
      return current !== null && current >= top ? current : top + 1;
    });
  }, []);

  // Take focus when the card opens, and again when it returns from the
  // minimized bar.
  const wasOpenRef = useRef(false);
  useEffect(() => {
    const shouldFocus = isOpen && !minimized;
    if (!shouldFocus) {
      wasOpenRef.current = false;
      return;
    }
    if (wasOpenRef.current) return;
    wasOpenRef.current = true;
    const frame = window.requestAnimationFrame(() => {
      panelRef.current?.focus({ preventScroll: true });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [isOpen, minimized]);

  // --- In-place rename ----------------------------------------------------
  // (state machine in the shared header module)

  // --- Drag move ----------------------------------------------------------
  const [isMoving, setIsMoving] = useState(false);
  const movePointerRef = useRef({ x: 0, y: 0 });
  const moveStartRectRef = useRef(rect);
  const movingRectRef = useRef<DockFloatingRect | null>(null);
  const activeMovePointerIDRef = useRef<number | null>(null);

  const finishMove = useCallback(() => {
    activeMovePointerIDRef.current = null;
    const start = moveStartRectRef.current;
    const next = movingRectRef.current;
    movingRectRef.current = null;
    setIsMoving(false);
    // A click or double-click on the header settles where it began: nothing
    // for the caller to store.
    if (!next || (next.x === start.x && next.y === start.y)) return;
    onRectCommit?.(next);
  }, [onRectCommit]);

  const handleHeaderPointerDown = useCallback(
    (event: ReactPointerEvent<HTMLElement>) => {
      if (!canMove || event.button !== 0) return;
      // The header's own controls (and the caller's toolbar) keep their
      // pointer gestures; only the bare title bar drags the card.
      const target = event.target instanceof Element ? event.target : null;
      if (target?.closest("button, input, [data-zone-no-drag]")) return;
      activeMovePointerIDRef.current = event.pointerId;
      movePointerRef.current = { x: event.clientX, y: event.clientY };
      moveStartRectRef.current = rect;
      movingRectRef.current = rect;
      setIsMoving(true);
      event.preventDefault();
    },
    [canMove, rect],
  );

  // Double-click on the bare title bar toggles maximize, like a native
  // window; the header's own controls keep their gestures.
  const handleHeaderDoubleClick = useCallback(
    (event: ReactMouseEvent<HTMLElement>) => {
      const target = event.target instanceof Element ? event.target : null;
      if (target?.closest("button, input, [data-zone-no-drag]")) return;
      onToggleExpanded();
    },
    [onToggleExpanded],
  );

  // Window-level listeners, like the docked resize: pointer capture on a
  // moving element is unreliable once the pointer leaves it.
  useEffect(() => {
    if (!isMoving) return;

    const isActive = (event: PointerEvent) =>
      activeMovePointerIDRef.current === event.pointerId;

    const handleMove = (event: PointerEvent) => {
      if (!isActive(event)) return;
      const start = moveStartRectRef.current;
      const next = clampFloatingPosition(
        start,
        start.x + (event.clientX - movePointerRef.current.x),
        start.y + (event.clientY - movePointerRef.current.y),
      );
      movingRectRef.current = next;
      const panel = panelRef.current;
      if (!panel) return;
      // Position writes are cheap and fixed-position; the card tracks the
      // pointer 1:1 rather than deferring to the release.
      panel.style.left = `${next.x}px`;
      panel.style.top = `${next.y}px`;
    };

    const handleUp = (event: PointerEvent) => {
      if (!isActive(event)) return;
      finishMove();
    };

    const handleWindowBlur = () => {
      if (activeMovePointerIDRef.current === null) return;
      finishMove();
    };

    window.addEventListener("pointermove", handleMove);
    window.addEventListener("pointerup", handleUp);
    window.addEventListener("pointercancel", handleUp);
    window.addEventListener("blur", handleWindowBlur);
    return () => {
      window.removeEventListener("pointermove", handleMove);
      window.removeEventListener("pointerup", handleUp);
      window.removeEventListener("pointercancel", handleUp);
      window.removeEventListener("blur", handleWindowBlur);
    };
  }, [finishMove, isMoving]);

  // --- Resize -------------------------------------------------------------
  const [isFloatingResizing, setIsFloatingResizing] = useState(false);
  const resizeDirectionRef = useRef<FloatingResizeDirection | null>(null);
  const resizePointerRef = useRef({ x: 0, y: 0 });
  const resizeStartRectRef = useRef(rect);
  const resizingRectRef = useRef<DockFloatingRect | null>(null);
  const activeFloatingResizePointerIDRef = useRef<number | null>(null);

  const finishFloatingResize = useCallback(() => {
    activeFloatingResizePointerIDRef.current = null;
    resizeDirectionRef.current = null;
    const start = resizeStartRectRef.current;
    const next = resizingRectRef.current;
    resizingRectRef.current = null;
    setIsFloatingResizing(false);
    document.documentElement.style.cursor = "";
    if (
      !next ||
      (next.x === start.x &&
        next.y === start.y &&
        next.width === start.width &&
        next.height === start.height)
    ) {
      return;
    }
    onRectCommit?.(next);
  }, [onRectCommit]);

  const handleResizePointerDown = useCallback(
    (
      event: ReactPointerEvent<HTMLElement>,
      direction: FloatingResizeDirection,
    ) => {
      if (!canResize || event.button !== 0) return;
      resizeDirectionRef.current = direction;
      resizePointerRef.current = { x: event.clientX, y: event.clientY };
      resizeStartRectRef.current = rect;
      resizingRectRef.current = rect;
      setIsFloatingResizing(true);
      activeFloatingResizePointerIDRef.current = event.pointerId;
      // The pointer may leave the thin grip; the window keeps the cursor.
      document.documentElement.style.cursor =
        FLOATING_RESIZE_CURSORS[direction];
      event.preventDefault();
      event.stopPropagation();
    },
    [canResize, rect],
  );

  useEffect(() => {
    if (!isFloatingResizing) return;

    const isActive = (event: PointerEvent) =>
      activeFloatingResizePointerIDRef.current === event.pointerId;

    const handleMove = (event: PointerEvent) => {
      if (!isActive(event) || resizeDirectionRef.current === null) return;
      const next = resizedFloatingRect(
        resizeStartRectRef.current,
        resizeDirectionRef.current,
        event.clientX - resizePointerRef.current.x,
        event.clientY - resizePointerRef.current.y,
      );
      resizingRectRef.current = next;
      const panel = panelRef.current;
      if (!panel) return;
      // The card tracks the pointer 1:1; reflowing the body per frame is the
      // cost of a live resize, and only the release reaches the caller.
      panel.style.left = `${next.x}px`;
      panel.style.top = `${next.y}px`;
      panel.style.width = `${next.width}px`;
      panel.style.height = `${next.height}px`;
    };

    const handleUp = (event: PointerEvent) => {
      if (!isActive(event)) return;
      finishFloatingResize();
    };

    const handleWindowBlur = () => {
      if (activeFloatingResizePointerIDRef.current === null) return;
      finishFloatingResize();
    };

    window.addEventListener("pointermove", handleMove);
    window.addEventListener("pointerup", handleUp);
    window.addEventListener("pointercancel", handleUp);
    window.addEventListener("blur", handleWindowBlur);
    return () => {
      window.removeEventListener("pointermove", handleMove);
      window.removeEventListener("pointerup", handleUp);
      window.removeEventListener("pointercancel", handleUp);
      window.removeEventListener("blur", handleWindowBlur);
      document.documentElement.style.cursor = "";
    };
  }, [finishFloatingResize, isFloatingResizing]);

  const handlePanelKeyDownCapture = useCallback(
    (event: ReactKeyboardEvent<HTMLElement>) => {
      // While renaming, Escape belongs to the editor: it cancels the draft
      // and must not also close the card. An IME composition keeps its
      // Escape for dismissing the candidate window.
      if (rename.isRenaming) {
        const native = event.nativeEvent as globalThis.KeyboardEvent & {
          isComposing?: boolean;
        };
        if (
          event.key === "Escape" &&
          native.isComposing !== true &&
          native.keyCode !== 229
        ) {
          event.preventDefault();
          event.stopPropagation();
          rename.cancelRename();
        }
        return;
      }
      if (minimized) return;
      closeDockZoneOnEscape(event, isOpen, onClose);
    },
    [isOpen, minimized, onClose, rename.cancelRename, rename.isRenaming],
  );

  // A floating card has no chrome to close into: closing it unmounts it.
  if (!isOpen) return null;

  // The card's box is its controlled rect; maximized, `inset` from the CSS
  // class decides it instead. The interaction order overrides the CSS base
  // layer (50) so the last card the user touched paints on top.
  const panelStyle: CSSProperties = {
    ...(isExpanded
      ? {}
      : {
          left: `${rect.x}px`,
          top: `${rect.y}px`,
          width: `${rect.width}px`,
          height: `${rect.height}px`,
        }),
    ...(raisedZIndex === null ? {} : { zIndex: raisedZIndex }),
  };

  return (
    <aside
      ref={panelRef}
      data-context-zone={zone}
      data-floating-zone=""
      data-floating-minimized={minimized ? "true" : undefined}
      aria-label={ariaLabel}
      aria-hidden={minimized ? true : undefined}
      inert={minimized ? true : undefined}
      tabIndex={-1}
      className={cn(
        "ttyd-zone ttyd-zone--floating",
        isExpanded && "ttyd-zone--floating-maximized",
        minimized && "ttyd-zone--floating-minimized",
        isMoving && "ttyd-zone--floating-moving",
        isFloatingResizing && "ttyd-zone--floating-resizing",
      )}
      onKeyDownCapture={handlePanelKeyDownCapture}
      // Any press on the card (even a non-focusable part) and any focus
      // entering it lift the card above the other floating cards.
      onPointerDownCapture={raiseFloatingZone}
      onFocusCapture={raiseFloatingZone}
      style={panelStyle}
    >
      <div
        ref={minimizeCardRef}
        data-zone-card=""
        className="ttyd-zone__card oc-glass-floating"
      >
        <header
          className={cn(
            "ttyd-zone__header",
            "ttyd-zone__header--floating",
            canMove && "ttyd-zone__header--movable",
          )}
          onPointerDown={handleHeaderPointerDown}
          onDoubleClick={handleHeaderDoubleClick}
        >
          <ZoneHeaderTitle title={title} name={name} rename={rename} />
          {/* The active surface's own toolbar lands here. Its controls opt
              out of the drag individually (`button`, `input`,
              `[data-zone-no-drag]`); the empty slot stays part of the drag
              handle. */}
          <div ref={onHeaderSlotMount} className="ttyd-zone__toolbar" />
          <ZoneHeaderActions
            isExpanded={isExpanded}
            onEmbedToCenter={onEmbedToCenter}
            onMinimize={onMinimize ? handleMinimize : undefined}
            onToggleExpanded={onToggleExpanded}
            onClose={onClose}
            expandLabels={{
              expand: strings.dock.maximizePanel,
              expanded: strings.dock.restorePanel,
            }}
            noDrag
          />
        </header>
        <div className="ttyd-zone__tabs-slot" data-zone-tabs-slot="">
          {tabs}
        </div>
        <div ref={onBodyMount} className="ttyd-zone__body">
          {children}
        </div>
      </div>
      {canResize
        ? FLOATING_RESIZE_DIRECTIONS.map((direction) => (
            <div
              key={direction}
              data-resize-handle={direction}
              className={`ttyd-zone__resize-handle ttyd-zone__resize-handle--${direction}`}
              role="separator"
              aria-orientation={
                direction === "n" || direction === "s"
                  ? "horizontal"
                  : direction === "e" || direction === "w"
                    ? "vertical"
                    : undefined
              }
              aria-label={strings.dock.resizePanel}
              onPointerDown={(event) =>
                handleResizePointerDown(event, direction)
              }
            />
          ))
        : null}
    </aside>
  );
}
