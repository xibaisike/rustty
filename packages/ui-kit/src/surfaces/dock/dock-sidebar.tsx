// derived from: ttyx/packages/app/src/dock/components/shell/SessionSidebar.tsx @ 15aff70
// Adaptations: every app seam becomes a controlled prop — the open/width/peek
// facts and the width-commit intent are props, the resize live-write,
// open/close animation, content-skip, inert rule, and peek rendering are the
// chrome the kit owns. Geometry defaults travel with the chrome; the app's
// persistence re-exports them so the model still reads one source.
// provenance: extract-dock-layout-into-ui-kit (openspec)

import {
  type AnimationEvent as ReactAnimationEvent,
  type ReactNode,
  type PointerEvent as ReactPointerEvent,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { ScrollableOverlay } from "../../components/ScrollableOverlay";
import { useUiKitStrings } from "../../i18n";
import {
  beginLayoutAnimation,
  LAYOUT_ANIMATION_MS,
  prefersReducedMotion,
  runWhenLayoutSettled,
} from "../../lib/layout-animation";
import type { DockSidebarPeek } from "./dock-sidebar-peek";

/** The session sidebar's geometry defaults, kept with the chrome (design D1). */
export const DOCK_SIDEBAR_DEFAULT_WIDTH = 280;
export const DOCK_SIDEBAR_MIN_WIDTH = 264;
export const DOCK_SIDEBAR_MAX_WIDTH = 500;

/** Clamp a sidebar width to the chrome's bounds. */
export const clampDockSidebarWidth = (value: number): number =>
  Math.min(
    DOCK_SIDEBAR_MAX_WIDTH,
    Math.max(DOCK_SIDEBAR_MIN_WIDTH, Math.round(value)),
  );

export interface DockSidebarProps {
  /** Open, at its persisted width; collapsed, at zero. */
  open: boolean;
  /** The committed open width (clamped by the caller or defaulted here). */
  width: number;
  /** The resize drag's lower bound. */
  minWidth?: number;
  /** The resize drag's upper bound. */
  maxWidth?: number;
  /** Committed when a resize drag ends (clamped to the bounds). */
  onWidthChange?: (width: number) => void;
  /** The collapsed-sidebar hover peek, from `useDockSidebarPeek`. */
  peek?: DockSidebarPeek | null;
  children?: ReactNode;
}

/**
 * The shell's left column: a full-height session sidebar hosting the caller's
 * sessions content, open at a persisted, drag-resizable width or collapsed to
 * nothing. Content stays mounted while collapsed — `inert` and
 * `content-visibility` take it out of interaction, focus, and paint instead
 * of unmounting it, so opening does not rebuild the list. While collapsed a
 * mouse on the toggle (the caller's sidebar toggle) floats the sidebar over
 * the work area through the `peek` result.
 */
export function DockSidebar({
  open,
  width,
  minWidth = DOCK_SIDEBAR_MIN_WIDTH,
  maxWidth = DOCK_SIDEBAR_MAX_WIDTH,
  onWidthChange,
  peek,
  children,
}: DockSidebarProps) {
  const strings = useUiKitStrings();

  const clamp = (value: number): number =>
    Math.min(maxWidth, Math.max(minWidth, Math.round(value)));
  const openWidth = clamp(width || DOCK_SIDEBAR_DEFAULT_WIDTH);
  const [isResizing, setIsResizing] = useState(false);
  const resizingWidthRef = useRef<number | null>(null);
  const activeResizePointerRef = useRef<number | null>(null);
  const startXRef = useRef(0);
  const startWidthRef = useRef(openWidth);
  const columnRef = useRef<HTMLDivElement | null>(null);

  const appliedWidth = open ? openWidth : 0;
  const currentWidth = isResizing
    ? (resizingWidthRef.current ?? appliedWidth)
    : appliedWidth;

  // The session list stays mounted while the sidebar is closed, so opening it
  // does not build the list again. Once the close animation finishes its
  // content is skipped by rendering (`content-visibility: hidden`); it is
  // shown again in the frame the sidebar starts to open.
  const [contentSkipped, setContentSkipped] = useState(!open);
  if (open && contentSkipped) {
    setContentSkipped(false);
  }
  const openRef = useRef(open);
  const previousOpenRef = useRef(open);
  useLayoutEffect(() => {
    openRef.current = open;
    if (previousOpenRef.current === open) return;
    previousOpenRef.current = open;
    beginLayoutAnimation(LAYOUT_ANIMATION_MS);
    if (!open) {
      runWhenLayoutSettled(() => {
        if (!openRef.current) setContentSkipped(true);
      });
    }
  }, [open]);

  useEffect(
    () => () => {
      // A resize that never got a pointerup must not leak a pending commit.
      activeResizePointerRef.current = null;
    },
    [],
  );

  const handleResizePointerDown = (event: ReactPointerEvent) => {
    if (!open) return;
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // jsdom and engines without capture support: the window listeners
      // installed while resizing track the pointer regardless.
    }
    activeResizePointerRef.current = event.pointerId;
    startXRef.current = event.clientX;
    startWidthRef.current = appliedWidth;
    resizingWidthRef.current = appliedWidth;
    setIsResizing(true);
    event.preventDefault();
  };

  // Window-level drag listeners: tracking the pointer via the thin handle and
  // pointer capture is unreliable (capture can fail, and the handle must not
  // depend on its own mount surviving the drag), so while resizing the whole
  // window tracks the pointer and any release/cancel/blur ends it.
  useEffect(() => {
    if (!isResizing) return undefined;

    const commit = () => {
      const finalWidth = clamp(resizingWidthRef.current ?? appliedWidth);
      activeResizePointerRef.current = null;
      resizingWidthRef.current = null;
      setIsResizing(false);
      onWidthChange?.(finalWidth);
    };
    const move = (event: PointerEvent) => {
      if (activeResizePointerRef.current !== event.pointerId) return;
      const nextWidth = clamp(
        startWidthRef.current + (event.clientX - startXRef.current),
      );
      if (resizingWidthRef.current === nextWidth) return;
      resizingWidthRef.current = nextWidth;
      const column = columnRef.current;
      if (column) {
        // Follow the pointer live without re-rendering the hosted panel.
        column.style.width = `${nextWidth}px`;
        // column.style.minWidth = `${nextWidth}px`;
        // column.style.maxWidth = `${nextWidth}px`;
      }
    };
    const end = (event: PointerEvent) => {
      if (activeResizePointerRef.current !== event.pointerId) return;
      commit();
    };
    const onBlur = () => {
      if (activeResizePointerRef.current === null) return;
      commit();
    };

    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
      window.removeEventListener("blur", onBlur);
    };
  }, [isResizing, appliedWidth, onWidthChange, minWidth, maxWidth]);

  const peekState = !open && peek ? peek.state : false;
  const peeking = peekState !== false;
  const peekAnimation =
    peeking && peek && peek.animationMs > 0
      ? `ttyd-sidebar-peek-${peekState === "in" ? "in" : "out"} ${
          peek.animationMs
        }ms ease-out forwards`
      : undefined;

  // The slide's end is followed on the overlay node itself: where an engine
  // (or test environment) lacks CSS animations, React never registers
  // animation events and the prop-level handler stays dead. The reference
  // wires `onAnimationEnd` as a prop; this ports the same effect natively.
  useEffect(() => {
    if (!peeking || !peek) return undefined;
    const element = peek.overlayRef.current;
    if (!element) return undefined;
    const handler = (event: Event) => {
      if (event.target !== element) return;
      peek.overlayHandlers.onAnimationEnd({
        target: element,
        currentTarget: element,
      } as unknown as ReactAnimationEvent);
    };
    element.addEventListener("animationend", handler);
    return () => element.removeEventListener("animationend", handler);
  }, [peeking, peek]);

  return (
    <div
      ref={columnRef}
      data-session-sidebar=""
      data-session-sidebar-open={open ? "true" : "false"}
      className={`ttyd-session-sidebar${
        isResizing ? " ttyd-session-sidebar--resizing" : ""
      }${peeking ? " ttyd-session-sidebar--peeking" : ""}`}
      style={{
        width: `${open ? currentWidth : 0}px`,
        // Inline so reduced-motion readers get an instant apply even when a
        // stylesheet would be outranked by the drag state.
        transitionDuration: prefersReducedMotion()
          ? "0ms"
          : `${LAYOUT_ANIMATION_MS}ms`,
      }}
    >
      <aside
        ref={peek?.overlayRef}
        data-sidebar-peek={peeking ? peekState : undefined}
        className={`ttyd-session-sidebar__content${
          peeking
            ? " ttyd-session-sidebar__content--peek oc-glass-floating"
            : ""
        }`}
        style={{
          width: peek ? `${openWidth}px` : "100%",
          transitionDuration: prefersReducedMotion()
            ? "0ms"
            : `${LAYOUT_ANIMATION_MS}ms`,
          animation: peekAnimation,
          contentVisibility: contentSkipped && !peeking ? "hidden" : undefined,
        }}
        inert={(!open && !peeking) || undefined}
        onPointerEnter={
          peeking ? peek?.overlayHandlers.onPointerEnter : undefined
        }
        onPointerLeave={
          peeking ? peek?.overlayHandlers.onPointerLeave : undefined
        }
      >
        {/* Reserved strip under the persistent sidebar toggle so the panel
            content starts below it (the reference SidebarTopBar role). */}
        <div className="ttyd-session-sidebar__topbar" aria-hidden="true" />
        <ScrollableOverlay
          outerClassName="ttyd-session-sidebar__scroll"
          disableHorizontal
          aria-label={strings.dock.sidebarLabel}
        >
          {children}
        </ScrollableOverlay>
        {open ? (
          <div
            className={`ttyd-session-sidebar__resize-handle${
              isResizing ? " ttyd-session-sidebar__resize-handle--active" : ""
            }`}
            onPointerDown={handleResizePointerDown}
            role="separator"
            aria-orientation="vertical"
            aria-label={strings.dock.resizeSidebar}
          />
        ) : null}
      </aside>
    </div>
  );
}
