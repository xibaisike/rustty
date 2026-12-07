// derived from: ttyx/packages/app/src/dock/components/zone/ContextPanel.tsx @ 15aff70
// and ttyx/packages/app/src/dock/zone/zoneEscape.ts @ 15aff70
// Adaptations: store reads become controlled props (design D1 of
// extract-dock-layout-into-ui-kit); the committed size, the registry mount
// points, and the settle notice leave through callbacks; header actions run
// through the kit Icon and i18n seams; Escape closing is the frame's own
// behavior (surface-zones: Escape closes the focused zone). The floating
// presentation moved to `DockFloatingZoneFrame`; this module keeps the docked one
// and the public entry that picks between them.
// provenance: extract-dock-layout-into-ui-kit (openspec)
import {
  type CSSProperties,
  type ReactElement,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { useUiKitStrings } from "../../i18n";
import {
  beginLayoutAnimation,
  cancelWhenLayoutSettled,
  LAYOUT_ANIMATION_EASING,
  LAYOUT_ANIMATION_MS,
  runWhenLayoutSettled,
} from "../../lib/layout-animation";
import { DockFloatingZoneFrame } from "./dock-floating-zone-frame";
import {
  closeDockZoneOnEscape,
  type DockFloatingRect,
  ZONE_DEFAULT_HEIGHT,
  ZONE_DEFAULT_WIDTH,
  ZONE_MIN_HEIGHT,
  ZONE_MIN_WIDTH,
} from "./dock-zone-frame-shared";
import { ZoneHeaderActions } from "./dock-zone-header";
import type { DockZone } from "./types";
import { useMinimizeFlight } from "./use-minimize-flight";
import { useOpenUntilSettled } from "./use-open-until-settled";

export {
  closeDockZoneOnEscape,
  type DockFloatingRect,
  ZONE_DEFAULT_HEIGHT,
  ZONE_DEFAULT_WIDTH,
  ZONE_MIN_HEIGHT,
  ZONE_MIN_WIDTH,
} from "./dock-zone-frame-shared";

/**
 * One zone around the work area (port of the app's `ContextPanel` zone frame).
 * The default `variant="docked"` takes a slice of the workspace row: its header
 * hosts the tab strip and carries the window controls; a resize handle faces
 * the work area, and the expand control overlays the zone without resizing the
 * work area. `variant="floating"` renders `DockFloatingZoneFrame`: a fixed-position
 * card with a move handle, eight resize grips, a header naming the surface, and
 * the same window controls plus rename; `expanded` is its maximized state. The
 * presentations are separate components, so switching a mounted frame between
 * them mounts the other card and its body afresh.
 *
 * Both presentations own the same window controls, in this order: rename (the
 * floating card's, when `name` and `onRenameCommit` are given), float from the
 * origin zone (docked, when `onFloat` is given) or embed in the center zone
 * (floating, when `onEmbedToCenter` is given), minimize (when `onMinimize` is
 * given), expand/maximize, and close. Renaming edits the floating card's
 * header title in place; a minimized zone collapses to nothing and goes inert
 * while its body stays mounted, and the caller restores it from the bottom
 * bar — a docked zone's pill names its origin zone (`zone`) unless the caller
 * labels it.
 *
 * Controlled: the frame owns the geometry, the gestures, and the animation
 * announcements; the caller owns the state. The size it shows is the size it
 * is given; a drag reports one size at a time through `onResizeCommit` (docked)
 * or one rect through `onRectCommit` (floating).
 */

// The work area (the caller's center) never gets narrower/shorter than this
// beside the zones.
const ZONE_WORK_AREA_MIN_WIDTH = 400;
const ZONE_WORK_AREA_MIN_HEIGHT = 200;
// During a resize drag the zone follows the pointer at most this often; the
// CSS size transition smooths each step and the final size applies on
// release — reflowing live content per frame is unavoidably janky.
const RESIZE_FOLLOW_INTERVAL_MS = 100;

type ZoneGeometry = {
  /** Side zones size by width; the bottom zone by height. */
  axis: "x" | "y";
  /** The CSS custom property carrying the zone's size. */
  sizeVariable: string;
  /** Total gutter the frame reserves around its card, on the sizing axis. */
  gutterSize: number;
};

const ZONE_GEOMETRY: Record<DockZone, ZoneGeometry> = {
  right: {
    axis: "x",
    sizeVariable: "--ttyd-zone-width",
    gutterSize: 0,
  },
  left: {
    axis: "x",
    sizeVariable: "--ttyd-zone-width",
    gutterSize: 4,
  },
  bottom: {
    axis: "y",
    sizeVariable: "--ttyd-zone-height",
    gutterSize: 8,
  },
};

const clampSize = (size: number, min: number): number => {
  if (!Number.isFinite(size)) return min;
  return Math.max(min, Math.round(size));
};

// Ceiling derived from the space the zone shares with the work area:
// everything except the work area's minimum, never below the zone minimum.
// Without a measured area there is no ceiling.
const maxSize = (
  available: number | null,
  zoneMin: number,
  workAreaMin: number,
): number => {
  if (available === null) return Number.POSITIVE_INFINITY;
  return Math.max(zoneMin, available - workAreaMin);
};

/** How the frame occupies the screen. `docked` (the default) takes a slice of
 * the workspace row; `floating` is a fixed-position card over the viewport. */
export type DockZoneFrameVariant = "docked" | "floating";

export interface DockZoneFrameProps {
  zone: DockZone;
  /** `docked` (default) or the floating variant. Docked-only geometry props
   * (`manualSize`, `otherSideReserved`, `workspaceRowRef`) are ignored when
   * floating. */
  variant?: DockZoneFrameVariant;
  /** A surface is active in this zone. */
  open: boolean;
  /** Docked: the zone floats over the work area, taking the whole row or
   * column. Floating: the card is maximized to the viewport. */
  expanded: boolean;
  /** The user-resolved size in px, or null for the zone default. */
  manualSize?: number | null;
  /** The width the other side zone holds, by the caller's state. */
  otherSideReserved?: number;
  /** The header's accessible label: `${title} zone` today. */
  ariaLabel: string;
  /** Floating only: the active surface's icon and label, rendered at the
   * header's start. Falls back to `name` when absent; the rename editor edits
   * this block. A docked zone leads with its tab strip instead. */
  title?: ReactNode;
  /** The host-level strip (the zone's tab row): the docked header leads with
   * it, and the floating card renders it below its header. Shown while open. */
  tabs?: ReactNode;
  /** The zone's visible content, rendered while open. */
  children?: ReactNode;
  /**
   * The row the frame measures against (side zones only). Falls back to the
   * frame's own `[data-workspace-row]` ancestor when absent — the row is the
   * one layout fact the zone reads that is not its own.
   */
  workspaceRowRef?: RefObject<HTMLElement | null>;
  onClose: () => void;
  onToggleExpanded: () => void;
  /** Docked only: the header's float action was pressed. The caller presents
   * the same surface as a floating card at this frame's `zone` (the origin),
   * typically by switching the variant and seeding `floatingRect`. Floating
   * frames ignore it. */
  onFloat?: () => void;
  /** Floating only: the header's embed action was pressed. The caller moves
   * the surface into the center host and unmounts the card. Docked frames
   * ignore it. */
  onEmbedToCenter?: () => void;
  /**
   * The size a resize drag settled on. During the drag the frame follows the
   * pointer by writing its own size variable every 100ms; only this callback
   * touches the caller's state, once, on release. A drag released below the
   * zone minimum is a close intent: `onClose` fires instead. Docked zones
   * only: a floating card's size comes from `floatingRect`.
   */
  onResizeCommit?: (size: number) => void;
  /**
   * A drag released where its last follow step already left the frame gives
   * nothing a further size change to observe; the frame emits here on the
   * frame after the release commit, so followers that suppressed live
   * measurements during the drag (terminals fitting) take one final one.
   */
  onResizeSettled?: () => void;
  /** Mount-point reports for portalled content (the caller's registry). */
  onBodyMount?: (element: HTMLDivElement | null) => void;
  onHeaderSlotMount?: (element: HTMLDivElement | null) => void;
  /**
   * Floating only: the card's viewport rect, controlled by the caller. A
   * header drag reports its settled position through `onRectCommit`; without
   * a `floatingRect` the frame starts at a fixed default.
   */
  floatingRect?: DockFloatingRect;
  /**
   * The zone is minimized into the caller's `DockFloatingBar`. A floating card
   * stays at its rect, faded and inert; a docked zone collapses to zero size.
   * Either way it stays mounted so its content keeps running, and the caller
   * owns the flag and restores it from the bar — a docked zone's item can be
   * `{ key: zone, zone }`, naming its pill after the zone.
   */
  minimized?: boolean;
  /** The plain-text name. It labels the header when `title` is absent, and is
   * the value the rename field edits. */
  name?: string;
  /** The minimize control was pressed. */
  onMinimize?: () => void;
  /**
   * Floating only: a header drag or a resize released on a new rect. The
   * frame moves and resizes itself live; only this callback touches the
   * caller's state, once, on release.
   */
  onRectCommit?: (rect: DockFloatingRect) => void;
  /** A rename was committed (Enter or blur) with a trimmed, changed value.
   * Escape cancels without calling this. */
  onRenameCommit?: (name: string) => void;
}

export function DockZoneFrame(props: DockZoneFrameProps): ReactElement | null {
  return props.variant === "floating" ? (
    <DockFloatingZoneFrame {...props} />
  ) : (
    <DockedZoneFrame {...props} />
  );
}

function DockedZoneFrame({
  zone,
  open: isOpen,
  expanded: isExpanded,
  manualSize = null,
  otherSideReserved = 0,
  ariaLabel,
  tabs,
  children,
  workspaceRowRef,
  onClose,
  onToggleExpanded,
  onFloat,
  onResizeCommit,
  onResizeSettled,
  onBodyMount,
  onHeaderSlotMount,
  minimized = false,
  onMinimize,
}: DockZoneFrameProps): ReactElement {
  const strings = useUiKitStrings();
  const isMinimized = minimized === true;
  // The minimize gesture: a ghost of the card flies into the bottom bar's
  // pill while the zone's seat collapses underneath.
  const { cardRef: minimizeCardRef, begin: beginMinimizeFlight } =
    useMinimizeFlight(zone, isMinimized);
  const handleMinimize = useCallback(() => {
    beginMinimizeFlight();
    onMinimize?.();
  }, [beginMinimizeFlight, onMinimize]);
  // Minimized, the zone takes no seat and its chrome goes inert, like a
  // closed zone — but `open` stays true, so its body keeps running.
  const isShown = isOpen && !isMinimized;
  const geometry = ZONE_GEOMETRY[zone];
  const isVertical = geometry.axis === "y";
  const zoneMin = isVertical ? ZONE_MIN_HEIGHT : ZONE_MIN_WIDTH;
  const workAreaMin = isVertical
    ? ZONE_WORK_AREA_MIN_HEIGHT
    : ZONE_WORK_AREA_MIN_WIDTH;
  const defaultSize = isVertical ? ZONE_DEFAULT_HEIGHT : ZONE_DEFAULT_WIDTH;

  const desiredSize = clampSize(manualSize ?? defaultSize, zoneMin);
  const clampToArea = useCallback(
    (next: number, available: number | null) =>
      Math.min(
        clampSize(next, zoneMin),
        maxSize(available, zoneMin, workAreaMin),
      ),
    [zoneMin, workAreaMin],
  );

  // The area the zone shares with the work area, as state only while it
  // decides something: the zone is expanded over it, or the ceiling binds
  // (the zone would leave the work area less than its minimum). Otherwise
  // it is null, so the many size changes that cannot matter do not
  // re-render the zone and everything in it. A side zone measures the whole
  // workspace row — which no zone animation moves — and takes off what the
  // other side holds by the caller's state, not by the DOM; the bottom zone
  // measures the dock column it sits beneath.
  const [measuredArea, setMeasuredArea] = useState<number | null>(null);
  const measuredAreaSizeRef = useRef<number | null>(null);
  const otherSideRef = useRef(otherSideReserved);
  otherSideRef.current = otherSideReserved;
  const areaDecidesRef = useRef<(measured: number) => boolean>(() => false);
  areaDecidesRef.current = (measured) =>
    isExpanded || measured - otherSideRef.current - workAreaMin < desiredSize;
  const applyAreaSize = useCallback(() => {
    const measured = measuredAreaSizeRef.current;
    setMeasuredArea(
      measured !== null && areaDecidesRef.current(measured) ? measured : null,
    );
  }, []);

  const panelRef = useRef<HTMLElement | null>(null);
  const rowOf = useCallback((): HTMLElement | null => {
    return (
      workspaceRowRef?.current ??
      panelRef.current?.closest<HTMLElement>("[data-workspace-row]") ??
      null
    );
  }, [workspaceRowRef]);

  useLayoutEffect(() => {
    const parent = isVertical ? panelRef.current?.parentElement : rowOf();
    if (!parent || typeof ResizeObserver === "undefined") {
      return;
    }

    const observer = new ResizeObserver(() => {
      const measured = isVertical ? parent.clientHeight : parent.clientWidth;
      measuredAreaSizeRef.current = measured ? Math.round(measured) : null;
      runWhenLayoutSettled(applyAreaSize);
    });
    observer.observe(parent);
    measuredAreaSizeRef.current =
      (isVertical ? parent.clientHeight : parent.clientWidth) || null;
    applyAreaSize();

    return () => {
      observer.disconnect();
      cancelWhenLayoutSettled(applyAreaSize);
    };
  }, [applyAreaSize, isVertical, rowOf]);

  // Expanding, a surface wanting another size, or the other side opening or
  // closing may make the area matter. Applied in this commit, not after the
  // animation: these change what the zone animates to.
  useLayoutEffect(() => {
    applyAreaSize();
  }, [applyAreaSize, desiredSize, isExpanded, otherSideReserved]);

  // What the zone shares with the work area: the row less the other side.
  const areaSize =
    measuredArea !== null ? measuredArea - otherSideReserved : null;
  // Expanded, the left zone covers the whole row; the right one covers the
  // work area beside the left zone; the bottom one covers its column.
  const expandedArea = zone === "left" ? measuredArea : areaSize;
  const size = clampToArea(desiredSize, areaSize);

  // Take focus when the zone opens (and again when it returns from the
  // caller's minimized bar), so Escape and keyboard navigation have a scope.
  const wasOpenRef = useRef(false);
  useEffect(() => {
    if (!isShown) {
      wasOpenRef.current = false;
      return;
    }
    if (wasOpenRef.current) return;
    wasOpenRef.current = true;
    const frame = window.requestAnimationFrame(() => {
      panelRef.current?.focus({ preventScroll: true });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [isShown]);

  // --- Deferred-follow resize ────────────────────────────────────────────
  const [isResizing, setIsResizing] = useState(false);
  const startPointerRef = useRef(0);
  const startSizeRef = useRef(size);
  const resizingSizeRef = useRef<number | null>(null);
  // The unclamped drag size: releasing below the zone minimum is a close
  // intent, even though the frame itself never shrinks past the minimum.
  const rawResizeSizeRef = useRef<number | null>(null);
  const activeResizePointerIDRef = useRef<number | null>(null);
  const resizeAvailableSizeRef = useRef<number | null>(null);
  const resizeFollowTimerRef = useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );

  const applyFollowSize = useCallback(() => {
    resizeFollowTimerRef.current = null;
    const panel = panelRef.current;
    const next = resizingSizeRef.current;
    if (!panel || next === null) {
      return;
    }
    panel.style.setProperty(geometry.sizeVariable, `${next}px`);
  }, [geometry.sizeVariable]);

  // The release tells the settle listeners directly, on the frame after
  // this commit: the release size is applied by then and the settle
  // animation the listeners wait for has begun.
  const settleNoticeFrameRef = useRef<number | null>(null);
  const cancelSettleNotice = useCallback(() => {
    if (settleNoticeFrameRef.current !== null) {
      window.cancelAnimationFrame(settleNoticeFrameRef.current);
      settleNoticeFrameRef.current = null;
    }
  }, []);
  const scheduleSettleNotice = useCallback(() => {
    cancelSettleNotice();
    settleNoticeFrameRef.current = window.requestAnimationFrame(() => {
      settleNoticeFrameRef.current = null;
      onResizeSettled?.();
    });
  }, [cancelSettleNotice, onResizeSettled]);

  useEffect(
    () => () => {
      if (resizeFollowTimerRef.current !== null) {
        clearTimeout(resizeFollowTimerRef.current);
      }
      cancelSettleNotice();
    },
    [cancelSettleNotice],
  );

  const clampSizeForDrag = useCallback(
    (nextSize: number) => {
      const available = resizeAvailableSizeRef.current;
      const clamped = clampToArea(nextSize, available);
      return available === null
        ? clamped
        : Math.min(clamped, Math.max(zoneMin, available));
    },
    [clampToArea, zoneMin],
  );

  const handleResizeStart = useCallback(
    (event: ReactPointerEvent) => {
      if (!isOpen || isExpanded) {
        return;
      }
      activeResizePointerIDRef.current = event.pointerId;
      // A drag before the last one's notice has landed: this drag ends later,
      // with a notice of its own.
      cancelSettleNotice();
      setIsResizing(true);
      startPointerRef.current = isVertical ? event.clientY : event.clientX;
      startSizeRef.current = size;
      resizingSizeRef.current = size;
      rawResizeSizeRef.current = size;
      // Measure once per drag; no layout reads happen during pointermove.
      // The same area the ceiling uses: the row less the other side.
      const available = isVertical
        ? panelRef.current?.parentElement?.clientHeight
        : (rowOf()?.clientWidth ?? 0) - otherSideRef.current;
      resizeAvailableSizeRef.current =
        available && available > 0 ? available : null;
      document.documentElement.style.cursor = isVertical
        ? "row-resize"
        : "col-resize";
      event.preventDefault();
    },
    [cancelSettleNotice, isExpanded, isOpen, isVertical, rowOf, size],
  );

  const finishResize = useCallback(() => {
    // Apply the final size once, letting the size transition carry the zone
    // to the release position.
    const finalSize = clampSizeForDrag(resizingSizeRef.current ?? size);
    const rawSize = rawResizeSizeRef.current;
    resizingSizeRef.current = null;
    rawResizeSizeRef.current = null;
    resizeAvailableSizeRef.current = null;
    if (resizeFollowTimerRef.current !== null) {
      clearTimeout(resizeFollowTimerRef.current);
      resizeFollowTimerRef.current = null;
    }
    document.documentElement.style.cursor = "";
    if (isOpen) {
      // A release below the zone minimum means the user dragged the panel
      // away: close it instead of committing the clamped size.
      if (rawSize !== null && rawSize < zoneMin) onClose();
      else onResizeCommit?.(finalSize);
    }
    setIsResizing(false);
    activeResizePointerIDRef.current = null;
    // Whether or not the release leaves a size for the observers to see, the
    // settle listeners fire once at the settle.
    scheduleSettleNotice();
  }, [
    clampSizeForDrag,
    isOpen,
    onClose,
    onResizeCommit,
    scheduleSettleNotice,
    size,
    zoneMin,
  ]);

  // Window-level drag listeners: tracking the pointer via the thin handle
  // and pointer capture is unreliable, so while resizing the whole window
  // tracks the pointer and any release/cancel/blur ends the drag.
  useEffect(() => {
    if (!isResizing) {
      return;
    }

    const handleMove = (event: PointerEvent) => {
      if (activeResizePointerIDRef.current !== event.pointerId) {
        return;
      }
      const pointer = isVertical ? event.clientY : event.clientX;
      // The zone grows away from its window edge, toward the work area.
      const towardWorkArea =
        zone === "left"
          ? pointer - startPointerRef.current
          : startPointerRef.current - pointer;
      const rawSize = startSizeRef.current + towardWorkArea;
      rawResizeSizeRef.current = rawSize;
      const nextSize = clampSizeForDrag(rawSize);
      if (resizingSizeRef.current === nextSize) {
        return;
      }
      resizingSizeRef.current = nextSize;
      if (resizeFollowTimerRef.current === null) {
        resizeFollowTimerRef.current = setTimeout(
          applyFollowSize,
          RESIZE_FOLLOW_INTERVAL_MS,
        );
      }
    };

    const handleUp = (event: PointerEvent) => {
      if (activeResizePointerIDRef.current !== event.pointerId) {
        return;
      }
      finishResize();
    };

    const handleWindowBlur = () => {
      finishResize();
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
  }, [
    applyFollowSize,
    clampSizeForDrag,
    finishResize,
    isResizing,
    isVertical,
    zone,
  ]);

  useEffect(() => {
    if (!isResizing) {
      resizingSizeRef.current = null;
      rawResizeSizeRef.current = null;
      document.documentElement.style.cursor = "";
    }
  }, [isResizing]);

  // What the user changed, as opposed to the zone following the window:
  // a toggle, expanding, another surface's or a dragged size. Only these
  // animate as an announced layout animation.
  const animationKey = `${isOpen}|${isExpanded}|${isMinimized}|${isOpen ? desiredSize : ""}`;
  const animationKeyRef = useRef(animationKey);
  useLayoutEffect(() => {
    if (animationKeyRef.current === animationKey) return;
    animationKeyRef.current = animationKey;
    beginLayoutAnimation(LAYOUT_ANIMATION_MS);
  }, [animationKey]);

  // A closing zone's content fades out and only then leaves the
  // accessibility tree. After the layout effect above, which begins the
  // animation.
  const contentShown = useOpenUntilSettled(isOpen);
  // Expanded, and through the collapse animation, the zone floats over the
  // work area while a spacer holds its docked size in the layout, so the
  // work area never changes size under it. A minimized zone takes no seat,
  // expanded or not.
  const overlaid = useOpenUntilSettled(isExpanded) && !isMinimized;
  const dockedSize = isShown ? `${size}px` : "0px";

  const expandedSize = expandedArea !== null ? `${expandedArea}px` : "100%";
  // px, not '100%': px↔% size changes do not interpolate, which would make
  // the expand/collapse snap instead of animating.
  const slotSize = !isShown
    ? "0px"
    : isExpanded
      ? expandedSize
      : `min(var(${geometry.sizeVariable}), 100%)`;

  const panelStyle: CSSProperties = {
    [geometry.sizeVariable]: isShown && isExpanded ? expandedSize : `${size}px`,
    ...(isVertical
      ? { height: slotSize, maxHeight: "100%" }
      : { width: slotSize, maxWidth: "100%" }),
    transitionDuration: `${LAYOUT_ANIMATION_MS}ms`,
    transitionTimingFunction: LAYOUT_ANIMATION_EASING,
  };

  // Less the gutters the frame reserves for the card. px in the expanded
  // state too: px↔% size changes cannot interpolate.
  const cardSize = overlaid
    ? "100%"
    : isExpanded
      ? expandedArea !== null
        ? `calc(${expandedArea}px - ${geometry.gutterSize}px)`
        : "100%"
      : `calc(var(${geometry.sizeVariable}) - ${geometry.gutterSize}px)`;

  const cardStyle: CSSProperties = {
    ...(isVertical ? { height: cardSize } : { width: cardSize }),
    transitionDuration: `${LAYOUT_ANIMATION_MS}ms`,
    transitionTimingFunction: LAYOUT_ANIMATION_EASING,
    // Overlaid, the card's size is its zone's own (100%): it tracks the
    // zone's animated size every frame, and a transition of its own would
    // only trail behind the zone it fills.
    ...(overlaid ? { transitionProperty: "opacity" } : {}),
  };

  const handlePanelKeyDownCapture = useCallback(
    (event: ReactKeyboardEvent<HTMLElement>) => {
      closeDockZoneOnEscape(event, isShown, onClose);
    },
    [isShown, onClose],
  );

  return (
    <>
      {overlaid ? (
        <div
          key="zone-spacer"
          aria-hidden="true"
          data-zone-spacer=""
          className={`ttyd-zone__spacer ttyd-zone__spacer--${zone}`}
          style={
            isVertical
              ? { height: dockedSize, maxHeight: "100%" }
              : { width: dockedSize, maxWidth: "100%" }
          }
        />
      ) : null}
      <aside
        key="zone-frame"
        ref={panelRef}
        data-context-zone={zone}
        // The docked frame's open marker; a floating card is not a docked
        // seat and carries `data-floating-zone` instead.
        data-context-panel-open={isOpen ? "true" : "false"}
        aria-label={ariaLabel}
        tabIndex={-1}
        className={`ttyd-zone ttyd-zone--${zone}${isExpanded ? " ttyd-zone--expanded" : ""}${overlaid ? " ttyd-zone--overlaid" : ""}${isVertical ? " ttyd-zone--vertical" : ""}`}
        onKeyDownCapture={handlePanelKeyDownCapture}
        style={panelStyle}
      >
        <div
          ref={minimizeCardRef}
          data-zone-card=""
          className={`ttyd-zone__card${!isShown ? " ttyd-zone__card--closed" : ""}${isResizing ? " ttyd-zone__card--resizing" : ""}`}
          style={cardStyle}
          // inert alone: it takes the subtree out of the accessibility
          // tree once the closing animation has finished, and at once while
          // the zone is minimized into the caller's bar.
          inert={!contentShown || isMinimized || undefined}
        >
          <header className="ttyd-zone__header">
            {/* A docked zone's tabs ride in its header, at its start. */}
            {isOpen ? tabs : null}
            {/* The active surface's own toolbar lands here. */}
            <div ref={onHeaderSlotMount} className="ttyd-zone__toolbar" />
            <ZoneHeaderActions
              isExpanded={isExpanded}
              onFloat={onFloat}
              onMinimize={onMinimize ? handleMinimize : undefined}
              onToggleExpanded={onToggleExpanded}
              onClose={onClose}
              expandLabels={{
                expand: strings.dock.expandPanel,
                expanded: strings.dock.collapsePanel,
              }}
            />
          </header>
          <div
            ref={onBodyMount}
            className={`ttyd-zone__body${isResizing ? " ttyd-zone__body--resizing" : ""}`}
          >
            {isOpen ? children : null}
          </div>
        </div>
        {isShown && !isExpanded ? (
          // In the gutter facing the work area, along the card's edge: a
          // grip hairline appears under the pointer and takes the ember
          // tone while the drag runs.
          <div
            className={`ttyd-zone__handle ttyd-zone__handle--${zone}${isResizing ? " ttyd-zone__handle--active" : ""}`}
            onPointerDown={handleResizeStart}
            role="separator"
            aria-orientation={isVertical ? "horizontal" : "vertical"}
            aria-label={strings.dock.resizePanel}
          />
        ) : null}
      </aside>
    </>
  );
}
